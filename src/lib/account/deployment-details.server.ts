import { createPublicClient, decodeEventLog, fallback, http, type Abi, type Log } from "viem";
import { SUPPORTED_CHAINS } from "@/lib/chains";

export type RecordedDeployment = {
  chain_id: number | null;
  tx_hash: string | null;
  contract_address: string | null;
  metadata?: { abi?: unknown; contractName?: unknown } | null;
};
type InterpretedLog = {
  index: number; address: string; topics: Log["topics"]; data: string;
  event?: string; args?: unknown;
};

function jsonValues(value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map(jsonValues);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonValues(item)]));
  return value;
}

export function decodeDeploymentLogs(logs: readonly Log[], abi: Abi | null, contractAddress: string | null): InterpretedLog[] {
  return logs.map((log, index) => {
    const raw = { index, address: log.address, topics: log.topics, data: log.data };
    if (!abi?.length || (contractAddress && log.address.toLowerCase() !== contractAddress.toLowerCase())) return raw;
    try {
      const decoded = decodeEventLog({ abi, topics: log.topics, data: log.data, strict: false });
      return { ...raw, event: decoded.eventName, args: jsonValues(decoded.args) };
    } catch { return raw; }
  });
}

/** Reads onchain truth; stored ABI is used only to interpret matching event topics. */
export async function readDeploymentDetails(deployment: RecordedDeployment) {
  const chain = SUPPORTED_CHAINS.find((item) => item.id === deployment.chain_id);
  if (!chain || !deployment.tx_hash) throw new Error("This deployment has no supported network or transaction hash.");
  const client = createPublicClient({ chain, transport: fallback(chain.rpcUrls.default.http.map((url) => http(url, { timeout: 12_000 }))) });
  const hash = deployment.tx_hash as `0x${string}`;
  const [receipt, transaction] = await Promise.all([
    client.getTransactionReceipt({ hash }), client.getTransaction({ hash }),
  ]);
  const savedAbi = deployment.metadata?.abi;
  const abi = Array.isArray(savedAbi) && savedAbi.length <= 300 ? savedAbi as Abi : null;
  return {
    network: chain.name,
    transactionHash: hash,
    transactionUrl: `${chain.blockExplorers.default.url}/tx/${hash}`,
    status: receipt.status,
    blockNumber: receipt.blockNumber.toString(),
    from: transaction.from,
    to: transaction.to,
    contractAddress: receipt.contractAddress,
    gasUsed: receipt.gasUsed.toString(),
    gasPrice: receipt.effectiveGasPrice.toString(),
    value: transaction.value.toString(),
    contractName: typeof deployment.metadata?.contractName === "string" ? deployment.metadata.contractName : null,
    logs: decodeDeploymentLogs(receipt.logs, abi, deployment.contract_address),
    abiAvailable: !!abi?.length,
  };
}

export type DeploymentDetails = Awaited<ReturnType<typeof readDeploymentDetails>>;

export function describeDeploymentDetails(details: DeploymentDetails) {
  const lines = [
    `${details.network} deployment transaction: ${details.status}`,
    `Transaction: ${details.transactionHash}`,
    `Explorer: ${details.transactionUrl}`,
    `Block: ${details.blockNumber}`,
    `From: ${details.from}`,
    `Contract: ${details.contractAddress || "No contract address in receipt"}`,
    `Gas used: ${details.gasUsed} at ${details.gasPrice} wei per gas`,
    `Value: ${details.value} wei`,
    `Logs: ${details.logs.length}`,
  ];
  for (const log of details.logs.slice(0, 30)) {
    lines.push(`- ${log.event || "Unidentified event"} from ${log.address}`);
    if ("args" in log) lines.push(`  Arguments: ${JSON.stringify(log.args)}`);
    else lines.push(`  Topics: ${log.topics.join(", ")}; data: ${log.data}`);
  }
  if (details.logs.length > 30) lines.push(`Showing the first 30 of ${details.logs.length} logs. Open Deployments for the full receipt.`);
  if (!details.abiAvailable && details.logs.length) lines.push("No saved contract interface is available to decode these event names; raw topics and data are shown.");
  return lines.join("\n");
}
