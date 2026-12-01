import { createPublicClient, createWalletClient, parseEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { qieTestnet, rpcTransport } from "@/lib/chains";
import { parsePrivateKey } from "./faucet-key";

// DevStation's testnet faucet wallet: sends a little test QIE to a wallet that
// asks for it ("Get 1 test QIE"), so someone can deploy with no faucet page and
// no extension (see api.testnet-drip.ts).
//
// QIE's own faucet (qie.digital/faucet) has no public API, so DevStation runs
// its own drip from a wallet VortX funds with test QIE.
//
// TESTNET_FAUCET_PRIVATE_KEY has no VITE_ prefix so it never reaches the
// browser. Test QIE has no market value, but the wallet should still hold
// nothing else.
//
//   TESTNET_FAUCET_PRIVATE_KEY      0x… key of the funded testnet wallet
//   TESTNET_DRIP_QIE                per wallet, default 1
//   TESTNET_DRIP_DAILY_BUDGET_QIE   rolling 24h ceiling, default 200

export interface FaucetConfig {
  privateKey: `0x${string}` | null;
  dripWei: bigint;
  dailyBudgetWei: bigint;
}

function qie(env: string | undefined, fallbackValue: string): bigint {
  try {
    const v = parseEther(String(env ?? fallbackValue));
    return v > 0n ? v : parseEther(fallbackValue);
  } catch {
    return parseEther(fallbackValue);
  }
}

export function faucetConfig(): FaucetConfig {
  return {
    privateKey: parsePrivateKey(process.env.TESTNET_FAUCET_PRIVATE_KEY),
    dripWei: qie(process.env.TESTNET_DRIP_QIE, "1"),
    dailyBudgetWei: qie(process.env.TESTNET_DRIP_DAILY_BUDGET_QIE, "200"),
  };
}

let cached: {
  address: `0x${string}`;
  publicClient: ReturnType<typeof createPublicClient>;
  walletClient: ReturnType<typeof createWalletClient>;
} | null = null;

/** Clients for the faucet wallet, or null when no key is configured. */
export function faucetClients() {
  const cfg = faucetConfig();
  if (!cfg.privateKey) return null;
  if (cached) return cached;
  const account = privateKeyToAccount(cfg.privateKey);
  // Every testnet RPC in turn: rpc1 has been down for days at a time.
  const transport = rpcTransport(qieTestnet);
  cached = {
    address: account.address,
    publicClient: createPublicClient({ chain: qieTestnet, transport }),
    walletClient: createWalletClient({ account, chain: qieTestnet, transport }),
  };
  return cached;
}

/** A QIE Testnet reader, with or without a faucet key: the drip checks the
 *  recipient's balance and waits for receipts even when QIE's faucet sends. */
export function testnetReader() {
  return (
    faucetClients()?.publicClient ??
    createPublicClient({ chain: qieTestnet, transport: rpcTransport(qieTestnet) })
  );
}
