// The editor terminal's command line: words, "quoted strings" for arguments
// with spaces, and an optional leading `devstation`, so `devstation deploy`
// works as well as `deploy`.

export interface CommandLine {
  name: string;
  args: string[];
}

export function parseCommandLine(raw: string): CommandLine {
  const words: string[] = [];
  const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    if (m[1] !== undefined) words.push(m[1].replace(/\\(.)/g, "$1"));
    else if (m[2] !== undefined) words.push(m[2]);
    else words.push(m[3]);
  }
  if (words[0]?.toLowerCase() === "devstation") words.shift();
  const [name = "", ...args] = words;
  return { name: name.toLowerCase(), args };
}
