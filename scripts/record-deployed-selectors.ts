// Records which functions DevStation's deployed contracts actually answer, per
// chain, into src/lib/onchain/deployed-selectors.json. Read-only: one
// eth_getCode per contract, no key, no transaction.
//
// The source in contracts/*.sol has moved on since the contracts were
// deployed (the marketplace gained `…WithMaxPrice` and `withdrawTo`, the label
// registry gained two-step ownership and byte caps), and the deployed versions
// differ between chains. The app's ABIs come from the current source, so this
// fixture is what src/lib/onchain/capabilities.test.ts checks the app against:
// no code path may call a function the deployed contract does not have.
//
// A function is "present" when its 4-byte selector appears as a PUSH4
// immediate in the runtime code, which is how solc's dispatcher compares it.
//
// Usage: bun run scripts/record-deployed-selectors.ts

import { toFunctionSelector, type Abi, type AbiFunction, type AbiParameter } from "viem";
import * as fs from "node:fs";
import * as path from "node:path";
import { contractLabelRegistryAbi } from "../src/lib/abis/contractLabelRegistry";
import { devStationMarketplaceAbi } from "../src/lib/abis/devStationMarketplace";
import { projectRegistryAbi } from "../src/lib/abis/projectRegistry";
import { templateRegistryAbi } from "../src/lib/abis/templateRegistry";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "src/lib/onchain/deployed-selectors.json");

const RPC: Record<number, string> = {
  1990: "https://rpc5mainnet.qie.digital/",
  1983: "https://rpc1testnet.qie.digital/",
};

// The default addresses in src/lib/contracts.ts.
const CONTRACTS: Record<string, { abi: Abi; address: Record<number, string> }> = {
  marketplace: {
    abi: devStationMarketplaceAbi as Abi,
    address: {
      1990: "0x466b9b6b3f5da53f9564c96b292bbd4833dedc47",
      1983: "0x466b9b6b3f5da53f9564c96b292bbd4833dedc47",
    },
  },
  labelRegistry: {
    abi: contractLabelRegistryAbi as Abi,
    address: {
      1990: "0x7bc15911584f9c3a741013f51b1a061eb43b42f3",
      1983: "0x7bc15911584f9c3a741013f51b1a061eb43b42f3",
    },
  },
  projectRegistry: {
    abi: projectRegistryAbi as Abi,
    address: {
      1990: "0x673e3d4d7f6043d0384e95ce0c110f09e09ec708",
      1983: "0x75d7b39bc827367c409e1a2bf805bd5f337ca27b",
    },
  },
  templateRegistry: {
    abi: templateRegistryAbi as Abi,
    address: {
      1990: "0xdfe2f883bab871fe128eedc05c954cf069e67302",
      1983: "0xdfe2f883bab871fe128eedc05c954cf069e67302",
    },
  },
};

async function rpc(chainId: number, method: string, params: unknown[]): Promise<string> {
  const res = await fetch(RPC[chainId], {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: string; error?: { message: string } };
  if (body.error || typeof body.result !== "string") {
    throw new Error(`${method} on ${chainId}: ${body.error?.message ?? "no result"}`);
  }
  return body.result;
}

function push4s(code: string): Set<string> {
  const bytes = Buffer.from(code.replace(/^0x/, ""), "hex");
  const out = new Set<string>();
  for (let i = 0; i < bytes.length; i++) {
    const op = bytes[i];
    if (op === 0x63) out.add(`0x${bytes.subarray(i + 1, i + 5).toString("hex")}`);
    if (op >= 0x60 && op <= 0x7f) i += op - 0x5f; // skip PUSHn immediates
  }
  return out;
}

function typeOf(p: AbiParameter): string {
  if (p.type.startsWith("tuple")) {
    const comps = (p as { components: readonly AbiParameter[] }).components;
    return `(${comps.map(typeOf).join(",")})${p.type.slice(5)}`;
  }
  return p.type;
}

const result: Record<string, Record<string, unknown>> = {};
for (const [name, { abi, address }] of Object.entries(CONTRACTS)) {
  result[name] = {};
  for (const chainId of [1990, 1983]) {
    const [code, block] = await Promise.all([
      rpc(chainId, "eth_getCode", [address[chainId], "latest"]),
      rpc(chainId, "eth_blockNumber", []),
    ]);
    const sels = push4s(code);
    const present: string[] = [];
    const missing: string[] = [];
    for (const fn of abi.filter((x): x is AbiFunction => x.type === "function")) {
      const sig = `${fn.name}(${fn.inputs.map(typeOf).join(",")})`;
      (sels.has(toFunctionSelector(sig)) ? present : missing).push(sig);
    }
    result[name][String(chainId)] = {
      address: address[chainId],
      recordedAtBlock: Number(block),
      codeBytes: (code.length - 2) / 2,
      present: present.sort(),
      missing: missing.sort(),
    };
    console.log(`${name} on ${chainId}: ${present.length} present, missing ${missing.join(", ")}`);
  }
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(
  OUT,
  JSON.stringify(
    { recordedAt: new Date().toISOString().slice(0, 10), contracts: result },
    null,
    2,
  ) + "\n",
);
console.log(`Wrote ${path.relative(ROOT, OUT)}`);
