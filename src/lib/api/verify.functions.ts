import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { qieChainId } from "@/lib/api/chain-id";
import { chainConfig } from "@/lib/chains";
import { fetchExplorer } from "@/lib/api/explorer-fetch";
import { evmVersionFor } from "@/lib/compiler";
import { classifyRejection, type VerifyRejection } from "@/lib/verify-outcome";

// Every outbound request here has a timeout: the server function is cut off
// at 30 s, and the standard-input path may make two submissions plus an
// indexing check inside that.
const LIST_TIMEOUT_MS = 8_000;
const SUBMIT_TIMEOUT_MS = 10_000;
const READ_TIMEOUT_MS = 8_000;

type SubmitResult =
  | { ok: true; message: string }
  | { ok: false; message: string; reason: VerifyRejection };

function refused(status: number, message: string): SubmitResult {
  return { ok: false, message, reason: classifyRejection(status, message) };
}

/** Whether the explorer has indexed `address` as a contract. Submitting
 *  before it has returns 404 "Address is not a smart-contract", so this is
 *  checked first and the caller is told to retry instead. */
async function isIndexed(chainId: number, address: string): Promise<boolean | null> {
  try {
    const resp = await fetchExplorer(`${explorerBase(chainId)}/api/v2/addresses/${address}`, {
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    if (resp.status === 404) return false;
    if (!resp.ok) return null;
    const json = (await resp.json()) as { is_contract?: boolean };
    return json.is_contract === true;
  } catch {
    return null;
  }
}

const NOT_INDEXED: SubmitResult = {
  ok: false,
  reason: "not_indexed",
  message: "The explorer hasn't indexed this contract yet. Retry in a minute.",
};

// Contract source verification against the QIE explorer (Blockscout). DevStation
// templates are self-contained single files, so we use Blockscout's v2
// "flattened-code" verification endpoint and let it auto-detect constructor args
// from the creation transaction: no manual ABI encoding needed.
//
// Flow: submitVerification() POSTs the source + compiler settings, then the
// client polls getVerificationStatus() until the contract reports is_verified.

// Resolve the exact compiler build name Blockscout expects
// (e.g. "0.8.20" → "v0.8.20+commit.a1b79de6"). Cached per server instance.
let releasesCache: Record<string, string> | null = null;
export async function longCompilerVersion(short: string): Promise<string> {
  if (!releasesCache) {
    const resp = await fetch("https://binaries.soliditylang.org/bin/list.json", {
      signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
    });
    if (!resp.ok) throw new Error(`Could not load solc version list (${resp.status})`);
    releasesCache = ((await resp.json()) as { releases?: Record<string, string> }).releases ?? {};
  }
  const file = releasesCache[short];
  if (!file) throw new Error(`solc ${short} not found in the release list`);
  // "soljson-v0.8.20+commit.a1b79de6.js" → "v0.8.20+commit.a1b79de6"
  return file.replace(/^soljson-/, "").replace(/\.js$/, "");
}

function explorerBase(chainId: number): string {
  return chainConfig(chainId).explorerUrl.replace(/\/$/, "");
}

const submitInput = z.object({
  chainId: qieChainId,
  address: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  contractName: z.string().min(1),
  sourceCode: z.string().min(1),
  compilerVersion: z.string().min(3), // short, e.g. "0.8.20"
  optimization: z.boolean().default(false),
  optimizationRuns: z.number().int().positive().default(200),
  // Must match what the compiler actually targeted, or the explorer rebuilds
  // different bytecode and verification fails. The in-browser compiler pins
  // "shanghai" (see DEFAULT_EVM_VERSION in src/lib/compiler.ts), so that is
  // the default here too: "default" would let the explorer pick cancun.
  evmVersion: z.string().default("shanghai"),
  licenseType: z.string().default("mit"),
});

export const submitVerification = createServerFn({ method: "POST" })
  .inputValidator(submitInput)
  .handler(async ({ data }): Promise<SubmitResult> => {
    let compiler: string;
    try {
      compiler = await longCompilerVersion(data.compilerVersion);
    } catch (e) {
      return refused(400, e instanceof Error ? e.message : "version error");
    }
    if ((await isIndexed(data.chainId, data.address)) === false) return NOT_INDEXED;

    const url = `${explorerBase(data.chainId)}/api/v2/smart-contracts/${data.address}/verification/via/flattened-code`;
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
        body: JSON.stringify({
          compiler_version: compiler,
          source_code: data.sourceCode,
          contract_name: data.contractName,
          is_optimization_enabled: data.optimization,
          optimization_runs: data.optimizationRuns,
          // The same mapping the compiler applied, so a contract built with a
          // solc that predates shanghai is checked against what it really was.
          evm_version: evmVersionFor(data.compilerVersion, data.evmVersion),
          autodetect_constructor_args: true,
          license_type: data.licenseType,
        }),
      });
      const text = await resp.text();
      let message = text;
      try {
        message = (JSON.parse(text) as { message?: string }).message ?? text;
      } catch {
        /* keep raw text */
      }
      // 200/201 → accepted; 409 → already verified (treat as success).
      if (resp.ok || resp.status === 409) {
        return { ok: true, message: message || "Verification submitted" };
      }
      return refused(resp.status, message || `Explorer returned ${resp.status}`);
    } catch (e) {
      return refused(0, e instanceof Error ? e.message : "Request failed");
    }
  });

