import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  createPublicClient,
  formatEther,
  formatUnits,
  getAddress,
  decodeFunctionData,
  TransactionNotFoundError,
  TransactionReceiptNotFoundError,
  type Hex,
  type Log,
} from "viem";
import { qieTestnet, SUPPORTED_CHAINS, chainConfig, rpcTransport } from "@/lib/chains";
import { contractLabelRegistryAbi } from "@/lib/abis/contractLabelRegistry";
import { labelRegistryAddress, isContractConfigured } from "@/lib/contracts";

const SUBMIT_LABEL_SELECTOR = "0x194cab0d"; // submitLabel(address,string,string,string,bool)
import { decodeCalldata, knownContractName, decodeRevertData } from "@/lib/decode-abi";
import {
  REVERT_PATTERNS,
  type DecodedTx,
  type RouteCall,
  type TokenTransfer,
  type ApprovalRecord,
  type CallType,
  type DecodedEvent,
} from "@/lib/data/transactions";
import { contractCreators } from "@/lib/labels/creators";
import { fetchExplorer } from "@/lib/api/explorer-fetch";

// ERC-20 event topic0 hashes.
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const APPROVAL_TOPIC = "0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925";
const MAX_UINT = (1n << 256n) - 1n;

const ERC20_META_ABI = [
  {
    name: "symbol",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "string" }],
  },
  {
    name: "decimals",
    type: "function",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "uint8" }],
  },
] as const;

function clientFor(chainId: number) {
  const chain = SUPPORTED_CHAINS.find((c) => c.id === chainId) ?? qieTestnet;
  return createPublicClient({ chain, transport: rpcTransport(chain) });
}

interface RawCall {
  type?: string;
  from?: string;
  to?: string;
  input?: string;
  output?: string;
  gas?: string;
  gasUsed?: string;
  error?: string;
  calls?: RawCall[];
}

// A malformed or pathologically deep debug_traceTransaction response could
// otherwise recurse until it blows the call stack (RangeError). No real EVM
// call stack goes anywhere near this deep (the protocol itself caps call
// depth at 1024), so truncating here only ever affects garbage input, never
// a legitimate trace.
const MAX_CALL_DEPTH = 128;

function mapCallNode(node: RawCall, path: string, depth: number, addrs: Set<string>): RouteCall {
  const type: CallType = node.error
    ? "failed"
    : node.type === "STATICCALL"
      ? "view"
      : depth === 0
        ? "user"
        : "internal";
  const isCreate = node.type === "CREATE" || node.type === "CREATE2";
  const decoded = isCreate
    ? { fn: "constructor() [contract creation]", args: [] }
    : decodeCalldata(node.input);
  const to = node.to ?? "0x";
  if (to && to !== "0x") addrs.add(to.toLowerCase());
  const truncated = depth >= MAX_CALL_DEPTH && (node.calls?.length ?? 0) > 0;
  return {
    id: path,
    type,
    contractAddress: to,
    fn: truncated ? `${decoded.fn} [trace truncated: max depth reached]` : decoded.fn,
    args: decoded.args,
    events: [],
    gasUsed: node.gasUsed ? Number(BigInt(node.gasUsed)) : 0,
    children: truncated
      ? []
      : (node.calls ?? []).map((c, i) => mapCallNode(c, `${path}.${i + 1}`, depth + 1, addrs)),
  };
}

// Resolve a human-readable name for every address in the route: built-in
// DevStation registries first, then the onchain ContractLabelRegistry, then
// token symbols already fetched. Mutates the route tree in place.
function applyNames(route: RouteCall, names: Map<string, string>, chainId: number): void {
  const a = route.contractAddress.toLowerCase();
  route.contractName = knownContractName(route.contractAddress, chainId) || names.get(a);
  for (const child of route.children) applyNames(child, names, chainId);
}

function collectAddrs(route: RouteCall, out: Set<string>): void {
  if (route.contractAddress && route.contractAddress !== "0x")
    out.add(route.contractAddress.toLowerCase());
  for (const c of route.children) collectAddrs(c, out);
}

async function tokenMeta(client: ReturnType<typeof clientFor>, tokens: Set<string>) {
  const meta = new Map<string, { symbol: string; decimals: number }>();
  await Promise.all(
    [...tokens].map(async (addr) => {
      try {
        const [symbol, decimals] = await Promise.all([
          client.readContract({
            address: addr as Hex,
            abi: ERC20_META_ABI,
            functionName: "symbol",
          }),
          client.readContract({
            address: addr as Hex,
            abi: ERC20_META_ABI,
            functionName: "decimals",
          }),
        ]);
        meta.set(addr.toLowerCase(), { symbol: symbol as string, decimals: Number(decimals) });
      } catch {
        meta.set(addr.toLowerCase(), { symbol: `${addr.slice(0, 6)}…`, decimals: 18 });
      }
    }),
  );
  return meta;
}

