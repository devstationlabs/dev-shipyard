// The QIE networks, as QIE's own guidance gives them (docs.qie.digital,
// "Access mainnet or testnet", confirmed by the QIE team). One place for the
// values, so the agent's instructions and anything else that names a QIE
// endpoint agree.
//
// Mainnet lists rpc5mainnet first: it answers in about 0.3 s, against about
// 1 s for rpc1 to rpc4, which stay behind it as fallbacks. Testnet has no
// rpc6testnet (it is down).

export const QIE_MAINNET_RPC_URLS = [
  "https://rpc5mainnet.qie.digital/",
  "https://rpc1mainnet.qie.digital/",
  "https://rpc2mainnet.qie.digital/",
  "https://rpc3mainnet.qie.digital/",
  "https://rpc4mainnet.qie.digital/",
] as const;

export const QIE_TESTNET_RPC_URLS = [
  "https://rpc1testnet.qie.digital/",
  "https://rpc2testnet.qie.digital/",
  "https://rpc3testnet.qie.digital/",
  "https://rpc4testnet.qie.digital/",
  "https://rpc5testnet.qie.digital/",
] as const;

export const QIE_MAINNET = {
  name: "QIE Mainnet",
  chainId: 1990,
  chainIdHex: "0x7c6",
  rpcUrls: QIE_MAINNET_RPC_URLS,
  explorer: "https://mainnet.qie.digital",
  nativeCurrency: { name: "QIE", symbol: "QIE", decimals: 18 },
} as const;

export const QIE_TESTNET = {
  name: "QIE Testnet",
  chainId: 1983,
  chainIdHex: "0x7bf",
  rpcUrls: QIE_TESTNET_RPC_URLS,
  explorer: "https://testnet.qie.digital",
  nativeCurrency: { name: "QIE", symbol: "QIE", decimals: 18 },
} as const;
