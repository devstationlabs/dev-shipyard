import { createConfig, createStorage, fallback, http } from "wagmi";
import { SUPPORTED_CHAINS } from "./chains";
import { burnerConnector } from "./burner/connector";

// DevStation's own wallet is the only one: the instant wallet and the
// password-protected one are both the in-app burner connector. Browser
// extensions (MetaMask, QIE Wallet, ...) are not offered, and EIP-6963
// discovery is off so they never appear on their own.
//
// Connection state persists to localStorage (durable across refreshes/sessions
// until the cache is cleared); reconnectOnMount (in Web3Provider) restores it.
export const wagmiConfig = createConfig({
  chains: SUPPORTED_CHAINS,
  connectors: [burnerConnector()],
  multiInjectedProviderDiscovery: false,
  storage: createStorage({
    key: "devstation-wagmi",
    storage: typeof window !== "undefined" ? window.localStorage : undefined,
  }),
  // Every RPC a chain lists, in order: when the first is down (QIE testnet's
  // rpc1 has been, for days at a time) calls move to the next instead of failing.
  transports: Object.fromEntries(
    SUPPORTED_CHAINS.map((c) => [c.id, fallback(c.rpcUrls.default.http.map((url) => http(url)))]),
  ),
  ssr: true,
});

declare module "wagmi" {
  interface Register {
    config: typeof wagmiConfig;
  }
}
