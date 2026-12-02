// What the ContractLabelRegistry holds, and how far each label can be trusted.
//
// Where the registry can be asked (QIE Mainnet's v2: getLabeledContractsPage
// and getLabel answer), the app reads it directly and gets the real
// `approved` flag. Where it cannot (QIE Testnet's v1, whose string views
// revert for lack of MCOPY), the state is rebuilt from the registry's
// transactions, the way the contract builds it: every SUCCESSFUL submitLabel
// overwrites the label for its address, and a successful approveLabel marks
// it approved. A reverted transaction changed nothing on chain, so it changes
// nothing here either. (An earlier version kept the FIRST submitter's label
// and let "the deployer's own latest label replace a stranger's". On Mainnet
// the deployer's transaction reverts, so the UI showed a label the chain did
// not have; on Testnet the chain kept the stranger's. The UI now says what
// the chain says.)
//
// Trust: a label is `approved` only when the registry approved it.
//   v2 (Mainnet): autoLabeled=true can only come from the registry's
//     autoLabeler (the contract reverts for anyone else), and the owner can
//     approve a community label. So approved is what the contract says.
//   v1 (Testnet): ANYONE could submit autoLabeled=true, so the flag proves
//     nothing. A label counts as approved only if its submitter is one of the
//     registry's trusted wallets (its owner, DevStation's deployer) or the
//     owner approved it afterwards.
// Everything else is a COMMUNITY label: unverified, written by whoever sent
// the transaction, and never shown as a contract's identity.

import { decodeFunctionData } from "viem";
import { contractLabelRegistryAbi } from "@/lib/abis/contractLabelRegistry";

export const SUBMIT_LABEL_SELECTOR = "0x194cab0d"; // submitLabel(address,string,string,string,bool)
export const APPROVE_LABEL_SELECTOR = "0xc08b4ce4"; // approveLabel(address)

export interface RegistryLabel {
  address: string;
  name: string;
  category: string;
  description: string;
  submitter: string;
  /** Seconds. */
  timestamp: number;
  /** The submitter asked for a pre-approved label. */
  autoLabeled: boolean;
  /** The registry approved this label (see above). */
  approved: boolean;
}

export interface LabelTx {
  hash?: string;
  from: string;
  to?: string;
  input?: string;
  isError?: string;
  timeStamp?: string;
}

/**
 * Replay the registry's transactions into its current labels, newest first.
 * `trusted` are lower-case wallets whose autoLabeled submissions count as
 * approved even on a registry that does not enforce it (v1).
 */
export function replayLabelTxs(
  txs: LabelTx[],
  registry: string,
  opts: { enforcesAutoLabeler: boolean; trusted: ReadonlySet<string> },
): RegistryLabel[] {
  const reg = registry.toLowerCase();
  const oldestFirst = [...txs].sort((a, b) => Number(a.timeStamp ?? 0) - Number(b.timeStamp ?? 0));
  const byAddr = new Map<string, RegistryLabel>();
  for (const t of oldestFirst) {
    if (t.to?.toLowerCase() !== reg) continue;
    // Only transactions that succeeded changed the registry.
    if (t.isError !== "0") continue;
    const input = (t.input ?? "").toLowerCase();
    if (!input.startsWith(SUBMIT_LABEL_SELECTOR) && !input.startsWith(APPROVE_LABEL_SELECTOR)) {
      continue;
    }
    let decoded: ReturnType<typeof decodeFunctionData<typeof contractLabelRegistryAbi>>;
    try {
      decoded = decodeFunctionData({
        abi: contractLabelRegistryAbi,
        data: t.input as `0x${string}`,
      });
    } catch {
      continue;
    }
    if (decoded.functionName === "approveLabel") {
      const addr = String(decoded.args[0]).toLowerCase();
      const existing = byAddr.get(addr);
      if (existing) existing.approved = true;
      continue;
    }
    if (decoded.functionName !== "submitLabel") continue;
    const [address, name, category, description, autoLabeled] = decoded.args as readonly [
      string,
      string,
      string,
      string,
      boolean,
    ];
    const submitter = t.from.toLowerCase();
    const approved = autoLabeled && (opts.enforcesAutoLabeler || opts.trusted.has(submitter));
    byAddr.set(address.toLowerCase(), {
      address,
      name,
      category,
      description,
      submitter: t.from,
      timestamp: Number(t.timeStamp ?? 0),
      autoLabeled,
      approved,
    });
  }
  return [...byAddr.values()].sort((a, b) => b.timestamp - a.timestamp);
}

/** Why the registry would refuse this label, in words, from its revert reason. */
export function labelRevertMessage(err: unknown): string {
  const e = err as { shortMessage?: string; message?: string; details?: string } | undefined;
  const text = [e?.shortMessage, e?.details, e?.message].filter(Boolean).join(" ");
  if (/Not authorized to update this label/i.test(text)) {
    return "This contract already has a label from another wallet. On this network only that wallet or DevStation can change it, so the transaction would fail. Nothing was sent.";
  }
  if (/Not authorized to auto-label/i.test(text)) {
    return "Only DevStation's own labeler can submit a pre-approved label. Nothing was sent.";
  }
  if (/Name required/i.test(text)) return "The label needs a name. Nothing was sent.";
  if (/too long/i.test(text)) return "The label is too long for the registry. Nothing was sent.";
  if (/Invalid address/i.test(text)) return "That is not a contract address. Nothing was sent.";
  const first = (e?.shortMessage || e?.message || "").split("\n")[0].trim();
  return first
    ? `The registry would reject this label (${first.slice(0, 160)}). Nothing was sent.`
    : "The registry would reject this label. Nothing was sent.";
}
