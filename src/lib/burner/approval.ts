import { create } from "zustand";
import { approvalDetails, networkOf, type ApprovalDetails } from "./approval-details";

// The built-in wallet's approval queue.
//
// The wallet asks; the TxApprovalDialog (mounted once by Web3Provider)
// answers. One request is on screen at a time: a page that fires five
// signatures at once gets five separate decisions, in order, never one click
// that approves several.

export interface PendingApproval {
  id: number;
  /** The wallet asking. */
  from: string;
  details: ApprovalDetails;
  /** The raw transaction, for estimating gas exactly as it will be sent. */
  tx?: Record<string, unknown>;
  /** Set when this is DevStation's review before an external wallet (MetaMask,
   *  QIE Wallet) shows its own confirmation: the wallet's name. */
  external?: string;
  /** Who asked, when it was not DevStation itself: "Remix IDE", "App preview". */
  origin?: string;
}

interface ApprovalState {
  current: PendingApproval | null;
  /** Answer the request on screen. */
  answer: (approved: boolean) => void;
}

type Waiting = PendingApproval & { resolve: (approved: boolean) => void };

let nextId = 1;
const queue: Waiting[] = [];
/** Whether a dialog is mounted to show requests. Without one, nothing can be
 *  shown, so requests are refused rather than waiting forever. */
let dialogMounted = 0;

export const useApprovalQueue = create<ApprovalState>((set) => ({
  current: null,
  answer: (approved) => {
    const head = queue.shift();
    head?.resolve(approved);
    const next = queue[0] ?? null;
    set({ current: next ? strip(next) : null });
  },
}));

function strip({ resolve: _resolve, ...rest }: Waiting): PendingApproval {
  return rest;
}

export function registerApprovalDialog(): () => void {
  dialogMounted++;
  return () => {
    dialogMounted--;
    if (dialogMounted === 0) {
      // The dialog went away with requests still open: refuse them.
      while (queue.length) queue.shift()?.resolve(false);
      useApprovalQueue.setState({ current: null });
    }
  };
}

/** Whether a review screen is mounted to show requests on. */
export function approvalScreenAvailable(): boolean {
  return dialogMounted > 0;
}

/** Ask the person to approve a signing request. Resolves true or false. */
export function askApproval(
  method: string,
  params: unknown,
  chainId: number,
  from: string,
  external?: string,
  origin?: string,
): Promise<boolean> {
  const details = approvalDetails(method, params, chainId);
  if (!details) return Promise.resolve(true);
  if (dialogMounted === 0) return Promise.resolve(false);
  const tx =
    method === "eth_sendTransaction" && Array.isArray(params)
      ? (params[0] as Record<string, unknown>)
      : undefined;
  return new Promise((resolve) => {
    const entry: Waiting = { id: nextId++, from, details, tx, external, origin, resolve };
    queue.push(entry);
    if (queue.length === 1) useApprovalQueue.setState({ current: strip(entry) });
  });
}

/**
 * Ask before moving the wallet to another network for someone else (a
 * plugin about to send a transaction there). The review screen says "This
 * will switch your wallet to QIE Mainnet" and nothing switches unless the
 * person agrees. Resolves false when no review screen is mounted: a switch
 * nobody was shown does not happen.
 */
export function askNetworkSwitch(
  fromChainId: number,
  toChainId: number,
  from: string,
  origin?: string,
): Promise<boolean> {
  if (dialogMounted === 0) return Promise.resolve(false);
  const details: ApprovalDetails = {
    kind: "switch-network",
    network: networkOf(toChainId),
    switchFrom: networkOf(fromChainId),
    dataBytes: 0,
  };
  return new Promise((resolve) => {
    const entry: Waiting = { id: nextId++, from, details, origin, resolve };
    queue.push(entry);
    if (queue.length === 1) useApprovalQueue.setState({ current: strip(entry) });
  });
}