// Standard-JSON ("standard-input") verification. This is the robust path: we
// resubmit the EXACT solc standard-JSON input the in-browser worker compiled, so
// the explorer recompiles to byte-identical bytecode regardless of how many
// source files (e.g. OpenZeppelin imports) the contract pulls in. Flattened-code
// verification can't do this: it only carries the top source file.
const stdInput = z.object({
  chainId: qieChainId,
  address: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  contractName: z.string().min(1), // fully-qualified "File.sol:Name"
  standardJsonInput: z.string().min(1), // exact solc standard-JSON
  compilerVersion: z.string().min(3), // short, e.g. "0.8.20"
  constructorArgs: z.string().optional(), // 0x ABI-encoded tail, no selector
  licenseType: z.string().default("mit"),
});

export const submitStandardJsonVerification = createServerFn({ method: "POST" })
  .inputValidator(stdInput)
  .handler(async ({ data }): Promise<SubmitResult> => {
    let compiler: string;
    try {
      compiler = await longCompilerVersion(data.compilerVersion);
    } catch (e) {
      return refused(400, e instanceof Error ? e.message : "version error");
    }
    if ((await isIndexed(data.chainId, data.address)) === false) return NOT_INDEXED;

    const url = `${explorerBase(data.chainId)}/api/v2/smart-contracts/${data.address}/verification/via/standard-input`;
    const explicitArgs = data.constructorArgs && data.constructorArgs !== "0x";

    const parse = (text: string) => {
      try {
        return (JSON.parse(text) as { message?: string }).message ?? text;
      } catch {
        return text;
      }
    };
    const ok = (status: number) => status === 200 || status === 201 || status === 409;

    // Primary: multipart/form-data with the standard-JSON as an uploaded file -
    // the shape Blockscout's v2 standard-input endpoint expects. Never set the
    // content-type manually; fetch derives the multipart boundary.
    try {
      const fd = new FormData();
      fd.append("compiler_version", compiler);
      fd.append("contract_name", data.contractName);
      fd.append("license_type", data.licenseType);
      if (explicitArgs) {
        fd.append("autodetect_constructor_args", "false");
        fd.append("constructor_args", data.constructorArgs as string);
      } else {
        fd.append("autodetect_constructor_args", "true");
      }
      fd.append(
        "files[0]",
        new Blob([data.standardJsonInput], { type: "application/json" }),
        "input.json",
      );

      const resp = await fetch(url, {
        method: "POST",
        body: fd,
        signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
      });
      const text = await resp.text();
      if (ok(resp.status)) {
        return { ok: true, message: parse(text) || "Verification submitted" };
      }
      // Some Blockscout builds want a JSON body instead: fall back on a
      // request-shape rejection (400/422) before giving up.
      if (resp.status !== 400 && resp.status !== 422) {
        return refused(resp.status, parse(text) || `Explorer returned ${resp.status}`);
      }
    } catch (e) {
      return refused(0, e instanceof Error ? e.message : "Request failed");
    }

    // Fallback: JSON body carrying the standard-JSON as `source_code`.
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
        body: JSON.stringify({
          compiler_version: compiler,
          contract_name: data.contractName,
          source_code: data.standardJsonInput,
          license_type: data.licenseType,
          autodetect_constructor_args: !explicitArgs,
          ...(explicitArgs ? { constructor_args: data.constructorArgs } : {}),
        }),
      });
      const text = await resp.text();
      if (ok(resp.status)) {
        return { ok: true, message: parse(text) || "Verification submitted" };
      }
      return refused(resp.status, parse(text) || `Explorer returned ${resp.status}`);
    } catch (e) {
      return refused(0, e instanceof Error ? e.message : "Request failed");
    }
  });

