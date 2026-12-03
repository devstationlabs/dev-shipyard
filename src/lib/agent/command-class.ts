// Deciding how dangerous a command is, with nothing that can run one.
//
// Split out of shell.ts because the registry in tools.ts needs this
// classification and tools.ts is imported by the browser. Leaving these two in
// the same file put `node:child_process` in the client bundle, which Vite
// externalises and which then throws the moment the module is evaluated. The
// App Builder page died on it, and nobody saw for a while because the page was
// behind a "coming soon" gate.
//
// Nothing here touches the process. Everything that does stays in shell.ts.
//
// The classification below is NOT the security boundary. A deny-list of
// dangerous commands can always be worked around (base64, a shell variable, a
// script that writes another script), and treating it as the thing keeping the
// host safe is how people end up surprised. The boundary is the sandbox: a
// scoped workspace, and in hardened mode a container with no network and a
// read-only root. What this does is decide when to ASK, which is a different
// job and one a heuristic is allowed to do imperfectly.
//
// So the default is "needs approval". A small allow-list of genuinely
// read-only commands runs without asking; a deny-list escalates to
// always-ask-even-in-full-auto. Anything unrecognised lands in the middle
// rather than being assumed safe.

import { gitArgsProblem, type GitOp } from "./git-ops";

export type CommandRisk = "safe" | "writes" | "destructive";

/** Commands that only read. The first word of the command has to be one of
 *  these AND the whole command has to be free of the shell metacharacters that
 *  would let something else ride along.
 *
 *  Interpreters are deliberately NOT here. `node`, `bun`, `python`, `go` and
 *  `cargo` were, and that made the whole gate optional: write a script, run it
 *  with node, and nothing asks. The module comment above is right that a
 *  deny-list is not the security boundary, but an allow-list that includes
 *  "run arbitrary code" is not even a speed bump. Running the project's tests
 *  does not go through here anyway: run_tests is its own tool and its own
 *  operation. */
const READ_ONLY = new Set([
  // Moves only the command it starts; `cd app && npm install` is still gated by
  // the part after it.
  "cd",
  "realpath",
  "basename",
  "dirname",
  // `|| true` and `type gh` only report.
  "true",
  "false",
  "type",
  "ls",
  "pwd",
  "echo",
  "cat",
  "head",
  "tail",
  "wc",
  "grep",
  "rg",
  // find, date, sort, tree and env are read-only only with some flags: see
  // FLAGGED below.
  "which",
  "file",
  "stat",
  "du",
  "df",
  "whoami",
  // `env` is not here: `env sh x.sh` runs anything. printenv only prints.
  "printenv",
  "uniq",
  "diff",
]);

/** Commands that read, until a particular flag makes them run something or
 *  write a file. Each of these was on the read-only list outright, so
 *  `find . -exec rm {} +`, `rg --pre ./evil`, `sort -o ~/.bashrc` and
 *  `date -s` ran without asking. */
const FLAGGED: Record<string, (args: string[]) => boolean> = {
  find: (args) =>
    !args.some((a) => /^-(exec|execdir|ok|okdir|delete|fprint0?|fprintf|fls)$/.test(a)),
  date: (args) => !args.some((a) => /^(-s|--set(=.*)?)$/.test(a) || /^-s./.test(a)),
  sort: (args) =>
    !args.some((a) => /^(-o|--output(=.*)?|--compress-program(=.*)?)$/.test(a) || /^-o./.test(a)),
  tree: (args) => !args.some((a) => /^-[a-zA-Z]*[oR]/.test(a) || a.startsWith("--output")),
  rg: (args) => !args.some((a) => /^--pre(=.*)?$/.test(a)),
  grep: (args) => !args.some((a) => /^--pre(=.*)?$/.test(a)),
};

/** Read-only subcommands of tools whose other subcommands are not. */
const READ_ONLY_SUBCOMMANDS: Record<string, Set<string>> = {
  // branch and remote are handled in segmentReadsOnly: with a name they write.
  git: new Set(["status", "log", "diff", "show", "rev-parse", "ls-files"]),
  npm: new Set(["ls", "list", "view", "outdated", "--version", "-v"]),
  // `bun pm` is handled below: `bun pm trust` runs lifecycle scripts.
  bun: new Set(["--version", "-v"]),
  "bun pm": new Set(["ls", "bin", "hash", "hash-string", "hash-print", "version", "whoami"]),
  docker: new Set(["ps", "images", "version"]),
};

