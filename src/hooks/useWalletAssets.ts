import { useMemo } from "react";
import { erc20Abi } from "viem";
import { useBalance, useReadContracts } from "wagmi";
import type { WalletAsset } from "@/components/wallet/types";
import { useWalletExplorer } from "@/hooks/useWalletExplorer";
import { chainById } from "@/lib/active-chain";
import { nativeSymbol } from "@/lib/chains";
import type { ExStats, ExToken } from "@/lib/explorer/types";
import { truncateAddress } from "@/lib/wallet";
import { usdValue } from "@/lib/wallet/amounts";
import { useCustomTokens } from "@/lib/wallet/custom-tokens";
import { QIE_LOGO, knownTokens } from "@/lib/wallet/known-tokens";

interface TokenBalance {
  token: ExToken | null;
  value: string;
}

function rateOf(rate: string | null | undefined): number | null {
  const r = rate ? Number(rate) : NaN;
  return Number.isFinite(r) && r > 0 ? r : null;
}

/** QIE itself, the network's listed tokens (held or not), the tokens this
 *  person added, then any other ERC-20 the explorer says the wallet holds. */
export function useWalletAssets(address: `0x${string}` | undefined, chainId: number) {
  const native = useBalance({
    address,
    chainId,
    query: { enabled: !!address, refetchInterval: 30_000 },
  });
  const tokens = useWalletExplorer<TokenBalance[]>(
    chainId,
    address ? `/addresses/${address}/token-balances` : null,
    { refetchInterval: 60_000 },
  );
  // Test QIE has no price: Testnet amounts are worth $0.
  const testnet = chainById(chainId)?.testnet === true;
  const stats = useWalletExplorer<ExStats>(chainId, testnet ? null : "/stats");
  const custom = useCustomTokens(chainId);
  // Added tokens are read from the chain: the explorer may not index them.
  const customBalances = useReadContracts({
    contracts: custom.map((t) => ({
      address: t.address,
      abi: erc20Abi,
      functionName: "balanceOf" as const,
      args: [address!] as const,
      chainId,
    })),
    query: { enabled: !!address && custom.length > 0, refetchInterval: 30_000 },
  });

  const assets = useMemo<WalletAsset[]>(() => {
    const qiePrice = testnet ? null : (stats.data?.coin_price ?? null);
    const priced = (value: bigint, decimals: number, rate: number | null) =>
      testnet ? 0 : rate === null ? null : usdValue(value, decimals, String(rate));
    const balance = native.data?.value ?? 0n;
    const nativeRate = testnet ? null : rateOf(qiePrice);
    const list: WalletAsset[] = [
      {
        key: "native",
        kind: "native",
        symbol: nativeSymbol(chainId),
        name: "QIE",
        decimals: 18,
        balance,
        icon: QIE_LOGO,
        usd: priced(balance, 18, nativeRate),
        price: nativeRate,
      },
    ];
    const held = new Map<string, { tok: ExToken; value: bigint; decimals: number }>();
    for (const t of tokens.data ?? []) {
      const tok = t.token;
      if (!tok || tok.type !== "ERC-20" || !/^0x[0-9a-fA-F]{40}$/.test(tok.address)) continue;
      const decimals = Number(tok.decimals ?? 18);
      let value: bigint;
      try {
        value = BigInt(t.value);
      } catch {
        continue;
      }
      if (value === 0n || !Number.isInteger(decimals) || decimals < 0 || decimals > 36) continue;
      held.set(tok.address.toLowerCase(), { tok, value, decimals });
    }
    const listed = new Set<string>();
    for (const k of knownTokens(chainId)) {
      const key = k.address.toLowerCase();
      listed.add(key);
      const h = held.get(key);
      held.delete(key);
      const value = h?.value ?? 0n;
      const rate = testnet
        ? null
        : (rateOf(h?.tok.exchange_rate) ?? (k.pegQie ? rateOf(qiePrice) : k.pegUsd ? 1 : null));
      list.push({
        key,
        kind: "erc20",
        address: k.address,
        symbol: k.symbol,
        name: k.name,
        decimals: k.decimals,
        balance: value,
        icon: k.logo,
        usd: value === 0n ? 0 : priced(value, k.decimals, rate),
        price: rate,
      });
    }
    custom.forEach((c, i) => {
      const key = c.address.toLowerCase();
      if (listed.has(key)) return;
      listed.add(key);
      const h = held.get(key);
      held.delete(key);
      const read = customBalances.data?.[i];
      const value =
        read?.status === "success" && typeof read.result === "bigint"
          ? read.result
          : (h?.value ?? 0n);
      const rate = testnet ? null : rateOf(h?.tok.exchange_rate);
      list.push({
        key,
        kind: "erc20",
        address: c.address,
        symbol: c.symbol,
        name: c.name,
        decimals: c.decimals,
        balance: value,
        icon: h?.tok.icon_url ?? null,
        usd: value === 0n ? 0 : priced(value, c.decimals, rate),
        price: rate,
        custom: true,
      });
    });
    for (const [key, { tok, value, decimals }] of held) {
      const rate = testnet ? null : rateOf(tok.exchange_rate);
      list.push({
        key,
        kind: "erc20",
        address: tok.address as `0x${string}`,
        symbol: (tok.symbol ?? "TOKEN").slice(0, 12),
        name: (tok.name ?? truncateAddress(tok.address)).slice(0, 48),
        decimals,
        balance: value,
        icon: tok.icon_url,
        usd: priced(value, decimals, rate),
        price: rate,
      });
    }
    return list;
  }, [
    native.data?.value,
    tokens.data,
    stats.data?.coin_price,
    chainId,
    testnet,
    custom,
    customBalances.data,
  ]);
  // Held tokens with no market price are left out of the dollar total.
  const total = assets.reduce((sum, a) => sum + (a.usd ?? 0), 0);
  const unpriced = assets.filter((a) => a.usd === null && a.balance > 0n).length;
  const pricesLoading = !testnet && stats.isLoading;
  return {
    assets,
    total,
    unpriced,
    testnet,
    totalLoading: !native.data || tokens.isLoading || pricesLoading,
    loading: tokens.isLoading || !native.data,
    failed: tokens.isError,
  };
}
