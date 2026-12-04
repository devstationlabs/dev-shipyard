import { qieMainnet, qieTestnet } from "@/lib/chains";
import { qusdcAddress } from "@/lib/contracts";

/** A token the wallet always lists on a network, held or not. */
export interface KnownToken {
  address: `0x${string}`;
  symbol: string;
  name: string;
  decimals: number;
  logo: string;
  /** Worth one QIE (wrapped QIE), so priced at QIE's price. */
  pegQie?: boolean;
  /** Worth one US dollar, used when the explorer has no price. */
  pegUsd?: boolean;
}

/** Native QIE's logo. */
export const QIE_LOGO = "/chains/qie.png";

// QIE Mainnet tokens on QIE's published token list. Addresses, symbols and
// decimals checked against the explorer (mainnet.qie.digital).
const MAINNET: KnownToken[] = [
  {
    address: "0x0087904D95BEe9E5F24dc8852804b547981A9139",
    symbol: "WQIE",
    name: "Wrapped QIE",
    decimals: 18,
    logo: "/tokens/wqie.png",
    pegQie: true,
  },
  {
    address: "0x3F43DA82eC9A4f5285F10FaF1F26EcA7319E5DA5",
    symbol: "QUSDC",
    name: "QUSDC",
    decimals: 6,
    logo: "/tokens/qusdc.png",
    pegUsd: true,
  },
  {
    address: "0x9e02ba5de6d26d5ca5688ed3999c6bcf4f3e966e",
    symbol: "WBNB",
    name: "Wrapped BNB",
    decimals: 18,
    logo: "/tokens/wbnb.png",
  },
  {
    address: "0xac8d365ecc9074a679f75b3e6b2bbf303e466728",
    symbol: "WETH",
    name: "Wrapped ETH",
    decimals: 18,
    logo: "/tokens/weth.png",
  },
  {
    address: "0x0e93facc0a2cfd418403f3ad3eefb5c8b2dfaec7",
    symbol: "wUSDC.eth",
    name: "Wrapped USDC",
    decimals: 6,
    logo: "/tokens/wusdc.png",
    pegUsd: true,
  },
  {
    address: "0xcb7bbc584475dce754a918ccd92ff6e0211f3cee",
    symbol: "wUSDT.eth",
    name: "Wrapped USDT",
    decimals: 6,
    logo: "/tokens/wusdt.png",
    pegUsd: true,
  },
  {
    address: "0xa795c4d885522d5e37956265837636b023445871",
    symbol: "QIEdex",
    name: "QIEdex",
    decimals: 18,
    logo: "/tokens/qiedex.png",
  },
  {
    address: "0xf0f1de70bed05adc4aa2eaed6a25c34aaeca58d5",
    symbol: "BROQ",
    name: "Broke Billionaire",
    decimals: 18,
    logo: "/tokens/broq.png",
  },
];

/** Tokens to list on a network. Testnet has no official tokens except a
 *  configured QUSDC. */
export function knownTokens(chainId: number): KnownToken[] {
  if (chainId === qieMainnet.id) return MAINNET;
  if (chainId === qieTestnet.id) {
    const qusdc = qusdcAddress(chainId);
    return qusdc ? [{ ...MAINNET[1], address: qusdc }] : [];
  }
  return [];
}

/** Local logo for a known token address on any network, else null. */
export function knownLogo(chainId: number, address: string): string | null {
  const a = address.toLowerCase();
  return knownTokens(chainId).find((t) => t.address.toLowerCase() === a)?.logo ?? null;
}
