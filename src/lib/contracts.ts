// On-chain contract addresses, read from public env so they can differ per
// deployment without code changes. Empty string = "not deployed yet"; hooks
// that consume these fall back to localStorage / hide UI when an address is absent.
//
// Registries are deployed separately on each chain, so the addresses are
// per-network: VITE_*_ADDRESS_TESTNET / _MAINNET. The legacy single
// VITE_*_ADDRESS still works as the testnet fallback. Fill these after running
// scripts/deploy.ts (per network) and pasting the addresses into .env.local.
// See .env.example.

import { qieTestnet, qieMainnet } from "@/lib/chains";

const env = import.meta.env;

// Canonical DevStation registries, deployed separately on each network (the
// addresses differ). Source verification on the QIE explorer, as of 2 Dec
// 2026: on Mainnet the ProjectRegistry, ContractLabelRegistry and
// DevStationMarketplace are verified and the TemplateRegistry is not; on
// Testnet only the DevStationMarketplace is. These are the live defaults so the
// onchain features (Projects, Activity, ecosystem stats) work with zero env
// config; a VITE_*_REGISTRY_ADDRESS_* override still wins for custom deployments.
// Per-NETWORK defaults. These were previously a single pair reused for both
// QIE networks, which meant an unset (or wrongly-set) mainnet var silently
// fell back to the *testnet* registry address: reads would hit a contract
// that exists but holds the wrong network's data, with no error anywhere.
// Keeping them separate makes that impossible.
const QIE_TESTNET_PROJECT_REGISTRY = "0x75d7b39bc827367c409e1a2bf805bd5f337ca27b";
// ContractLabelRegistry v3 on both networks (same address), deployed 6 Dec
// 2026 with the earlier registry's labels copied over.
//   Mainnet: owner 0x635b…0F0C, with a two-step transfer to the QIE Safe
//            0x703A…6636 waiting for the Safe to accept; autoLabeler 0x635b…0F0C
//            until QIE names a new one (setAutoLabeler, owner only).
//   Testnet: owner and autoLabeler 0x635b…0F0C.
const QIE_TESTNET_LABEL_REGISTRY = "0x7bc15911584f9c3a741013f51b1a061eb43b42f3";
const QIE_MAINNET_PROJECT_REGISTRY = "0x673e3d4d7f6043d0384e95ce0c110f09e09ec708";
const QIE_MAINNET_LABEL_REGISTRY = "0x7bc15911584f9c3a741013f51b1a061eb43b42f3";
const QIE_MAINNET_TEMPLATE_REGISTRY = "0xdfe2f883bab871fe128eedc05c954cf069e67302";

function envAddress(value: string | undefined, fallback = ""): `0x${string}` {
  return (value || fallback) as `0x${string}`;
}

// Per-network registry addresses, keyed by chain id. Env overrides the default.
const PROJECT_REGISTRY: Record<number, `0x${string}`> = {
  [qieTestnet.id]: envAddress(
    env.VITE_PROJECT_REGISTRY_ADDRESS_TESTNET || env.VITE_PROJECT_REGISTRY_ADDRESS,
    QIE_TESTNET_PROJECT_REGISTRY,
  ),
  [qieMainnet.id]: envAddress(
    env.VITE_PROJECT_REGISTRY_ADDRESS_MAINNET,
    QIE_MAINNET_PROJECT_REGISTRY,
  ),
};

const LABEL_REGISTRY: Record<number, `0x${string}`> = {
  [qieTestnet.id]: envAddress(
    env.VITE_LABEL_REGISTRY_ADDRESS_TESTNET || env.VITE_LABEL_REGISTRY_ADDRESS,
    QIE_TESTNET_LABEL_REGISTRY,
  ),
  [qieMainnet.id]: envAddress(env.VITE_LABEL_REGISTRY_ADDRESS_MAINNET, QIE_MAINNET_LABEL_REGISTRY),
};

const TEMPLATE_REGISTRY: Record<number, `0x${string}`> = {
  [qieTestnet.id]: envAddress(env.VITE_TEMPLATE_REGISTRY_ADDRESS_TESTNET),
  [qieMainnet.id]: envAddress(
    env.VITE_TEMPLATE_REGISTRY_ADDRESS_MAINNET,
    QIE_MAINNET_TEMPLATE_REGISTRY,
  ),
};

/** TemplateRegistry address for a given chain ("" when not deployed there).
 *
 *  Mainnet has a fallback now, like the two registries above: the contract IS
 *  deployed at 0xdfe2...7302 (verified against mainnet: 6460 bytes of code,
 *  totalTemplates() answers). The comment here previously said it was not
 *  deployed anywhere, which stopped being true without anything noticing --
 *  and because the address was only ever read from an environment variable
 *  nobody had set, the marketplace was pointed at nothing while a working
 *  contract sat on chain. Testnet stays unset: it genuinely is not there. */