/** gh commands that only read: which account is signed in, and repositories,
 *  pull requests, issues, releases and runs as they stand. */
const GH_READS = new Set([
  "auth status",
  "repo list",
  "repo view",
  "pr list",
  "pr view",
  "pr status",
  "pr diff",
  "pr checks",
  "issue list",
  "issue view",
  "issue status",
  "release list",
  "release view",
  "run list",
  "run view",
  "workflow list",
]);

/** Anything that can destroy work or reach past the workspace. Kept per
 *  platform: `rm -rf` is not a real command on Windows, so a POSIX-only list
 *  would wave through the PowerShell equivalent: a safety gap, not merely a
 *  portability one. */
const DESTRUCTIVE_POSIX: RegExp[] = [
  /\brm\s+(-[a-z]*[rf][a-z]*\s+)+/i,
  /\brm\s+-[a-z]*r/i,
  /\brm\b[^\n]*\s--(?:recursive|force|no-preserve-root)\b/i,
  /\bfind\b[^\n]*\s-delete\b/i,
  /\bshred\b/i,
  /\btruncate\s+-s\s*0/i,
  /\bdd\s+if=/i,
  /\bmkfs\b/i,
  /\bchmod\s+(-R\s+)?[0-7]*777/i,
  /\bchown\s+-R\b/i,
  /:\s*\(\s*\)\s*\{.*\|.*&\s*\}\s*;/, // fork bomb
  /\bsudo\b/i,
  /\bsu\s+-/i,
  />\s*\/dev\/(sd|nvme|disk)/i,
  /\bshutdown\b|\breboot\b|\bhalt\b/i,
  /\bkillall\b|\bpkill\s+-9/i,
  /\bcurl\b[^|]*\|\s*(ba)?sh/i, // pipe-to-shell
  /\bwget\b[^|]*\|\s*(ba)?sh/i,
  // Every push. docs/CLI.md promises the agent cannot push on its own, and
  // "critical" is the tier no autonomy setting or -y lowers.
  /\bgit\s+(?:-[cC]\s+\S+\s+|--?[\w-]+(?:=\S+)?\s+)*push\b/i,
  /\bgit\s+(?:update-ref\s+-d|filter-branch|filter-repo|reflog\s+expire|gc\s+--prune)/i,
  /\bgh\s+(?:repo|release|secret|variable|ssh-key|gpg-key|api)\b[^\n]*\b(?:delete|remove|rm|-X\s*DELETE|--method\s+DELETE)\b/i,
  /\bgit\s+reset\b[^\n]*--hard/i,
  /\bgit\s+clean\b[^\n]*-[a-z]*f/i,
  /\bgit\s+branch\b[^\n]*-D\b/i,
  /\bnpm\s+publish\b/i,
];

