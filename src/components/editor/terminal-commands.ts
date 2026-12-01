import type { Abi } from "viem";
import type { TerminalLine } from "@/components/shared/TerminalOutput";
import type { CompileOutput } from "@/lib/compiler";
import { tryParseArgs, type AbiArgInput } from "@/lib/abiArgParser";
import { encodeConstructorArgs } from "@/lib/verify/constructorArgs";
import { runSuite } from "@/lib/testing/runner";
import { DEPLOY_ONLY, smokeSuite } from "@/lib/terminal/smoke-suite";
import { importFromGithub, parseGithubUrl } from "@/lib/github-import";
import { importFolder, SHARE_ID, type ShareSnapshot } from "@/lib/share/snapshot";
import type { VerifyParams } from "@/hooks/useVerifyContract";
import { buildApp, type BuildDeps } from "./build-app";

// The editor terminal's project commands: test, deploy, verify, share and
// import. Each works on the workspace as it is, compiling first where it
// needs to. Deploys still go through the wallet's review screen.

export interface TerminalContext {
  print: (text: string, status?: TerminalLine["status"]) => void;
  compile: () => Promise<CompileOutput | undefined>;
  activePath: string;
  files: Record<string, string>;
  solcVersion: string;
  chainId: number;
  isConnected: boolean;
  openDeploy: (initial: { contract?: string; args?: string[]; autoStart?: boolean }) => void;
  verify: (p: VerifyParams) => Promise<boolean>;
  importEntries: (entries: Array<{ path: string; content: string }>) => void;
  openFile: (path: string) => void;
  origin: string;
  /** For `build`: deploy, save, preview (see build-app.ts). */
  app?: Omit<BuildDeps, "print" | "writeWorkspace"> & {
    lastBuilt: () => string | null;
    publish: (projectId: string) => Promise<string | null>;
  };
}

export const PROJECT_HELP: Array<[string, string]> = [
  ['build "<what the app does>"', "Write, test and deploy a contract, then build its app"],
  ["preview", "Open the last app you built"],
  ["publish", "Put the last app you built online"],
  ["test [Contract] [args…]", "Deploy in an in-browser EVM and call every read function"],
  ["deploy [Contract] [args…]", "Deploy with your wallet (opens the review screen)"],
  ["verify <address> [Contract] [args…]", "Verify a deployed contract's source on the explorer"],
  ["share", "Make a link that opens this project, ready to run"],
  ["import <github or share URL>", "Bring in contracts from GitHub, or a shared project"],
];

type Compiled = NonNullable<CompileOutput>["contracts"][string];

/** The contract a command means: the one named (and the name taken off the
 *  arguments), else one from the active file, else the first. */
function pick(
  result: CompileOutput,
  activePath: string,
  args: string[],
): { name: string; contract: Compiled; rest: string[] } | null {
  const names = Object.keys(result.contracts);
  if (names.length === 0) return null;
  if (args[0] && result.contracts[args[0]]) {
    return { name: args[0], contract: result.contracts[args[0]], rest: args.slice(1) };
  }
  const fromActive = names.find((n) =>
    result.contracts[n].qualifiedName.startsWith(`${activePath}:`),
  );
  const name = fromActive ?? names[0];
  return { name, contract: result.contracts[name], rest: args };
}

async function compiled(ctx: TerminalContext): Promise<CompileOutput | null> {
  const result = await ctx.compile();
  if (!result || result.status !== "success") {
    ctx.print("Fix the compile errors first (see above).", "error");
    return null;
  }
  return result;
}

