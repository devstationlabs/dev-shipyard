// Tokens a person adds to their wallet by contract address. They are kept in
// this browser, per network, and listed after the network's own tokens.

import { useSyncExternalStore } from "react";

export interface CustomToken {
  address: `0x${string}`;
  symbol: string;
  name: string;
  decimals: number;
}

type Saved = Record<string, CustomToken[]>;

const KEY = "devstation.wallet.tokens.v1";
/** Enough for anyone's own list; stops a runaway list filling storage. */
export const MAX_CUSTOM_TOKENS = 50;
const EMPTY: CustomToken[] = [];
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/g;

/** A token as read from a contract, or null when it cannot be one. */
export function cleanToken(t: {
  address: unknown;
  symbol: unknown;
  name: unknown;
  decimals: unknown;
}): CustomToken | null {
  if (typeof t.address !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(t.address)) return null;
  const decimals = Number(t.decimals);
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) return null;
  const text = (v: unknown, max: number) =>
    typeof v === "string" ? v.replace(CONTROL, "").trim().slice(0, max) : "";
  const symbol = text(t.symbol, 12);
  if (!symbol) return null;
  return {
    address: t.address as `0x${string}`,
    symbol,
    name: text(t.name, 48) || symbol,
    decimals,
  };
}

/** Whatever is in storage, keeping only well-formed tokens. */
export function parseSaved(raw: string | null): Saved {
  if (!raw) return {};
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return {};
  const out: Saved = {};
  for (const [chain, list] of Object.entries(data as Record<string, unknown>)) {
    if (!/^\d+$/.test(chain) || !Array.isArray(list)) continue;
    const tokens = list
      .map((t) => (t && typeof t === "object" ? cleanToken(t as CustomToken) : null))
      .filter((t): t is CustomToken => t !== null);
    if (tokens.length) out[chain] = tokens.slice(0, MAX_CUSTOM_TOKENS);
  }
  return out;
}

/** The list with this token added, or the reason it was not. */
export function withToken(
  list: CustomToken[],
  token: CustomToken,
): { ok: true; list: CustomToken[] } | { ok: false; message: string } {
  const a = token.address.toLowerCase();
  if (list.some((t) => t.address.toLowerCase() === a)) {
    return { ok: false, message: "This token is already in your wallet." };
  }
  if (list.length >= MAX_CUSTOM_TOKENS) {
    return { ok: false, message: `You can add up to ${MAX_CUSTOM_TOKENS} tokens per network.` };
  }
  return { ok: true, list: [...list, token] };
}

export function withoutToken(list: CustomToken[], address: string): CustomToken[] {
  const a = address.toLowerCase();
  return list.filter((t) => t.address.toLowerCase() !== a);
}

// --- the browser store ----------------------------------------------------

let cache: Saved | null = null;
const listeners = new Set<() => void>();

function read(): Saved {
  if (cache) return cache;
  try {
    cache = parseSaved(localStorage.getItem(KEY));
  } catch {
    cache = {};
  }
  return cache;
}

function write(next: Saved) {
  cache = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: the list still holds for this visit.
  }
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  // Another tab added or removed a token.
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) {
      cache = null;
      l();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
}

export function addCustomToken(chainId: number, token: CustomToken) {
  const saved = read();
  const res = withToken(saved[chainId] ?? EMPTY, token);
  if (res.ok) write({ ...saved, [chainId]: res.list });
  return res;
}

export function removeCustomToken(chainId: number, address: string) {
  const saved = read();
  write({ ...saved, [chainId]: withoutToken(saved[chainId] ?? EMPTY, address) });
}

/** The tokens this browser added on a network. */
export function useCustomTokens(chainId: number): CustomToken[] {
  return useSyncExternalStore(
    subscribe,
    () => read()[chainId] ?? EMPTY,
    () => EMPTY,
  );
}
