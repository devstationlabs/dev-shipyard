// The plugin bridge: what a plugin's panel may ask DevStation, and in which
// shape. Pure (no DOM, no wallet), so every rule here is unit-tested.
//
// A panel runs in an iframe sandboxed WITHOUT allow-same-origin: it cannot
// read DevStation's pages, storage or wallet. All it can do is post messages,
// and each one is checked here before PluginFrame acts on it:
//
//   devstation_context  who is connected, on which chain        (always)
//   chain_read          call a view function on a QIE chain      (always)
//   chain_balance       a QIE balance                            (always)
//   chain_receipt       wait for a transaction, with its logs    (always)
//   chain_simulate      dry-run a write from the connected wallet ("wallet")
//   open_url            open an https page in a new tab          (always)
//   wallet_write        send a transaction                       ("wallet")
//   editor_write        add a file under plugins/<id>/           ("editor")
//   terminal_print      print a line in the terminal             ("terminal")
//   command_done        finish a terminal command                ("terminal")
//   faucet_drip         1 test QIE from DevStation's faucet       ("faucet")
//
// There is no raw signing, no raw JSON-RPC and no way to name the target of a
// transaction as anything but a contract call the panel spells out: the
// review screen decodes it like any other, and the person approves or not.

import type { Abi, AbiFunction } from "viem";
import type { Permission, PluginManifest } from "./manifest";

export const PLUGIN_TAG = "devstation-plugin";

export type BridgeMethod =
  | "devstation_context"
  | "chain_read"
  | "chain_balance"
  | "chain_receipt"
  | "chain_simulate"
  | "open_url"
  | "wallet_write"
  | "editor_write"
  | "terminal_print"
  | "command_done"
  | "faucet_drip";

const NEEDS: Partial<Record<BridgeMethod, Permission>> = {
  wallet_write: "wallet",
  chain_simulate: "wallet",
  editor_write: "editor",
  terminal_print: "terminal",
  command_done: "terminal",
  faucet_drip: "faucet",
};

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const HASH = /^0x[0-9a-fA-F]{64}$/;

export type BridgeOp =
  | { method: "devstation_context" }
  | {
      method: "chain_read";
      chainId: number;
      address: `0x${string}`;
      abi: Abi;
      functionName: string;
      args: unknown[];
    }
  | { method: "chain_balance"; chainId: number; address: `0x${string}` | null }
  | { method: "chain_receipt"; chainId: number; hash: `0x${string}` }
  | {
      /** eth_call of a state-changing function from the connected wallet,
       *  exactly as wallet_write would send it: its return value (Compound's
       *  error code, say) or its revert, without a transaction. Always from
       *  the connected wallet, never an address the panel names. */
      method: "chain_simulate";
      chainId: number;
      address: `0x${string}`;
      abi: Abi;
      functionName: string;
      args: unknown[];
      /** Wei, as a decimal string. */
      value: string;
    }
  | { method: "open_url"; url: string }
  | {
      method: "wallet_write";
      chainId: number;
      address: `0x${string}`;
      abi: Abi;
      functionName: string;
      args: unknown[];
      /** Wei, as a decimal string. */
      value: string;
    }
  | { method: "editor_write"; path: string; content: string }
  | { method: "terminal_print"; text: string; status: PrintStatus }
  | { method: "command_done"; id: number; ok: boolean; error?: string }
  | { method: "faucet_drip" };

export type PrintStatus = "info" | "success" | "warning" | "error";

export type BridgeCheck = { ok: true; op: BridgeOp } | { ok: false; error: string };

const fail = (error: string): BridgeCheck => ({ ok: false, error });

/** Where a plugin's files go in the editor: under its own folder, always. */
export function pluginFilePath(pluginId: string, path: string): string | null {
  const clean = path.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!clean || clean.length > 160) return null;
  const parts = clean.split("/");
  if (parts.some((p) => p === "" || p === "." || p === ".." || p.startsWith("."))) return null;
  if (!/^[A-Za-z0-9_][A-Za-z0-9_./-]*\.(sol|md|json|txt)$/.test(clean)) return null;
  return `plugins/${pluginId}/${clean}`;
}