const DESTRUCTIVE_WINDOWS: RegExp[] = [
  /Remove-Item\b[^\n]*-Recurse/i,
  /Remove-Item\b[^\n]*-Force/i,
  /\brmdir\b[^\n]*\/s/i,
  /\bdel\b[^\n]*\/[qsf]/i,
  /Format-Volume\b/i,
  /Clear-Disk\b/i,
  /Stop-Computer\b|Restart-Computer\b/i,
  /Set-ExecutionPolicy\b/i,
  /Invoke-WebRequest\b[^\n]*\|\s*Invoke-Expression/i,
  /\biex\b\s*\(/i,
];

/** Metacharacters that chain, redirect or substitute. Their presence means the
 *  first word no longer tells you what the command does. */
const CHAINING = /[;&|`$><\r\n]|\$\(|&&|\|\|/;

/**
 * Both sets, on every platform, whatever `platform` says.
 *
 * The parameter stays because callers pass it and because the ORDER matters
 * for nothing else here, but the choice it used to make was wrong. PowerShell
 * runs on Linux and macOS, and `pwsh` is one apt-get away; a Linux host with it
 * installed was classifying `Remove-Item -Recurse -Force /` as an ordinary
 * write, which under `--autonomy autonomous` runs without asking. Deciding
 * which commands are dangerous from the operating system of the machine rather
 * than from the command itself is the mistake.
 *
 * The cost of always checking both is false positives on POSIX, and there are
 * none worth having: no benign shell command contains `Format-Volume` or
 * `Stop-Computer`.
 */
export function destructivePatterns(platform: NodeJS.Platform = process.platform): RegExp[] {
  // Windows patterns first on Windows, purely so the common case matches
  // sooner. Every pattern is checked either way.
  return platform === "win32"
    ? [...DESTRUCTIVE_WINDOWS, ...DESTRUCTIVE_POSIX]
    : [...DESTRUCTIVE_POSIX, ...DESTRUCTIVE_WINDOWS];
}

export function classifyCommand(
  command: string,
  platform: NodeJS.Platform = process.platform,
): CommandRisk {
  const trimmed = command.trim();
  if (!trimmed) return "safe";

  // Destructive wins over everything, including an allow-listed first word:
  // "ls && rm -rf /" starts with ls. Matched against the command with quotes
  // and backslashes removed as well, because the shell removes them too:
  // `'rm' -rf x` and `r\m -rf x` are both `rm -rf x` by the time they run.
  const unquoted = trimmed.replace(/["'\\]/g, "");
  for (const pattern of destructivePatterns(platform)) {
    if (pattern.test(trimmed) || pattern.test(unquoted)) return "destructive";
  }
  // Any `git ... push` however the options before it are spelled or quoted
  // (`git -C 'a b' push`, `git --work-tree . push`): pushing is critical.
  for (const part of trimmed.split(/&&|\|\||;|\||&|\r?\n/)) {
    const words = shellWords(part.trim()) ?? part.trim().split(/\s+/);
    if (words[0] === "git" && words.slice(1).includes("push")) return "destructive";
  }
  // A quote or backslash inside the command word means the first word is not
  // what it appears to be, so nothing is assumed about it.
  if (/["'\\]/.test(trimmed.split(/\s+/)[0] ?? "")) return "writes";

  // Substitution can run anything, whatever the command around it is.
  if (SUBSTITUTION.test(trimmed)) return "writes";

  if (CHAINING.test(trimmed)) {
    // A chain of commands that each only read is still only reading. Treating
    // every `;` or `|` as a write made `ls -a; ls -d */ 2>/dev/null` ask for
    // permission as a high-risk command, which is how prompts get clicked
    // through unread. Each part is judged on its own; any part that is not
    // plainly read-only, or any redirect into a file, keeps the whole chain gated.
    // A lone `&` (background) and a newline separate commands as surely as
    // `;` does. Harmless redirects such as `2>&1` are removed first so their
    // `&` is not read as a separator.
    const segments = trimmed
      .replace(HARMLESS_REDIRECT, " ")
      .split(/\s*(?:&&|\|\||;|\|&|\||&|\r?\n|\r)\s*/)
      .filter(Boolean);
    return segments.length > 0 && segments.every(segmentReadsOnly) ? "safe" : "writes";
  }

  return segmentReadsOnly(trimmed) ? "safe" : "writes";
}

/** `$(…)`, backticks, `${…}` and process substitution. */
const SUBSTITUTION = /`|\$\(|\$\{|<\(|>\(/;

/** Redirects that discard output rather than write a file. */
const HARMLESS_REDIRECT = /\s*(?:[12]?>\s*\/dev\/null|2>&1|&>\s*\/dev\/null)/g;

/**
 * A command line split into words the way the shell will see them: quotes
 * removed, backslash escapes applied. Null when the quoting is unbalanced.
 *
 * The option checks below used to look at raw words, so `-ex''ec`, `'--output=x'`
 * and `--o=x` (GNU and git accept unambiguous abbreviations) all slipped past
 * them while the shell ran exactly the option they were looking for.
 */
export function shellWords(line: string): string[] | null {
  const words: string[] = [];
  let current = "";
  let started = false;
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote === "'") {
      if (c === "'") quote = null;
      else current += c;
      continue;
    }
    if (quote === '"') {
      if (c === '"') quote = null;
      else if (c === "\\" && i + 1 < line.length && '"\\$`'.includes(line[i + 1]))
        current += line[++i];
      else current += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      started = true;
    } else if (c === "\\") {
      if (i + 1 < line.length) current += line[++i];
      started = true;
    } else if (/\s/.test(c)) {
      if (started) words.push(current);
      current = "";
      started = false;
    } else {
      current += c;
      started = true;
    }
  }
  if (quote) return null;
  if (started) words.push(current);
  return words;
}

/** Allow-listed tools that have an option which writes a file or runs a
 *  program, so a glob expanding to an option name is dangerous for them. */
const GLOB_SENSITIVE = new Set([
  "find",
  "sort",
  "tree",
  "file",
  "rg",
  "uniq",
  "date",
  "git",
  "gh",
  "bun",
  "npm",
  "docker",
]);

/** Does this word select one of these long options, abbreviated or not? */
function longOption(word: string, names: string[]): boolean {
  if (!word.startsWith("--") || word === "--") return false;
  const name = word.slice(2).split("=")[0].toLowerCase();
  return name.length > 0 && names.some((full) => full.startsWith(name));
}

/** Does this short-option cluster (`-ro`) include one of these letters? */
function shortOption(word: string, letters: string): boolean {
  if (!/^-[A-Za-z0-9]/.test(word) || word.startsWith("--")) return false;
  return [...word.slice(1)].some((ch) => letters.includes(ch));
}

function segmentReadsOnly(segment: string): boolean {
  const cleaned = segment.replace(HARMLESS_REDIRECT, "").trim();
  if (!cleaned) return true;
  // Any remaining output redirect writes to a file.
  if (/>/.test(cleaned)) return false;
  // Any expansion means the words below are not the words that will run:
  // `find . -exec$IFS...` becomes -exec after the shell has had it.
  if (/\$/.test(cleaned)) return false;
  // A glob that can expand to a name beginning with "-" turns files into
  // options: create a file called "-delete", run `find . -*`, and the shell
  // hands find `-delete`. A word that STARTS with a wildcard can do that; one
  // with a fixed prefix (`src/*.ts`) cannot. It only matters for the tools
  // below that have an option which writes or runs something; `ls */` is fine.
  // `*`, `?x`, `[-]x` or `-*`: a word that starts with a wildcard, or with
  // a dash and contains one.
  const leadingGlob = /(^|\s)(?:[*?[]|-\S*[*?[])/.test(cleaned);
  const words = shellWords(cleaned);
  if (!words || words.length === 0) return false;
  const [head, sub, verb] = words;
  const args = words.slice(1);
  const any = (test: (word: string) => boolean) => args.some(test);
  if (leadingGlob && GLOB_SENSITIVE.has(head)) return false;
  // Allow-listed tools that still have an option which writes a file or runs
  // a program. Any of those makes the command an ordinary gated one.
  switch (head) {
    case "find":
      if (any((w) => /^-(?:exec|execdir|ok|okdir|delete|fprint0?|fprintf|fls)$/.test(w)))
        return false;
      break;
    case "rg":
      // --pre runs a program per file; --search-zip runs decompressors.
      if (any((w) => longOption(w, ["pre", "pre-glob", "search-zip"]) || shortOption(w, "z")))
        return false;
      break;
    case "sort":
      if (any((w) => shortOption(w, "o") || longOption(w, ["output", "compress-program"])))
        return false;
      break;
    case "tree":
      if (any((w) => shortOption(w, "o") || longOption(w, ["output"]))) return false;
      break;
    case "date":
      if (any((w) => (!w.startsWith("-I") && shortOption(w, "s")) || longOption(w, ["set"])))
        return false;
      break;
    case "file":
      if (any((w) => shortOption(w, "C") || longOption(w, ["compile"]))) return false;
      break;
    case "uniq":
      // `uniq in out` writes `out`.
      if (args.filter((word) => !word.startsWith("-")).length > 1) return false;
      break;
    case "gh":
      // `gh auth status --show-token` prints the token for the model to read.
      if (any((w) => w === "-t" || longOption(w, ["show-token"]))) return false;
      break;
    case "git":
      if (
        any(
          (w) =>
            w === "-c" ||
            w === "-C" ||
            longOption(w, [
              "output",
              "ext-diff",
              "textconv",
              "exec-path",
              "exec",
              "upload-pack",
              "git-dir",
              "work-tree",
              "config-env",
            ]),
        )
      )
        return false;
      // `git branch` and `git remote` read when they only list.
      if (sub === "branch") {
        return words
          .slice(2)
          .every((w) =>
            /^(?:-a|-r|-v|-vv|--list|--all|--remotes|--show-current|--verbose|--no-color)$/.test(w),
          );
      }
      if (sub === "remote") {
        return words.slice(2).every((w) => /^(?:-v|--verbose)$/.test(w)) || verb === "get-url";
      }
      break;
    case "bun":
      if (sub === "pm")
        return Boolean(
          verb && ["ls", "bin", "hash", "hash-string", "hash-print", "whoami"].includes(verb),
        );
      break;
  }
  // Reading outside the project is not routine inspection: the home directory
  // holds every CLI's login. An absolute path, `~`, `$HOME` or a `..` segment
  // asks first, whatever the command is.
  if (words.slice(1).some(reachesOutside)) return false;
  // `git config` reads with --get or --list and writes with anything else.
  if (head === "git" && sub === "config") {
    return words.some((word) => /^(--get(-all|-regexp)?|--list|-l)$/.test(word));
  }
  // gh reads with a noun and a reading verb: `gh auth status`, `gh repo view`.
  if (head === "gh") return Boolean(sub && verb && GH_READS.has(`${sub} ${verb}`));
  // `command -v x` only looks x up; `command x` runs it.
  if (head === "command") return sub === "-v" || sub === "-V";
  // `env` prints the environment; `env X=1 cmd` runs cmd, and is only as
  // read-only as cmd is.
  if (head === "env") {
    // Clearing the environment, or setting what decides which program runs
    // and how git reads its config, is not a read: it can strip the git
    // protection the host executor adds (GIT_CONFIG_*), or point PATH or the
    // loader at something else.
    if (
      words
        .slice(1)
        .some(
          (w) =>
            /^(-i|--ignore-environment|-|-S.*|--split-string.*|-C.*|--chdir.*)$/.test(w) ||
            /^(GIT_[A-Z_]*|PATH|LD_[A-Z_]*|DYLD_[A-Z_]*|HOME|XDG_CONFIG_HOME|BASH_ENV|ENV)=/.test(
              w,
            ),
        )
    ) {
      return false;
    }
    let i = 1;
    while (
      i < words.length &&
      (/^(-0|--null|-i|--ignore-environment)$/.test(words[i]) ||
        /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]))
    )
      i++;
    if (i < words.length && /^(-u|--unset)$/.test(words[i])) return false;
    return i >= words.length || segmentReadsOnly(words.slice(i).join(" "));
  }
  if (head === "git" && sub && READ_ONLY_SUBCOMMANDS.git.has(sub)) {
    const rest = words.slice(2);
    // Their flags are checked the same way as the git tool's: `log --output`,
    // `diff --ext-diff` and `-c` all read as these subcommands.
    if (sub === "remote") return rest.length === 0 || (rest.length === 1 && rest[0] === "-v");
    if (sub === "ls-files") return rest.every((w) => !w.startsWith("--with-tree") && w !== "--");
    if (sub === "branch" && rest.some((w) => !w.startsWith("-"))) return false;
    return gitArgsProblem(sub as GitOp, rest) === null;
  }
  if (head === "bun" && sub === "pm")
    return Boolean(verb && READ_ONLY_SUBCOMMANDS["bun pm"].has(verb));
  const subcommands = READ_ONLY_SUBCOMMANDS[head];
  if (subcommands) return Boolean(sub && subcommands.has(sub));
  const flagged = FLAGGED[head];
  if (flagged) return flagged(words.slice(1));
  return READ_ONLY.has(head);
}

function reachesOutside(word: string): boolean {
  const w = word.replace(/^["']|["']$/g, "").replace(/^-[^=]*=/, "");
  if (w === "/dev/null") return false;
  return /^(\/|~|\$HOME|\$\{HOME\})/.test(w) || /(^|\/)\.\.(\/|$)/.test(w);
}

/** The policy operation a command maps to, so risk is decided by the same
 *  engine as everything else rather than by a second set of rules here. */
export function operationForCommand(command: string): string {
  switch (classifyCommand(command)) {
    case "safe":
      return "project.inspect";
    case "destructive":
      return "shell.exec";
    default:
      return "shell.write";
  }
}
