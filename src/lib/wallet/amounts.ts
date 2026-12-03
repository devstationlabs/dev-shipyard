// Amounts for the Wallet page: what a person types, checked and turned into
// base units, and base units shown back in a readable form.

import { formatUnits, parseUnits } from "viem";

/** "1.5" -> 1500000000000000000n for 18 decimals; an error message when the
 *  text is not an amount this token can hold. */
export function parseAmount(
  text: string,
  decimals: number,
): { ok: true; value: bigint } | { ok: false; message: string } {
  const t = text.trim().replace(/,/g, "");
  if (!t) return { ok: false, message: "Enter an amount." };
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return { ok: false, message: "Enter a number, like 1.5." };
  const fraction = t.split(".")[1] ?? "";
  if (fraction.length > decimals) {
    return { ok: false, message: `At most ${decimals} decimal places for this token.` };
  }
  const value = parseUnits(t, decimals);
  if (value <= 0n) return { ok: false, message: "Enter an amount above zero." };
  return { ok: true, value };
}

/** Base units shown with at most `max` decimals, trailing zeros dropped,
 *  thousands grouped; a non-zero amount too small to show reads "<0.0001". */
export function formatAmount(value: bigint, decimals: number, max = 4): string {
  if (value === 0n) return "0";
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const [whole, fraction = ""] = formatUnits(abs, decimals).split(".");
  const cut = fraction.slice(0, max).replace(/0+$/, "");
  if (whole === "0" && !cut) return `${negative ? ">-" : "<"}0.${"0".repeat(max - 1)}1`;
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${grouped}${cut ? `.${cut}` : ""}`;
}

/** A token's USD value from Blockscout's exchange rate, or null. */
export function usdValue(value: bigint, decimals: number, rate: string | null | undefined) {
  const r = rate ? Number(rate) : NaN;
  if (!Number.isFinite(r) || r <= 0) return null;
  return Number(formatUnits(value, decimals)) * r;
}

export function formatUsd(n: number): string {
  if (n > 0 && n < 0.01) return "<$0.01";
  return n.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

/** What a recipient field holds: an address, a QIE ID, or neither. */
export function recipientKind(text: string): "address" | "qie" | "invalid" {
  const t = text.trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(t)) return "address";
  if (/^[^\s.]+\.qie$/i.test(t)) return "qie";
  return "invalid";
}

/** A link a phone wallet can open to pay this address (EIP-681). */
export function paymentUri(address: string, chainId: number): string {
  return `ethereum:${address}@${chainId}`;
}
