import type { Abi } from "viem";
import type { TerminalLine } from "@/components/shared/TerminalOutput";
import { compile, DEFAULT_SOLC_VERSION, type CompileOutput } from "@/lib/compiler";
import { chat as aiChat, type ChatMessage } from "@/lib/ai";
import { extractLastSolidity } from "@/lib/ai-agent";
import { runSuite } from "@/lib/testing/runner";
import { DEPLOY_ONLY, smokeSuite } from "@/lib/terminal/smoke-suite";
import { generateApp } from "@/lib/appgen/generate";
import { runTurn } from "@/lib/appgen/session";
import { cleanName, nameFromPrompt } from "@/lib/appgen/projects";
import { CHAIN_CONFIG, qieTestnet } from "@/lib/chains";
import { withPluginContext } from "@/lib/plugins/store";

// `build <what you want>` in the editor terminal: from a sentence to a working
// app on QIE Testnet.
//
//   1. The AI writes one self-contained contract (no constructor arguments,
//      so it deploys in one step); it is compiled here, and compiler errors
//      go back to the AI for up to two fixes.
//   2. It runs in an in-browser EVM: it must construct, and its getters answer.
//   3. It is deployed with the person's wallet, through the review screen.
//   4. generateApp() wires a web app to the deployed contract (by code, so the
//      address and ABI are right by construction), and the App Builder's turn
//      tailors it to what was asked for.
//   5. The app is saved to My Apps and written into the editor, and the
//      preview opens. `publish` puts it online.

export const APP_CONTRACT_SYSTEM = [
  "You write ONE Solidity smart contract for an app someone describes. It runs on QIE, an EVM chain whose coin is QIE.",
  "Rules:",
  "- One file: `// SPDX-License-Identifier: MIT` then `pragma solidity ^0.8.20;`. NO imports of any kind.",
  "- A constructor with NO parameters. If the app needs an owner, set owner = msg.sender in the constructor.",
  "- One main contract, named in PascalCase after the app. No interfaces or libraries unless essential.",
  "- A public view function or public variable for everything the app needs to show, including lists (return arrays or provide count + getter by index).",
  "- An event for every change. require() with short, human reasons.",
  "- Money is native QIE via payable functions and msg.value. Use checks-effects-interactions, and pay out with call, checking success. No oracles, no external contracts.",
  "- Keep it small, readable and safe. Compiles with solc 0.8.20 for the shanghai EVM.",
  '- Never call the contract "audited": it is reviewed by AI, not independently audited.',
  "Reply with ONE sentence describing the contract, then the complete code in a single ```solidity block. Nothing else.",
].join("\n");

const FIX_ROUNDS = 2;

export interface BuildDeps {
  print: (text: string, status?: TerminalLine["status"]) => void;
  /** Deploy one of these contracts with the wallet; the address, or null if
   *  the person cancelled. */
  deploy: (contracts: CompileOutput["contracts"], name: string) => Promise<`0x${string}` | null>;
  /** Save the app to My Apps; returns its id. */
  saveApp: (app: {
    name: string;
    files: Record<string, string>;
    history: ChatMessage[];
    attached: { address: string; chainId: number; name: string; abi: unknown[] };
    prompt: string;
  }) => string;
  writeWorkspace: (entries: Array<{ path: string; content: string }>) => void;
  openPreview: (projectId: string) => void;
  /** Injected for tests; the browser compiles in a web worker. */
  compile?: (code: string) => Promise<CompileOutput | null>;
  /** Injected for tests; the browser uses the /api/ai proxy. */
  chat?: (opts: { system: string; messages: ChatMessage[] }) => Promise<string>;
}

const errorsOf = (r: CompileOutput) =>
  r.errors
    .map((e) => e.formattedMessage)
    .join("\n")
    .slice(0, 4000);

/** The contract the code is about: the last `contract X` that compiled with
 *  no constructor arguments. */
