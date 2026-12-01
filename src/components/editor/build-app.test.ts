import { describe, expect, it } from "bun:test";
import type { CompileOutput } from "@/lib/compiler";
import { buildApp, mainContract, type BuildDeps } from "./build-app";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const solc = require("solc");

// The terminal's build, end to end with a scripted AI: the contract is
// compiled for real (solc), run in a real in-browser EVM, "deployed" by a fake
// wallet, and the app is generated and wired to that address.

function compileReal(code: string): CompileOutput {
  const out = JSON.parse(
    solc.compile(
      JSON.stringify({
        language: "Solidity",
        sources: { "App.sol": { content: code } },
        settings: {
          evmVersion: "shanghai",
          outputSelection: {
            "*": { "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object"] },
          },
        },
      }),
    ),
  );
  const errors = (out.errors ?? []).filter((e: { severity: string }) => e.severity === "error");
  const contracts: CompileOutput["contracts"] = {};
  for (const [n, c] of Object.entries(
    (out.contracts?.["App.sol"] ?? {}) as Record<string, never>,
  )) {
    const art = c as {
      abi: unknown[];
      evm: { bytecode: { object: string }; deployedBytecode: { object: string } };
    };
    contracts[n] = {
      abi: art.abi,
      bytecode: `0x${art.evm.bytecode.object}`,
      deployedBytecode: `0x${art.evm.deployedBytecode.object}`,
      qualifiedName: `App.sol:${n}`,
    };
  }
  return {
    status: errors.length ? "error" : "success",
    contracts,
    errors,
    warnings: [],
    resolvedImports: [],
    importErrors: [],
    standardJsonInput: "",
    timeMs: 0,
  };
}

const BROKEN =
  "```solidity\n// SPDX-License-Identifier: MIT\npragma solidity ^0.8.20;\ncontract TipJar { uint public total = ; }\n```";
const GOOD = `A tip jar.
\`\`\`solidity
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
contract TipJar {
    address public owner;
    uint256 public total;
    event Tipped(address indexed from, uint256 amount, string note);
    constructor() { owner = msg.sender; }
    function tip(string calldata note) external payable {
        require(msg.value > 0, "Send some QIE");
        total += msg.value;
        emit Tipped(msg.sender, msg.value, note);
    }
}
\`\`\``;

describe("terminal build", () => {
  it("writes, fixes, tests, deploys and wires an app to the address", async () => {
    const lines: string[] = [];
    const replies = [BROKEN, GOOD, "Here is the app. (no file changes)"];
    const asked: string[] = [];
    const written: Record<string, string> = {};
    let saved: Parameters<BuildDeps["saveApp"]>[0] | null = null;
    let previewed = "";
    const deps: BuildDeps = {
      print: (t) => lines.push(t),
      compile: async (code) => compileReal(code),
      chat: async ({ messages }) => {
        asked.push(String(messages[messages.length - 1].content));
        return replies.shift() ?? "";
      },
      deploy: async (contracts, name) => {
        expect(Object.keys(contracts)).toContain(name);
        return "0x00000000000000000000000000000000000Ab0de";
      },
      saveApp: (app) => {
        saved = app;
        return "proj-1";
      },
      writeWorkspace: (entries) => entries.forEach((e) => (written[e.path] = e.content)),
      openPreview: (id) => (previewed = id),
    };
    const id = await buildApp(deps, "a tip jar where fans send QIE with a note");
    expect(id).toBe("proj-1");
    expect(previewed).toBe("proj-1");
    // The compiler error went back to the AI.
    expect(asked[1]).toMatch(/compiler .* reports/i);
    expect(saved!.attached).toMatchObject({
      name: "TipJar",
      address: "0x00000000000000000000000000000000000Ab0de",
    });
    expect(saved!.files["app/contract.js"]).toContain("0x00000000000000000000000000000000000Ab0de");
    expect(Object.keys(written)).toContain("apps/tip-jar/contracts/TipJar.sol");
    expect(Object.keys(written)).toContain("apps/tip-jar/app/contract.js");
    expect(saved!.name).toBe("Tip Jar");
    expect(lines.some((l) => /Ran in an in-browser EVM/.test(l))).toBe(true);
  }, 120_000);

  it("stops cleanly when the deploy is cancelled", async () => {
    const lines: string[] = [];
    const id = await buildApp(
      {
        print: (t) => lines.push(t),
        compile: async (code) => compileReal(code),
        chat: async () => GOOD,
        deploy: async () => null,
        saveApp: () => {
          throw new Error("must not save");
        },
        writeWorkspace: () => {},
        openPreview: () => {
          throw new Error("must not preview");
        },
      },
      "a tip jar where fans send QIE",
    );
    expect(id).toBeNull();
    expect(lines.some((l) => /Deploy cancelled/.test(l))).toBe(true);
  }, 60_000);

  it("folder names stop at a word", async () => {
    const { appSlug } = await import("./build-app");
    expect(appSlug("A tip jar where fans send QIE with a note")).toBe(
      "a-tip-jar-where-fans-send-qie-with-a",
    );
    expect(appSlug("Voting")).toBe("voting");
    expect(appSlug("!!!")).toBe("app");
  });

  it("names the app after its contract", async () => {
    const { displayName } = await import("./build-app");
    expect(displayName("TipJar")).toBe("Tip Jar");
    expect(displayName("NFTMarket")).toBe("NFT Market");
    expect(displayName("Voting")).toBe("Voting");
    expect(displayName("ERC20Faucet")).toBe("ERC20 Faucet");
  });

  it("picks the deployable contract", () => {
    const r = compileReal(GOOD.split("```solidity\n")[1].split("```")[0]);
    expect(mainContract(GOOD, r)).toBe("TipJar");
  });
});