function topicToAddress(topic: Hex): string {
  return getAddress(`0x${topic.slice(26)}`);
}

/** Whether the route below is a real call trace or only the top-level call.
 *  Returned alongside the tx (not inside DecodedTx) so the UI can say plainly
 *  that internal calls are missing instead of implying there were none. */
export interface TraceInfo {
  available: boolean;
  reason?: string;
}

/** Turn a debug_traceTransaction failure into something a user can act on.
 *  Some RPCs do not expose the debug namespace at all. */
export function traceUnavailableReason(err: unknown): string {
  const e = err as { code?: number; message?: string; shortMessage?: string; cause?: unknown };
  const text = `${e?.shortMessage ?? ""} ${e?.message ?? ""}`;
  const code = e?.code ?? (e?.cause as { code?: number } | undefined)?.code;
  if (
    code === -32601 ||
    /method .*(not found|not supported|does not exist|not available)|not whitelisted|unsupported method/i.test(
      text,
    )
  ) {
    return "This chain's RPC does not support debug_traceTransaction, so internal calls are unavailable. Only the top-level call is shown.";
  }
  return "The call trace could not be fetched from this chain's RPC, so internal calls are unavailable. Only the top-level call is shown.";
}

interface ReceiptLog {
  address: string;
  topics: readonly Hex[];
  data: Hex;
}

/** Decode one receipt log into a route event. Transfer and Approval get named
 *  args (amounts scaled by the token's decimals); anything else is shown by
 *  its topic0 and raw topics/data, which is still more honest than nothing. */
export function logToEvent(
  log: ReceiptLog,
  sym: (addr: string) => string,
  dec: (addr: string) => number,
): DecodedEvent {
  const [t0, ...rest] = log.topics;
  if ((t0 === TRANSFER_TOPIC || t0 === APPROVAL_TOPIC) && log.topics.length === 3) {
    const isApproval = t0 === APPROVAL_TOPIC;
    let amount = log.data as string;
    try {
      const raw = BigInt(log.data);
      amount =
        isApproval && raw >= MAX_UINT / 2n
          ? "Unlimited"
          : `${formatUnits(raw, dec(log.address))} ${sym(log.address)}`;
    } catch {
      /* non-numeric data: keep the raw hex */
    }
    return {
      name: isApproval ? "Approval" : "Transfer",
      isApproval,
      args: [
        { name: isApproval ? "owner" : "from", type: "address", value: topicToAddress(rest[0]) },
        { name: isApproval ? "spender" : "to", type: "address", value: topicToAddress(rest[1]) },
        { name: "value", type: "uint256", value: amount },
      ],
    };
  }
  return {
    name: t0 ? `event ${t0.slice(0, 10)}…` : "anonymous event",
    args: [
      ...rest.map((t, i) => ({ name: `topic${i + 1}`, type: "bytes32", value: t as string })),
      ...(log.data && log.data !== "0x" ? [{ name: "data", type: "bytes", value: log.data }] : []),
    ],
  };
}

/** Put each receipt log on a call node. A receipt does not say which frame
 *  emitted a log, only which address did, so this attributes it to the
 *  deepest non-reverted node whose target is that address (first in
 *  execution order on a tie). Reverted frames are skipped because their logs
 *  never reach the receipt. A log whose address matches no node (or every
 *  log, when only the top-level call is known) lands on the root, so no
 *  event is ever silently dropped. Mutates the route tree in place. */
export function attachLogs(route: RouteCall, events: { address: string; event: DecodedEvent }[]) {
  const best = new Map<string, { node: RouteCall; depth: number }>();
  const walk = (node: RouteCall, depth: number) => {
    if (node.type === "failed") return;
    const a = node.contractAddress.toLowerCase();
    const cur = best.get(a);
    if (!cur || depth > cur.depth) best.set(a, { node, depth });
    for (const c of node.children) walk(c, depth + 1);
  };
  walk(route, 0);
  for (const { address, event } of events) {
    (best.get(address.toLowerCase())?.node ?? route).events.push(event);
  }
}

/** viem throws these when the node simply has no such tx/receipt. Anything
 *  else (timeout, 5xx, connection refused) is the RPC being unavailable,
 *  which must not be reported to the user as "not found". */
function isNotFound(e: unknown): boolean {
  return e instanceof TransactionNotFoundError || e instanceof TransactionReceiptNotFoundError;
}
async function orNull<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

const decodeInput = z.object({
  txHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/, "Invalid transaction hash"),
  chainId: z.number().optional(),
});