/** The one function a call names, from an ABI the panel sent. */
function pickFunction(
  abiRaw: unknown,
  functionName: unknown,
  argCount: number,
): { abi: Abi; fn: AbiFunction } | string {
  if (!Array.isArray(abiRaw) || abiRaw.length === 0 || abiRaw.length > 200) {
    return "abi must be a list of ABI entries.";
  }
  if (typeof functionName !== "string" || !/^[A-Za-z_]\w{0,63}$/.test(functionName)) {
    return "functionName is missing.";
  }
  const fns = (abiRaw as Array<Record<string, unknown>>).filter(
    (x) => x && x.type === "function" && x.name === functionName,
  );
  const fn = fns.find((f) => ((f.inputs as unknown[] | undefined)?.length ?? 0) === argCount);
  if (!fn) return `The ABI has no function ${functionName} taking ${argCount} argument(s).`;
  if (!Array.isArray(fn.inputs ?? []) || !Array.isArray(fn.outputs ?? [])) {
    return "The ABI entry is malformed.";
  }
  return { abi: [fn] as unknown as Abi, fn: fn as unknown as AbiFunction };
}

function chainOf(manifest: PluginManifest, raw: unknown): number | string {
  const chainId = typeof raw === "string" ? Number(raw) : raw;
  if (typeof chainId !== "number" || !manifest.networks.includes(chainId as 1983 | 1990)) {
    return `chainId must be one of this plugin's networks (${manifest.networks.join(", ")}).`;
  }
  return chainId;
}

/** Decimal or 0x wei, as a decimal string. */
function weiOf(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === "" || raw === 0) return "0";
  try {
    if (typeof raw === "number" && !Number.isSafeInteger(raw)) return null;
    const v = BigInt(raw as string | number);
    return v < 0n ? null : v.toString();
  } catch {
    return null;
  }
}

/**
 * Check one request from a plugin's panel. Returns the operation to perform,
 * or the reason it is refused (sent back to the panel as the error).
 */