export function mainContract(code: string, result: CompileOutput): string | null {
  const declared = [...code.matchAll(/\bcontract\s+([A-Za-z_]\w*)/g)].map((m) => m[1]);
  for (const name of declared.reverse()) {
    const c = result.contracts[name];
    if (!c) continue;
    const ctor = (c.abi as Array<{ type?: string; inputs?: unknown[] }>).find(
      (x) => x.type === "constructor",
    );
    if (!ctor || (ctor.inputs?.length ?? 0) === 0) return name;
  }
  return null;
}

export function appSlug(name: string): string {
  const full = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  // Cut at a word, not in the middle of one.
  const cut = full.length > 40 ? full.slice(0, 41).replace(/-[^-]*$/, "") : full;
  return cut || "app";
}

/** "TipJar" -> "Tip Jar", "NFTMarket" -> "NFT Market". */
export function displayName(contractName: string): string {
  return contractName
    .replace(/_/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .trim();
}

export async function buildApp(deps: BuildDeps, description: string): Promise<string | null> {
  const { print } = deps;
  const chat = deps.chat ?? ((o: { system: string; messages: ChatMessage[] }) => aiChat(o));
  const ask = description.trim();
  if (ask.length < 8) {
    print(
      'usage: build <what the app should do>, e.g. build "a tip jar where fans send QIE"',
      "warning",
    );
    return null;
  }
  // Until the contract has a name, files are filed under the request.
  const draftSlug = appSlug(cleanName(nameFromPrompt(ask), "My app"));

  // ── 1. The contract ──
  print("[Build] Writing the contract (the AI takes a minute)…", "pending");
  const messages: ChatMessage[] = [{ role: "user", content: ask }];
  let code: string | null = null;
  let result: CompileOutput | null = null;
  for (let round = 0; round <= FIX_ROUNDS; round++) {
    let reply: string;
    try {
      // Builds deploy on testnet: only plugins that work there are mentioned.
      reply = await chat({
        system: withPluginContext(APP_CONTRACT_SYSTEM, qieTestnet.id),
        messages,
      });
    } catch (e) {
      print(
        `[Build] ✗ The AI could not be reached: ${e instanceof Error ? e.message : e}`,
        "error",
      );
      return null;
    }
    messages.push({ role: "assistant", content: reply });
    code = extractLastSolidity(reply);
    if (!code) {
      messages.push({
        role: "user",
        content: "Reply with the complete contract in a ```solidity block.",
      });
      continue;
    }
    result = deps.compile
      ? await deps.compile(code)
      : await compile({
          sources: { "App.sol": code },
          version: DEFAULT_SOLC_VERSION,
          mainFile: "App.sol",
        }).catch(() => null);
    if (result?.status === "success") break;
    if (round < FIX_ROUNDS) {
      print(
        `[Build] The compiler found problems; asking the AI to fix them (${round + 1}/${FIX_ROUNDS})…`,
        "warning",
      );
      messages.push({
        role: "user",
        content: `The compiler (solc ${DEFAULT_SOLC_VERSION}) reports:\n${result ? errorsOf(result) : "it could not run"}\n\nReply with the full corrected contract in one \`\`\`solidity block.`,
      });
    }
  }
  if (!code || !result || result.status !== "success") {
    if (code) {
      deps.writeWorkspace([{ path: `apps/${draftSlug}/contracts/App.sol`, content: code }]);
      print(
        `[Build] ✗ The contract still does not compile. It is in apps/${draftSlug}/contracts/App.sol to fix by hand.`,
        "error",
      );
    } else {
      print(
        "[Build] ✗ The AI did not return a contract. Try describing the app differently.",
        "error",
      );
    }
    return null;
  }
  const name = mainContract(code, result);
  if (!name) {
    print(
      "[Build] ✗ The contract needs constructor arguments, so it cannot deploy in one step.",
      "error",
    );
    return null;
  }
  const contract = result.contracts[name];
  // Named after its contract: "Tip Jar", in apps/tip-jar/.
  const appName = cleanName(displayName(name), "My app");
  const slug = appSlug(appName);
  const contractPath = `apps/${slug}/contracts/${name}.sol`;
  deps.writeWorkspace([{ path: contractPath, content: code }]);
  const fns = (contract.abi as Array<{ type?: string }>).filter(
    (x) => x.type === "function",
  ).length;
  print(`[Build] ✓ ${name} compiles: ${fns} functions. Saved to ${contractPath}.`, "success");

  // ── 2. A quick run in an in-browser EVM ──
  const plan = smokeSuite(contract.abi, []);
  if (plan.suite) {
    const r = await runSuite({
      abi: contract.abi as Abi,
      bytecode: contract.bytecode,
      suite: plan.suite,
    });
    if (!r.deployed) {
      print(
        `[Build] ✗ The contract reverts when deployed: ${r.deployError ?? "no reason"}`,
        "error",
      );
      return null;
    }
    const reads = r.outcomes.filter(
      (o) => plan.suite!.tests[0].call !== DEPLOY_ONLY || o.name !== "deploys",
    );
    const failed = reads.filter((o) => !o.passed).length;
    print(
      `[Build] ✓ Ran in an in-browser EVM: deploys${reads.length ? `, ${reads.length - failed}/${reads.length} read functions answer` : ""}.`,
      failed ? "warning" : "success",
    );
  }

  // ── 3. Deploy with the wallet, on testnet ──
  print("[Build] Deploying on QIE Testnet: approve it in your wallet…", "pending");
  const address = await deps.deploy(result.contracts, name);
  if (!address) {
    print(
      `[Build] Deploy cancelled. The contract is in ${contractPath}; run build again when ready.`,
      "warning",
    );
    return null;
  }
  print(`[Build] ✓ Deployed at ${address}.`, "success");

  // ── 4. The app ──
  const cfg = CHAIN_CONFIG[qieTestnet.id];
  const spec = {
    abi: contract.abi,
    address,
    contractName: name,
    chainId: qieTestnet.id,
    chainName: cfg.name,
    rpcUrl: cfg.rpcUrl,
    explorerUrl: cfg.explorerUrl,
    nativeSymbol: "QIE",
    dir: "app",
  };
  let files = generateApp(spec);
  let history: ChatMessage[] = [];
  print(
    "[Build] Designing the app around your contract (the AI takes a minute or two)…",
    "pending",
  );
  try {
    const turn = await runTurn({
      prompt: `Build this app: ${ask}\n\nIt is already wired to the deployed ${name} contract through contract.js; keep that file as it is and build the interface on it.`,
      files,
      history: [],
      dir: "app",
      mode: "build",
      context: {
        target: "esm",
        contract: {
          address,
          chainId: spec.chainId,
          chainName: spec.chainName,
          rpcUrl: spec.rpcUrl,
          explorerUrl: spec.explorerUrl,
          nativeSymbol: spec.nativeSymbol,
          abi: contract.abi,
        },
      },
      chat: deps.chat ? (o) => deps.chat!(o) : undefined,
      onStatus: (s) => print(`[App] ${s}`, "pending"),
      onFile: (p) => print(`[App] wrote ${p}`),
    });
    files = turn.files;
    history = turn.history;
    if (turn.issues.length > 0) {
      print(
        `[App] ${turn.issues.length} thing(s) to look at in the generated app; it still runs.`,
        "warning",
      );
    }
  } catch (e) {
    print(
      `[App] The AI could not tailor the app (${e instanceof Error ? e.message : e}); you get the standard app for the contract, which works.`,
      "warning",
    );
  }

  // ── 5. Save, write, preview ──
  const projectId = deps.saveApp({
    name: appName,
    files,
    history,
    attached: { address, chainId: spec.chainId, name, abi: contract.abi },
    prompt: ask,
  });
  deps.writeWorkspace(
    Object.entries(files).map(([path, content]) => ({ path: `apps/${slug}/${path}`, content })),
  );
  print(
    `[Build] ✓ "${appName}" is ready: saved to My Apps and to apps/${slug}/ in the editor.`,
    "success",
  );
  print("[Build] The preview is open. Type publish to put it online, or keep editing.", "success");
  deps.openPreview(projectId);
  return projectId;
}