export function templateRegistryAddress(chainId: number): `0x${string}` {
  return TEMPLATE_REGISTRY[chainId] ?? ("" as `0x${string}`);
}

// DevStationMarketplace: listings for templates, apps, skills and UI kits,
// priced in QIE or QUSDC (QUSDC on mainnet only). The owner can change where
// protocol fees go with setTreasury.
// Mainnet: deployed 6 Dec 2026 at block 12409566. Treasury the QIE Safe
// 0x703A…6636. Owner 0x635b…0F0C, with a two-step transfer to the QIE Safe
// waiting for the Safe to accept. QUSDC 0x3F43…5DA5. Listings keep the ids they
// had before the redeploy, so listing URLs and stored files carry over.
const QIE_MAINNET_MARKETPLACE = "0x466b9b6b3f5da53f9564c96b292bbd4833dedc47";
// Testnet: deployed 6 Dec 2026 at block 10183754, same address and code as
// mainnet (same deployer and nonce, separate deployment). Owner and treasury
// 0x635b…0F0C. Deployed without QUSDC, which testnet does not have, so
// listings here are priced in QIE only.
const QIE_TESTNET_MARKETPLACE = "0x466b9b6b3f5da53f9564c96b292bbd4833dedc47";

const MARKETPLACE: Record<number, `0x${string}`> = {
  [qieTestnet.id]: envAddress(env.VITE_MARKETPLACE_ADDRESS_TESTNET, QIE_TESTNET_MARKETPLACE),
  [qieMainnet.id]: envAddress(env.VITE_MARKETPLACE_ADDRESS_MAINNET, QIE_MAINNET_MARKETPLACE),
};

/** DevStationMarketplace address for a given chain ("" when not deployed there). */
export function marketplaceAddress(chainId: number): `0x${string}` {
  return MARKETPLACE[chainId] ?? ("" as `0x${string}`);
}

/** The block each default marketplace was deployed at, so its event history is
 *  read from there instead of from genesis. Null for an address supplied by
 *  env, whose history this file cannot know. */
const MARKETPLACE_DEPLOY_BLOCK: Record<number, bigint> = {
  [qieMainnet.id]: 12_409_566n,
  [qieTestnet.id]: 10_183_754n,
};

/** Whether this chain's marketplace is the default deployment (not one set
 *  by env), whose deployed functions src/lib/onchain/capabilities.ts knows. */
export function isDefaultMarketplace(chainId: number): boolean {
  const address = marketplaceAddress(chainId).toLowerCase();
  return (
    (chainId === qieMainnet.id && address === QIE_MAINNET_MARKETPLACE) ||
    (chainId === qieTestnet.id && address === QIE_TESTNET_MARKETPLACE)
  );
}

export function marketplaceDeployBlock(chainId: number): bigint | null {
  return isDefaultMarketplace(chainId) ? (MARKETPLACE_DEPLOY_BLOCK[chainId] ?? null) : null;
}

/** ProjectRegistry address for a given chain ("" when not deployed there). */
export function projectRegistryAddress(chainId: number): `0x${string}` {
  return PROJECT_REGISTRY[chainId] ?? ("" as `0x${string}`);
}

/** ContractLabelRegistry address for a given chain ("" when not deployed there). */
export function labelRegistryAddress(chainId: number): `0x${string}` {
  return LABEL_REGISTRY[chainId] ?? ("" as `0x${string}`);
}

// QIE ecosystem contracts (QIE's own: we do NOT deploy these).
//
// QUSDC is QIE's USDC-backed stablecoin. docs.stable.qie.digital is entirely
// conceptual and publishes no address, so this was verified directly against
// mainnet: 0x3F43…5DA5 has 6096 bytes of code, symbol/name "QUSDC", and
// decimals() == 6 (NOT 18: anything formatting it must read decimals()).
//
// Deliberately per-network, because QUSDC is NOT deployed at a matching
// address on testnet. A single global address would make QIE Testnet read a
// contract that isn't there and silently render a 0 balance. QIE testnet has
// 10+ competing unofficial "QUSDC" contracts with no canonical one (and one
// of them uses 18 decimals), so testnet stays unset until QIE publishes an
// official address: the balance UI hides itself when unconfigured.
const QIE_MAINNET_QUSDC = "0x3F43DA82eC9A4f5285F10FaF1F26EcA7319E5DA5";

const QUSDC: Record<number, `0x${string}`> = {
  [qieTestnet.id]: envAddress(env.VITE_QUSDC_ADDRESS_TESTNET),
  [qieMainnet.id]: envAddress(
    env.VITE_QUSDC_ADDRESS_MAINNET || env.VITE_QUSDC_ADDRESS,
    QIE_MAINNET_QUSDC,
  ),
};