export function checkBridgeRequest(
  manifest: PluginManifest,
  granted: readonly Permission[],
  method: unknown,
  params: unknown,
): BridgeCheck {
  if (typeof method !== "string") return fail("method is missing.");
  const need = NEEDS[method as BridgeMethod];
  if (need && !granted.includes(need)) {
    return fail(`This plugin does not have the "${need}" permission.`);
  }
  const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;

  switch (method as BridgeMethod) {
    case "devstation_context":
      return { ok: true, op: { method: "devstation_context" } };
    case "faucet_drip":
      return { ok: true, op: { method: "faucet_drip" } };

    case "chain_read":
    case "chain_simulate":
    case "wallet_write": {
      const chainId = chainOf(manifest, p.chainId);
      if (typeof chainId === "string") return fail(chainId);
      if (typeof p.address !== "string" || !ADDRESS.test(p.address)) {
        return fail("address must be a 0x address.");
      }
      const args = p.args === undefined ? [] : p.args;
      if (!Array.isArray(args) || args.length > 16) return fail("args must be a list.");
      const picked = pickFunction(p.abi, p.functionName, args.length);
      if (typeof picked === "string") return fail(picked);
      const mut = picked.fn.stateMutability;
      if (method === "chain_read") {
        if (mut !== "view" && mut !== "pure") {
          return fail(`${picked.fn.name} changes state: use DevStation.write for it.`);
        }
        return {
          ok: true,
          op: {
            method: "chain_read",
            chainId,
            address: p.address as `0x${string}`,
            abi: picked.abi,
            functionName: picked.fn.name,
            args,
          },
        };
      }
      if (mut === "view" || mut === "pure") {
        return fail(`${picked.fn.name} only reads: use DevStation.read for it.`);
      }
      const value = weiOf(p.value);
      if (value === null) return fail("value must be a whole number of wei.");
      if (value !== "0" && mut !== "payable") {
        return fail(`${picked.fn.name} is not payable, so it cannot take a value.`);
      }
      return {
        ok: true,
        op: {
          method: method as "wallet_write" | "chain_simulate",
          chainId,
          address: p.address as `0x${string}`,
          abi: picked.abi,
          functionName: picked.fn.name,
          args,
          value,
        },
      };
    }

    case "chain_balance": {
      const chainId = chainOf(manifest, p.chainId);
      if (typeof chainId === "string") return fail(chainId);
      if (p.address !== undefined && (typeof p.address !== "string" || !ADDRESS.test(p.address))) {
        return fail("address must be a 0x address.");
      }
      return {
        ok: true,
        op: {
          method: "chain_balance",
          chainId,
          address: (p.address as `0x${string}` | undefined) ?? null,
        },
      };
    }

    case "chain_receipt": {
      const chainId = chainOf(manifest, p.chainId);
      if (typeof chainId === "string") return fail(chainId);
      if (typeof p.hash !== "string" || !HASH.test(p.hash)) return fail("hash is not valid.");
      return { ok: true, op: { method: "chain_receipt", chainId, hash: p.hash as `0x${string}` } };
    }

    case "open_url": {
      if (typeof p.url !== "string" || p.url.length > 1000) return fail("url is missing.");
      let url: URL;
      try {
        url = new URL(p.url);
      } catch {
        return fail("url is not valid.");
      }
      if (url.protocol !== "https:") return fail("Only https:// pages can be opened.");
      return { ok: true, op: { method: "open_url", url: url.toString() } };
    }

    case "editor_write": {
      if (typeof p.path !== "string") return fail("path is missing.");
      const path = pluginFilePath(manifest.id, p.path);
      if (!path) return fail("path must be a plain relative .sol, .md, .json or .txt path.");
      if (typeof p.content !== "string" || p.content.length > 200_000) {
        return fail("content must be text, at most 200 KB.");
      }
      return { ok: true, op: { method: "editor_write", path, content: p.content } };
    }

    case "terminal_print": {
      if (typeof p.text !== "string") return fail("text is missing.");
      const status = (["info", "success", "warning", "error"] as const).find((s) => s === p.status);
      return {
        ok: true,
        op: { method: "terminal_print", text: p.text.slice(0, 2000), status: status ?? "info" },
      };
    }

    case "command_done": {
      if (typeof p.id !== "number") return fail("id is missing.");
      return {
        ok: true,
        op: {
          method: "command_done",
          id: p.id,
          ok: p.ok !== false,
          error: typeof p.error === "string" ? p.error.slice(0, 500) : undefined,
        },
      };
    }

    default:
      return fail(`Unknown method ${method}.`);
  }
}

/** Results go back over postMessage: bigints become decimal strings. */
export function toPlain(value: unknown, depth = 0): unknown {
  if (depth > 12) return null;
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map((v) => toPlain(v, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, toPlain(v, depth + 1)]),
    );
  }
  return value;
}

/** Arguments arrive as JSON: numbers for uint/int parameters may be decimal
 *  strings (a JS number loses precision past 2^53), so they become bigints. */
export function prepareArgs(fn: AbiFunction, args: unknown[]): unknown[] {
  return fn.inputs.map((input, i) => convert(input, args[i]));
}

function convert(param: { type: string; components?: readonly unknown[] }, v: unknown): unknown {
  const t = param.type;
  if (t.endsWith("]")) {
    const inner = { ...param, type: t.slice(0, t.lastIndexOf("[")) };
    return Array.isArray(v) ? v.map((x) => convert(inner, x)) : v;
  }
  if (/^u?int\d*$/.test(t) && (typeof v === "string" || typeof v === "number")) {
    try {
      return BigInt(v);
    } catch {
      return v;
    }
  }
  if (t === "tuple" && param.components && v && typeof v === "object") {
    const comps = param.components as Array<{ name?: string; type: string }>;
    if (Array.isArray(v)) return comps.map((c, i) => convert(c, v[i]));
    const o = v as Record<string, unknown>;
    return Object.fromEntries(comps.map((c) => [c.name ?? "", convert(c, o[c.name ?? ""])]));
  }
  return v;
}
