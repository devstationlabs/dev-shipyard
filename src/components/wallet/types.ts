/** Something the wallet holds that can be sent: QIE itself or an ERC-20. */
export interface WalletAsset {
  key: string;
  kind: "native" | "erc20";
  /** The token contract; absent for QIE itself. */
  address?: `0x${string}`;
  symbol: string;
  name: string;
  decimals: number;
  balance: bigint;
  icon?: string | null;
  usd: number | null;
  /** Dollars per whole token, or null with no price. */
  price: number | null;
  /** Added by the person, not listed by DevStation. */
  custom?: boolean;
}