const statusInput = z.object({
  chainId: qieChainId,
  address: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
});

export const getVerificationStatus = createServerFn({ method: "GET" })
  .inputValidator(statusInput)
  .handler(async ({ data }) => {
    const url = `${explorerBase(data.chainId)}/api/v2/smart-contracts/${data.address}`;
    try {
      const resp = await fetchExplorer(url, { signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
      if (resp.status === 404) return { verified: false as const, found: false as const };
      if (!resp.ok) return { verified: false as const, found: false as const };
      const json = (await resp.json()) as {
        is_verified?: boolean;
        is_partially_verified?: boolean;
        name?: string;
      };
      return {
        verified: json.is_verified === true,
        /** Verified with matching bytecode but different metadata: still a
         *  definitive answer, so polling can stop. */
        partial: json.is_partially_verified === true,
        found: true as const,
        name: json.name ?? null,
      };
    } catch {
      return { verified: false as const, found: false as const };
    }
  });

// The verified ABI for a contract, so the App Builder can generate a frontend
// for ANY verified address, not only something deployed in this browser.
//
// Deliberately a sibling of getVerificationStatus rather than an extra field on
// it: that one is polled in a loop after a deploy, and an ABI is a much larger
// payload to drag through every poll. Same endpoint, different purpose.
export const getContractAbi = createServerFn({ method: "GET" })
  .inputValidator(statusInput)
  .handler(async ({ data }) => {
    const url = `${explorerBase(data.chainId)}/api/v2/smart-contracts/${data.address}`;
    try {
      const resp = await fetchExplorer(url, { signal: AbortSignal.timeout(15_000) });
      if (!resp.ok) {
        return {
          ok: false as const,
          message:
            resp.status === 404
              ? "No contract found at that address on this network."
              : `Explorer returned ${resp.status}.`,
        };
      }
      const json = (await resp.json()) as {
        is_verified?: boolean;
        name?: string | null;
        abi?: unknown;
      };
      if (!Array.isArray(json.abi) || json.abi.length === 0) {
        return {
          ok: false as const,
          message: json.is_verified
            ? "That contract is verified but the explorer returned no ABI."
            : "That contract is not verified, so its ABI is unknown. Paste the ABI instead.",
        };
      }
      // Returned as a JSON string, not an array: a server function's return
      // type must be provably serializable, and `unknown[]` is not. The
      // caller parses it, which is also the boundary's real shape.
      return {
        ok: true as const,
        abiJson: JSON.stringify(json.abi),
        name: json.name ?? null,
        verified: json.is_verified === true,
      };
    } catch (e) {
      return {
        ok: false as const,
        message:
          e instanceof Error ? `Explorer unreachable: ${e.message}` : "Explorer unreachable.",
      };
    }
  });

// Has the explorer's indexer registered this address as a contract yet? Right
// after a deploy the creation tx is mined but Blockscout may not have indexed
// the address: submitting verification too early returns 404 "Address is not a
// smart-contract". Callers poll this until it returns true before submitting.
export const getIsContractIndexed = createServerFn({ method: "GET" })
  .inputValidator(statusInput)
  .handler(async ({ data }) => {
    const url = `${explorerBase(data.chainId)}/api/v2/addresses/${data.address}`;
    try {
      const resp = await fetchExplorer(url, { signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
      if (!resp.ok) return { indexed: false as const };
      const json = (await resp.json()) as { is_contract?: boolean };
      return { indexed: json.is_contract === true };
    } catch {
      return { indexed: false as const };
    }
  });
