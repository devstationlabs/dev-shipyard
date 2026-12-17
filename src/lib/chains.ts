import { defineChain, fallback, http, type Chain } from "viem";

// Public env (VITE_*) is readable on both client and server. Falls back to
// QIE's published endpoints so the app works with zero configuration.
//
// RPC order is QIE's own guidance (docs.qie.digital, "Access mainnet or
// testnet", confirmed by the QIE team and probed live): rpc5mainnet answers in
// about 0.3s against about 1s for rpc1-4, so it goes first; testnet uses
// rpc1-5 in order. rpc6testnet is down and is never used. A VITE_ override
// goes first and the official list stays behind it as fallbacks.
const MAINNET_RPCS = [5, 1, 2, 3, 4].map((n) => `https://rpc${n}mainnet.qie.digital/`);
const TESTNET_RPCS = [
  ...[1, 2, 3, 4, 5].map((n) => `https://rpc${n}testnet.qie.digital/`),
  // The testnet explorer's own JSON-RPC endpoint: last resort if every node
  // above is down while the chain and explorer keep running.
  "https://testnet.qie.digital/api/eth-rpc",
];

function withOverride(override: string | undefined, list: string[]): string[] {
  const first = override?.trim();
  if (!first) return list;
  const norm = (u: string) => u.replace(/\/+$/, "").toLowerCase();
  return [first, ...list.filter((u) => norm(u) !== norm(first))];
}

export const TESTNET_RPC_URLS = withOverride(import.meta.env.VITE_QIE_TESTNET_RPC, TESTNET_RPCS);
export const MAINNET_RPC_URLS = withOverride(import.meta.env.VITE_QIE_MAINNET_RPC, MAINNET_RPCS);
const TESTNET_RPC = TESTNET_RPC_URLS[0];
const MAINNET_RPC = MAINNET_RPC_URLS[0];
const TESTNET_EXPLORER = import.meta.env.VITE_QIE_TESTNET_EXPLORER || "https://testnet.qie.digital";
const MAINNET_EXPLORER = import.meta.env.VITE_QIE_MAINNET_EXPLORER || "https://mainnet.qie.digital";
const MAINNET_CHAIN_ID = Number(import.meta.env.VITE_QIE_MAINNET_CHAIN_ID || 1990);

/** QIE's faucet: 2 test QIE per wallet per day. */
export const QIE_FAUCET_URL = "https://www.qie.digital/faucet";

export const qieTestnet = defineChain({
  id: 1983,
  name: "QIE Testnet",
  nativeCurrency: { name: "QIE", symbol: "QIE", decimals: 18 },
  rpcUrls: { default: { http: TESTNET_RPC_URLS } },
  blockExplorers: { default: { name: "QIE Explorer", url: TESTNET_EXPLORER } },
  testnet: true,
});

export const qieMainnet = defineChain({
  id: MAINNET_CHAIN_ID,
  name: "QIE Mainnet",
  nativeCurrency: { name: "QIE", symbol: "QIE", decimals: 18 },
  rpcUrls: { default: { http: MAINNET_RPC_URLS } },
  blockExplorers: { default: { name: "QIE Explorer", url: MAINNET_EXPLORER } },
  testnet: false,
});

// DevStation is a QIE console: QIE Mainnet and QIE Testnet are the only
// networks. Both run Blockscout, so the explorer, registries and verification
// work the same way on each.
/** A transport that tries each of the chain's RPCs in order, so one node
 *  going down does not take reads, deploys or the wallet down with it. */
//
// No retries on a node that times out: with viem's defaults (three retries per
// node) one dead node held a request for 40 s and five for minutes, so pages
// and server functions hung through a QIE RPC outage instead of saying so.
// Another node is the retry.
export function rpcTransport(chain: Chain) {
  return fallback(
    chain.rpcUrls.default.http.map((url) => http(url, { timeout: 10_000, retryCount: 0 })),
    { retryCount: 0 },
  );
}

export const SUPPORTED_CHAINS = [qieTestnet, qieMainnet] as const;

export const DEFAULT_CHAIN = qieMainnet;