// Decode a real QIE transaction: overview, ERC-20 transfers/approvals, an
// execution route (via callTracer when the RPC supports it, otherwise a single
// top-level call), and a human-readable revert reason on failure.
export const decodeTransaction = createServerFn({ method: "POST" })
  .inputValidator(decodeInput)
  .handler(
    async ({
      data,
    }): Promise<
      | { status: "success"; tx: DecodedTx; trace: TraceInfo }
      | { status: "notfound" }
      | { status: "pending" }
      | { status: "error"; error: string }
    > => {
      const chainId = data.chainId ?? qieTestnet.id;
      const hash = data.txHash as Hex;
      const client = clientFor(chainId);

      try {
        // Only a genuine "no such transaction" is notfound; an RPC failure
        // throws through to the catch below and is reported as an error, so
        // the page can offer a retry instead of claiming the hash is unknown.
        const [tx, receipt] = await Promise.all([
          orNull(client.getTransaction({ hash })),
          orNull(client.getTransactionReceipt({ hash })),
        ]);
        if (!tx) return { status: "notfound" };
        if (!receipt) return { status: "pending" };

        const block = await client.getBlock({ blockNumber: receipt.blockNumber }).catch(() => null);
        const gasPrice = receipt.effectiveGasPrice ?? tx.gasPrice ?? 0n;
        const gasCostQIE = Number(formatUnits(gasPrice * receipt.gasUsed, 18));

        // ERC-20 transfers + approvals from logs.
        const tokenAddrs = new Set<string>();
        for (const log of receipt.logs) {
          if (log.topics[0] === TRANSFER_TOPIC || log.topics[0] === APPROVAL_TOPIC) {
            tokenAddrs.add(log.address.toLowerCase());
          }
        }
        const meta = await tokenMeta(client, tokenAddrs);
        const sym = (addr: string) =>
          meta.get(addr.toLowerCase())?.symbol ?? `${addr.slice(0, 6)}…`;
        const dec = (addr: string) => meta.get(addr.toLowerCase())?.decimals ?? 18;

        const tokenTransfers: TokenTransfer[] = [];
        const approvals: ApprovalRecord[] = [];
        for (const log of receipt.logs as Log[]) {
          const t0 = log.topics[0];
          if (t0 === TRANSFER_TOPIC && log.topics.length === 3) {
            const raw = BigInt(log.data);
            tokenTransfers.push({
              token: log.address,
              tokenSymbol: sym(log.address),
              from: topicToAddress(log.topics[1] as Hex),
              to: topicToAddress(log.topics[2] as Hex),
              amount: formatUnits(raw, dec(log.address)),
              raw: raw.toString(),
            });
          } else if (t0 === APPROVAL_TOPIC && log.topics.length === 3) {
            const raw = BigInt(log.data);
            const unlimited = raw >= MAX_UINT / 2n;
            approvals.push({
              token: log.address,
              tokenSymbol: sym(log.address),
              owner: topicToAddress(log.topics[1] as Hex),
              spender: topicToAddress(log.topics[2] as Hex),
              amount: unlimited ? "Unlimited" : formatUnits(raw, dec(log.address)),
              unlimited,
              risk: unlimited ? "High" : "Low",
            });
          }
        }

        // Execution route: prefer callTracer, fall back to a single top-level call.
        const routeAddrs = new Set<string>();
        let route: RouteCall;
        let traceInfo: TraceInfo = { available: true };
        try {
          const trace = (await client.request({
            method: "debug_traceTransaction" as never,
            params: [hash, { tracer: "callTracer" }] as never,
          })) as RawCall;
          route = mapCallNode(trace, "r", 0, routeAddrs);
        } catch (traceErr) {
          // Not silent: the caller is told the tree is only the top-level call.
          traceInfo = { available: false, reason: traceUnavailableReason(traceErr) };
          const decoded = decodeCalldata(tx.input);
          const isCreate = !tx.to && !!receipt.contractAddress;
          route = {
            id: "r",
            type: receipt.status === "reverted" ? "failed" : "user",
            contractAddress: tx.to ?? receipt.contractAddress ?? "0x",
            fn: isCreate ? "constructor() [contract creation]" : decoded.fn,
            args: isCreate ? [] : decoded.args,
            events: [],
            gasUsed: Number(receipt.gasUsed),
            children: [],
          };
        }
        collectAddrs(route, routeAddrs);
        attachLogs(
          route,
          (receipt.logs as Log[]).map((log) => ({
            address: log.address,
            event: logToEvent(log, sym, dec),
          })),
        );

        // Resolve human-readable names for every address in the route from the
        // onchain ContractLabelRegistry (batched), then apply them to the tree.
        const names = new Map<string, string>();
        const labelReg = labelRegistryAddress(chainId);
        if (isContractConfigured(labelReg) && routeAddrs.size > 0) {
          // Read labels from the registry's submitLabel tx history via the
          // explorer. The contract's batchGetLabels/getLabelName views return
          // strings and REVERT on QIE (missing MCOPY opcode 0x5e), so we decode
          // calldata instead.
          try {
            const api = chainConfig(chainId).explorerApiUrl;
            const resp = await fetchExplorer(
              `${api}?module=account&action=txlist&address=${labelReg}&sort=asc`,
            );
            const json = (await resp.json()) as {
              result?: Array<{ to?: string; from?: string; input?: string; isError?: string }>;
            };
            // Every submission per address, oldest first. The registry
            // accepts a label for any address from anyone, so the most recent
            // one is whatever the last stranger wrote.
            const submissions = new Map<string, Array<{ name: string; from: string }>>();
            for (const t of json.result ?? []) {
              if (t.to?.toLowerCase() !== labelReg.toLowerCase()) continue;
              if (!(t.input ?? "").startsWith(SUBMIT_LABEL_SELECTOR)) continue;
              if (t.isError !== "0") continue;
              try {
                const d = decodeFunctionData({
                  abi: contractLabelRegistryAbi,
                  data: t.input as Hex,
                });
                if (d.functionName !== "submitLabel") continue;
                const addr = (d.args[0] as string).toLowerCase();
                if (!routeAddrs.has(addr)) continue;
                const list = submissions.get(addr) ?? [];
                list.push({
                  name: String(d.args[1]).slice(0, 80),
                  from: (t.from ?? "").toLowerCase(),
                });
                submissions.set(addr, list);
              } catch {
                /* skip */
              }
            }
            // The deployer's own name wins; failing that the first one ever
            // submitted, marked as unverified so it does not read as a fact.
            const creators =
              submissions.size > 0
                ? await contractCreators(chainId, [...submissions.keys()])
                : null;
            for (const [addr, list] of submissions) {
              const creator = creators?.get(addr);
              const byDeployer = creator
                ? [...list].reverse().find((s) => s.from === creator)
                : undefined;
              names.set(addr, byDeployer ? byDeployer.name : `${list[0].name} (unverified)`);
            }
          } catch {
            /* explorer unreachable; fall back to built-in + token names */
          }
        }
        // Token symbols are also useful names for token contracts in the route.
        for (const [addr, m] of meta) if (!names.has(addr)) names.set(addr, m.symbol);
        applyNames(route, names, chainId);

        // Revert reason via simulation (best-effort).
        let revertReason: string | undefined;
        let revertExplain: string | undefined;
        let revertFix: string | undefined;
        if (receipt.status === "reverted") {
          try {
            // Replay as the original sender with the original value and gas,
            // against the state just before its block: without `from`, any
            // msg.sender check (ownership, allowance, balance) reverts for a
            // different reason than the real tx did, or not at all.
            await client.call({
              account: tx.from,
              to: tx.to ?? undefined,
              data: tx.input,
              value: tx.value,
              gas: tx.gas,
              blockNumber:
                receipt.blockNumber > 0n ? receipt.blockNumber - 1n : receipt.blockNumber,
            });
          } catch (err: unknown) {
            const e = err as {
              shortMessage?: string;
              details?: string;
              message?: string;
              data?: Hex;
              cause?: { data?: Hex; cause?: { data?: Hex } };
            };
            revertReason = e.shortMessage || e.details || e.message || "Reverted without reason";
            const pattern = Object.keys(REVERT_PATTERNS).find((p) => revertReason?.includes(p));
            if (pattern) {
              revertExplain = REVERT_PATTERNS[pattern].explain;
              revertFix = REVERT_PATTERNS[pattern].fix;
            } else {
              // Not a known OZ-style revert STRING: try decoding the raw
              // revert bytes as a Panic(uint256) or one of DevStation's own
              // known custom errors, which the string-matching table above
              // can't catch (viem's shortMessage often just says "reverted"
              // for these instead of including the raw reason text).
              const rawData = e.data ?? e.cause?.data ?? e.cause?.cause?.data;
              const decoded = decodeRevertData(rawData);
              if (decoded) revertExplain = decoded;
            }
          }
        }

        const decoded: DecodedTx = {
          hash: tx.hash,
          chainId,
          status: receipt.status === "success" ? "SUCCESS" : "REVERTED",
          blockNumber: Number(receipt.blockNumber),
          timestamp: block ? Number(block.timestamp) * 1000 : Date.now(),
          from: tx.from,
          to: tx.to ?? "0x",
          value: formatEther(tx.value),
          gasUsed: Number(receipt.gasUsed),
          gasPriceGwei: Number(formatUnits(gasPrice, 9)),
          gasCostQIE,
          revertReason,
          revertExplain,
          revertFix,
          route,
          tokenTransfers,
          approvals,
        };
        return { status: "success", tx: decoded, trace: traceInfo };
      } catch (error) {
        return {
          status: "error",
          error: error instanceof Error ? error.message : "Failed to decode",
        };
      }
    },
  );
