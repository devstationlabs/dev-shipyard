// Whether a mined deploy actually created a contract.
//
// A constructor that reverts still produces a receipt: status "reverted", and
// on some nodes a contractAddress with no code behind it. Every deploy path
// (LaunchKit, the editor's DeployPanel, the AI agent, Remix) checks both, so a
// failed deploy is never reported, saved to Projects or labelled as deployed.

export interface DeployReceiptLike {
  status: "success" | "reverted" | string;
  contractAddress?: string | null;
  blockNumber?: bigint | number | null;
}

/** Why this receipt is not a deployed contract, or null when it is one. */
export function deployReceiptProblem(receipt: DeployReceiptLike): string | null {
  const block = receipt.blockNumber != null ? ` (block ${receipt.blockNumber})` : "";
  if (receipt.status !== "success") {
    return `Deploy reverted on chain${block}: the constructor failed, so no contract was created.`;
  }
  if (!receipt.contractAddress) {
    return `The deploy was mined${block} but the receipt has no contract address.`;
  }
  return null;
}