/** QUSDC address for a given chain ("" where QIE's stablecoin isn't deployed). */
export function qusdcAddress(chainId: number): `0x${string}` {
  return QUSDC[chainId] ?? ("" as `0x${string}`);
}

// QIE ID: the ".qie" name registry. Despite the "ID" branding this is a
// plain ERC-721 of domain names, NOT an identity resolver: verified on
// mainnet, supportsInterface(0x80ac58cd) returns true, 12,175 minted, and
// balanceOf(holder) works. ownerOf works for a token that exists, but token
// ids are large hashes, not 1, 2, 3…, so ownerOf(1) and any guessed id revert
// as "nonexistent token". tokenURI is empty, and the ENS-style addr()/name()
// resolver calls revert. So for "does this address hold a .qie name" the
// sound check is balanceOf; for which names, see src/lib/qie/identity.ts.
// Mainnet-only, like QUSDC: there is no published testnet deployment.
const QIE_MAINNET_QIE_ID = "0x9aab56e7727af53A3131985BFB16d845319b7bdc";

const QIE_ID: Record<number, `0x${string}`> = {
  [qieTestnet.id]: envAddress(env.VITE_QIE_ID_ADDRESS_TESTNET),
  [qieMainnet.id]: envAddress(env.VITE_QIE_ID_ADDRESS_MAINNET, QIE_MAINNET_QIE_ID),
};

/** QIE ID (.qie names) ERC-721 for a chain ("" where it isn't deployed). */
export function qieIdAddress(chainId: number): `0x${string}` {
  return QIE_ID[chainId] ?? ("" as `0x${string}`);
}

// QIE ID resolution and QIEDEX: QIE's own contracts, on QIE Mainnet only (QIE
// confirmed neither is deployed on testnet). Addresses from QIE's docs
// (docs.qie.digital, QIE ID > On-chain resolution; qiedex.qie.digital, QIEDEX
// Contracts) and confirmed by the QIE team on 1 Dec 2026. The router's
// factory() and WETH() return the factory and WQIE below, checked on chain.
const QIE_MAINNET_ONLY = {
  /** Record store proxy for free IDs made in QIE Wallet. */
  qieWalletStore: "0x8777d01d509D0eA71FB38F88F79867da558d5018",
  /** Record store proxy for IDs bought on id.qie.digital. */
  qiePaidStore: "0xCFBcBCA93c607590b211c81C7DBcdbd7eD6CC6ED",
  /** resolve(address): the default name an owner chose. */
  qieDefaultName: "0x76ec8ed377cC0d36D1B48027ac7892Ec6799171E",
  /** userDomain(address): the free name a wallet holds. */
  qieWalletRegistry: "0x1D69d75AD7b77b91C3760F84faC52E651710f62e",
  /** QIEDEX router (Uniswap V2 interface). */
  qiedexRouter: "0x08cd2e72e156D8563B4351eb4065C262A9f553Ef",
  qiedexFactory: "0x8E23128a5511223bE6c0d64106e2D4508C08398C",
  wqie: "0x0087904D95BEe9E5F24dc8852804b547981A9139",
} as const;

export type QieMainnetContract = keyof typeof QIE_MAINNET_ONLY;

/** One of QIE's mainnet-only contracts for a chain ("" anywhere else). */
export function qieMainnetContract(name: QieMainnetContract, chainId: number): `0x${string}` {
  return (chainId === qieMainnet.id ? QIE_MAINNET_ONLY[name] : "") as `0x${string}`;
}

export function isContractConfigured(address: `0x${string}`): boolean {
  return /^0x[a-fA-F0-9]{40}$/.test(address);
}

// Explicit gas limit for registry/label writes. QIE's eth_estimateGas is
// unreliable for storage-writing calls (it returns ~24k for a call that
// actually needs ~275k), which silently runs writes out of gas. These writes
// touch a handful of storage slots; 600k is a safe ceiling. Only gas used is
// paid: at Mainnet's 1.125 gwei, 600k gas is at most 0.000675 QIE (Testnet's
// gas price is a few wei).
export const ONCHAIN_WRITE_GAS = 600_000n;

/** The most gas a padded limit may ask for: QIE's block gas limit. */
export const MAX_TX_GAS = 30_000_000n;

/**
 * The gas limit for a transaction, from eth_estimateGas: four times the
 * estimate, and at least 300k above it, capped at the block limit. QIE's
 * estimator comes back far too low for anything that writes storage (about
 * 24k for a write that needs about 275k), so the raw estimate runs writes out
 * of gas. One policy for every path that sends: deploys (LaunchKit, editor,
 * AI agent), plugin writes and Remix. Only the gas actually used is paid.
 */
export function padGasEstimate(estimate: bigint): bigint {
  const padded = estimate * 4n > estimate + 300_000n ? estimate * 4n : estimate + 300_000n;
  return padded < MAX_TX_GAS ? padded : MAX_TX_GAS;
}
