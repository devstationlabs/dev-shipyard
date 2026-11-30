import { createPublicClient, createWalletClient, fallback, http, parseEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { qieTestnet } from "@/lib/chains";

// DevStation's testnet faucet wallet: funds new wallets with a little test QIE
// so someone can deploy the moment they arrive, with no faucet page and no
// extension (see api.testnet-drip.ts).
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

const PK_RE = /^0x[0-9a-fA-F]{64}$/;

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
  const pk = process.env.TESTNET_FAUCET_PRIVATE_KEY;
  return {
    privateKey: pk && PK_RE.test(pk) ? (pk as `0x${string}`) : null,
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
  const transport = fallback(qieTestnet.rpcUrls.default.http.map((url) => http(url)));
  cached = {
    address: account.address,
    publicClient: createPublicClient({ chain: qieTestnet, transport }),
    walletClient: createWalletClient({ account, chain: qieTestnet, transport }),
  };
  return cached;
}