async function test(ctx: TerminalContext, args: string[]) {
  const result = await compiled(ctx);
  if (!result) return;
  const target = pick(result, ctx.activePath, args);
  if (!target) return ctx.print("No contract to test.", "error");
  const plan = smokeSuite(target.contract.abi, target.rest);
  if (!plan.suite) return ctx.print(plan.error ?? "Could not plan the test.", "error");
  const shown = plan.args.map((a) => (a === "$OWNER" ? "<test account>" : JSON.stringify(a)));
  ctx.print(
    `[Test] Deploying ${target.name}(${shown.join(", ")}) in an in-browser EVM…`,
    "pending",
  );
  const r = await runSuite({
    abi: target.contract.abi as Abi,
    bytecode: target.contract.bytecode,
    suite: plan.suite,
  });
  if (!r.deployed) {
    return ctx.print(
      `[Test] ✗ The constructor reverted: ${r.deployError ?? "no reason given"}`,
      "error",
    );
  }
  ctx.print(`[Test] ✓ Deployed`, "success");
  const outcomes = r.outcomes.filter(
    (o) => !(o.name === "deploys" && plan.suite!.tests[0].call === DEPLOY_ONLY),
  );
  for (const o of outcomes) {
    ctx.print(
      o.passed
        ? `[Test] ✓ ${o.name}${o.gasUsed ? `  (${o.gasUsed} gas)` : ""}`
        : `[Test] ✗ ${o.name}: ${o.detail ?? "failed"}`,
      o.passed ? "success" : "error",
    );
  }
  const failed = outcomes.filter((o) => !o.passed).length;
  ctx.print(
    outcomes.length === 0
      ? "[Test] No read functions to call: the contract deploys."
      : `[Test] ${outcomes.length - failed} passed, ${failed} failed.`,
    failed ? "warning" : "success",
  );
}

async function deploy(ctx: TerminalContext, args: string[]) {
  const result = await compiled(ctx);
  if (!result) return;
  const target = pick(result, ctx.activePath, args);
  if (!target) return ctx.print("No contract to deploy.", "error");
  ctx.openDeploy({ contract: target.name, args: target.rest, autoStart: ctx.isConnected });
  ctx.print(
    ctx.isConnected
      ? `[Deploy] ${target.name}: review and approve it in your wallet.`
      : `[Deploy] ${target.name}: connect a wallet, then press Deploy in the panel.`,
    "pending",
  );
}

async function verify(ctx: TerminalContext, args: string[]) {
  const [address, ...rest] = args;
  if (!address || !/^0x[a-fA-F0-9]{40}$/.test(address)) {
    return ctx.print("usage: verify <address> [Contract] [constructor args…]", "warning");
  }
  const result = await compiled(ctx);
  if (!result) return;
  const target = pick(result, ctx.activePath, rest);
  if (!target) return ctx.print("No contract to verify.", "error");
  const inputs =
    (target.contract.abi as Array<{ type?: string; inputs?: AbiArgInput[] }>).find(
      (x) => x.type === "constructor",
    )?.inputs ?? [];
  let constructorArgs: `0x${string}` | undefined;
  if (inputs.length > 0) {
    if (target.rest.length !== inputs.length) {
      return ctx.print(
        `${target.name}'s constructor takes ${inputs.length} argument(s): give them after the contract name, as they were deployed.`,
        "warning",
      );
    }
    const values = Object.fromEntries(inputs.map((p, i) => [p.name || `arg${i}`, target.rest[i]]));
    const parsed = tryParseArgs(inputs, values);
    if (!parsed.ok) return ctx.print(`Bad argument: ${Object.values(parsed.errors)[0]}`, "error");
    constructorArgs = encodeConstructorArgs(target.contract.abi, parsed.args);
  }
  await ctx.verify({
    chainId: ctx.chainId,
    address: address as `0x${string}`,
    contractName: target.name,
    sourceCode: "",
    compilerVersion: ctx.solcVersion,
    optimization: false,
    optimizationRuns: 200,
    standardJsonInput: result.standardJsonInput,
    qualifiedContractName: target.contract.qualifiedName,
    constructorArgs,
  });
}

/** Save the workspace behind a link. Returns the link, or null. */
export async function shareWorkspace(
  ctx: Pick<TerminalContext, "files" | "activePath" | "origin" | "print">,
) {
  const top =
    ctx.activePath
      .split("/")
      .pop()
      ?.replace(/\.[^.]+$/, "") || "Shared project";
  try {
    const res = await fetch("/api/share", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: top, main: ctx.activePath, files: ctx.files }),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok || !body.id) {
      ctx.print(`[Share] ✗ ${body.message ?? "The project could not be shared."}`, "error");
      return null;
    }
    const link = `${ctx.origin}/launchkit/editor?share=${body.id}`;
    ctx.print(`[Share] ✓ ${link}`, "success");
    ctx.print(
      "[Share] Anyone with the link opens a copy of these files, ready to compile and deploy.",
    );
    return link;
  } catch {
    ctx.print("[Share] ✗ DevStation could not be reached.", "error");
    return null;
  }
}