/** Where building starts for someone who has not picked a network yet: the
 *  editor, deploys and the built-in wallet. Testnet first, so a first deploy
 *  never spends real QIE; choosing Mainnet is one click and is remembered.
 *  DEFAULT_CHAIN stays Mainnet for what describes the live network (the
 *  landing page's status, the explorer's default view). */
export const DEFAULT_WORK_CHAIN = qieTestnet;

export const CHAIN_CONFIG = {
  [qieTestnet.id]: {
    rpcUrl: TESTNET_RPC,
    explorerUrl: TESTNET_EXPLORER,
    explorerApiUrl: `${TESTNET_EXPLORER}/api`,
    faucetUrl: QIE_FAUCET_URL,
    name: "QIE Testnet",
    family: "qie",
  },
  [qieMainnet.id]: {
    rpcUrl: MAINNET_RPC,
    explorerUrl: MAINNET_EXPLORER,
    explorerApiUrl: `${MAINNET_EXPLORER}/api`,
    faucetUrl: null,
    name: "QIE Mainnet",
    family: "qie",
  },
} as const;

export function chainConfig(chainId: number) {
  return CHAIN_CONFIG[chainId as keyof typeof CHAIN_CONFIG] ?? CHAIN_CONFIG[qieMainnet.id];
}

/** Which chain family a chain id belongs to. Groups a family's testnet and
 *  mainnet together: the primitive behind QIE-native naming (see
 *  src/lib/terminology.ts) and per-family stats. */
export type ChainFamily = (typeof CHAIN_CONFIG)[keyof typeof CHAIN_CONFIG]["family"];

export function chainFamily(chainId: number): ChainFamily | null {
  // Deliberately NOT chainConfig(), which falls back to QIE Mainnet so RPC and
  // explorer lookups always resolve to something usable. That fallback is
  // wrong here: an unmapped chain must report "no family" rather than
  // masquerading as QIE and inheriting QIE-only naming and features.
  const cfg = CHAIN_CONFIG[chainId as keyof typeof CHAIN_CONFIG];
  return cfg ? cfg.family : null;
}

/** True for QIE Testnet and QIE Mainnet. QIE is DevStation's core ecosystem,
 *  so QIE-only features and QIE-native wording gate on this. */
export function isQieChain(chainId: number): boolean {
  return chainFamily(chainId) === "qie";
}

// Fallback gas price (Gwei) shown before the live RPC value arrives.
export const DEFAULT_GAS_GWEI = 1.2;

// Native currency ticker for a chain ("QIE"), read off the viem
// Chain object so unit labels in the UI aren't hardcoded to one chain family.
export function nativeSymbol(chainId: number): string {
  return SUPPORTED_CHAINS.find((c) => c.id === chainId)?.nativeCurrency.symbol ?? "QIE";
}

// Per-family "get gas" swap, keyed by mainnet chain id. QIE's swap opens in
// DevStation's own QIEDEX app (QIE Apps), not on QIE DEX's site.
const DEX_BY_MAINNET: Record<number, { name: string; plugin: string }> = {
  [qieMainnet.id]: { name: "QIE DEX", plugin: "qiedex" },
};

/** Where to get gas. `plugin` is set when it is a DevStation QIE App to open
 *  in the console (/launchkit/plugins?p=<plugin>); otherwise `url` is an
 *  outside page. */
export interface GasLink {
  url: string;
  label: string;
  plugin?: string;
}

// "Get <symbol> for gas" target, network-aware: testnet → faucet, mainnet → DEX.
export function gasLink(chainId: number): GasLink {
  const cfg = chainConfig(chainId);
  const symbol = nativeSymbol(chainId);
  if (cfg.faucetUrl) return { url: cfg.faucetUrl, label: `Get test ${symbol} from Faucet` };
  // Only mainnet configs reach here (faucetUrl is always set for testnets above).
  const dex = DEX_BY_MAINNET[chainId];
  if (dex) {
    return {
      url: `/launchkit/plugins?p=${dex.plugin}`,
      label: `Swap for ${symbol} on ${dex.name}`,
      plugin: dex.plugin,
    };
  }
  // No known DEX for this chain family: point at its own explorer rather
  // than guessing a DEX link that might not actually list this token.
  return { url: cfg.explorerUrl, label: `Get ${symbol}` };
}