/** Open a shared project in its own folder. Returns the file opened. */
export async function openShared(
  ctx: Pick<TerminalContext, "importEntries" | "openFile" | "print">,
  id: string,
): Promise<string | null> {
  if (!SHARE_ID.test(id)) {
    ctx.print("[Share] ✗ That share link is not valid.", "error");
    return null;
  }
  const res = await fetch(`/api/share?id=${id}`).catch(() => null);
  const body = (await res?.json().catch(() => null)) as
    | (ShareSnapshot & { message?: string })
    | null;
  if (!res?.ok || !body?.files) {
    ctx.print(`[Share] ✗ ${body?.message ?? "The shared project could not be loaded."}`, "error");
    return null;
  }
  const folder = importFolder(body.name, id);
  ctx.importEntries(
    Object.entries(body.files).map(([path, content]) => ({ path: `${folder}/${path}`, content })),
  );
  const main = `${folder}/${body.main}`;
  ctx.openFile(main);
  ctx.print(
    `[Share] ✓ Opened "${body.name}" in ${folder}/ (${Object.keys(body.files).length} files).`,
    "success",
  );
  return main;
}

export async function importGithub(
  ctx: Pick<TerminalContext, "importEntries" | "openFile" | "print">,
  url: string,
): Promise<boolean> {
  const target = parseGithubUrl(url);
  if (!target) {
    ctx.print("[Import] ✗ Give a GitHub repository, folder or file URL.", "error");
    return false;
  }
  ctx.print(`[Import] Fetching ${target.owner}/${target.repo}…`, "pending");
  try {
    const r = await importFromGithub(url);
    const folder = `github/${target.repo}`;
    ctx.importEntries(r.entries.map((e) => ({ path: `${folder}/${e.path}`, content: e.content })));
    ctx.openFile(`${folder}/${r.entries[0].path}`);
    ctx.print(
      `[Import] ✓ ${r.entries.length} Solidity file(s) from ${r.label} into ${folder}/.`,
      "success",
    );
    if (r.skipped > 0)
      ctx.print(`[Import] ${r.skipped} more were left out (size limit).`, "warning");
    return true;
  } catch (e) {
    ctx.print(`[Import] ✗ ${e instanceof Error ? e.message : "Import failed."}`, "error");
    return false;
  }
}

/** Run a project command. False when `name` is not one of them. */
export async function runProjectCommand(
  ctx: TerminalContext,
  name: string,
  args: string[],
): Promise<boolean> {
  switch (name) {
    case "test":
      await test(ctx, args);
      return true;
    case "deploy":
      await deploy(ctx, args);
      return true;
    case "verify":
      await verify(ctx, args);
      return true;
    case "build":
    case "app":
    case "create": {
      if (!ctx.app) return (ctx.print("Building apps is not available here.", "error"), true);
      await buildApp(
        {
          ...ctx.app,
          print: ctx.print,
          writeWorkspace: ctx.importEntries,
        },
        args.join(" "),
      );
      return true;
    }
    case "preview": {
      const id = ctx.app?.lastBuilt();
      if (!id) ctx.print('Nothing built yet in this session. Try: build "a tip jar"', "warning");
      else ctx.app!.openPreview(id);
      return true;
    }
    case "publish": {
      const id = ctx.app?.lastBuilt();
      if (!id) {
        ctx.print('Nothing to publish yet. Build an app first: build "a tip jar"', "warning");
        return true;
      }
      ctx.print("[Publish] Putting the app online…", "pending");
      const url = await ctx.app!.publish(id);
      ctx.print(
        url
          ? `[Publish] ✓ Live at ${url}`
          : "[Publish] ✗ Publishing failed (see the message above).",
        url ? "success" : "error",
      );
      return true;
    }
    case "share":
      await shareWorkspace(ctx);
      return true;
    case "import": {
      const url = args[0] ?? "";
      const share = /[?&]share=([0-9a-zA-Z]{12})/.exec(url)?.[1];
      if (share) await openShared(ctx, share);
      else await importGithub(ctx, url);
      return true;
    }
    default:
      return false;
  }
}
