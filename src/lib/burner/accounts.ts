// The accounts of the in-app wallet. One recovery phrase gives any number of
// accounts (m/44'/60'/0'/0/0, /1, /2, ...): the vault keeps the phrase and its
// first account; this keeps which of the others the person has added, what
// they called them and which one is in use. Nothing secret is here: an index
// and a name per account, kept for the wallet whose first account is `primary`,
// so a new or imported wallet starts again at one account.

const KEY = "devstation-wallet-accounts-v1";
export const MAX_ACCOUNTS = 20;
const MAX_LABEL = 32;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export interface WalletAccounts {
  /** The wallet's first account, lower-case: whose list this is. */
  primary: string;
  /** Accounts 0 .. count-1 exist. */
  count: number;
  /** The account in use. */
  active: number;
  /** Names the person gave, by index. */
  labels: Record<number, string>;
  /** Each account's public address, by index, once it has been derived. */
  addresses: Record<number, string>;
}

const fresh = (primary: string): WalletAccounts => ({
  primary: primary.toLowerCase(),
  count: 1,
  active: 0,
  labels: {},
  addresses: { 0: primary.toLowerCase() },
});

function store(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** The account list for the wallet whose first account is `primary`. Anything
 *  missing, unreadable or kept for another wallet reads as a single account. */
export function readAccounts(primary: string): WalletAccounts {
  const raw = store()?.getItem(KEY);
  if (!raw) return fresh(primary);
  try {
    const v = JSON.parse(raw) as Partial<WalletAccounts>;
    if (typeof v.primary !== "string" || v.primary !== primary.toLowerCase()) return fresh(primary);
    const count = Number.isInteger(v.count)
      ? Math.min(Math.max(v.count as number, 1), MAX_ACCOUNTS)
      : 1;
    const active =
      Number.isInteger(v.active) && (v.active as number) >= 0 && (v.active as number) < count
        ? (v.active as number)
        : 0;
    const labels: Record<number, string> = {};
    for (const [k, name] of Object.entries(v.labels ?? {})) {
      const i = Number(k);
      if (Number.isInteger(i) && i >= 0 && i < count && typeof name === "string" && name.trim()) {
        labels[i] = name.trim().slice(0, MAX_LABEL);
      }
    }
    const addresses: Record<number, string> = { 0: primary.toLowerCase() };
    for (const [k, a] of Object.entries(v.addresses ?? {})) {
      const i = Number(k);
      if (Number.isInteger(i) && i > 0 && i < count && typeof a === "string" && ADDRESS.test(a)) {
        addresses[i] = a.toLowerCase();
      }
    }
    return { primary: primary.toLowerCase(), count, active, labels, addresses };
  } catch {
    return fresh(primary);
  }
}

function write(v: WalletAccounts): WalletAccounts {
  try {
    store()?.setItem(KEY, JSON.stringify(v));
  } catch {
    /* the list falls back to one account next time; the keys are unaffected */
  }
  return v;
}

/** Start the list again for a wallet that was just created or imported. */
export function resetAccounts(primary: string): WalletAccounts {
  return write(fresh(primary));
}

export function clearAccounts(): void {
  try {
    store()?.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

export function setActiveAccount(primary: string, index: number): WalletAccounts {
  const v = readAccounts(primary);
  if (!Number.isInteger(index) || index < 0 || index >= v.count) {
    throw new Error("That account does not exist in this wallet.");
  }
  return write({ ...v, active: index });
}

/** Add the next account and make it the one in use. Returns its index. */
export function addAccount(primary: string): { list: WalletAccounts; index: number } {
  const v = readAccounts(primary);
  if (v.count >= MAX_ACCOUNTS) {
    throw new Error(`A wallet here holds at most ${MAX_ACCOUNTS} accounts.`);
  }
  const index = v.count;
  return { list: write({ ...v, count: v.count + 1, active: index }), index };
}

export function renameAccount(primary: string, index: number, name: string): WalletAccounts {
  const v = readAccounts(primary);
  if (!Number.isInteger(index) || index < 0 || index >= v.count) {
    throw new Error("That account does not exist in this wallet.");
  }
  const labels = { ...v.labels };
  const clean = name.trim().slice(0, MAX_LABEL);
  if (clean) labels[index] = clean;
  else delete labels[index];
  return write({ ...v, labels });
}

/** Note an account's public address, derived from the phrase elsewhere. */
export function rememberAddress(primary: string, index: number, address: string): WalletAccounts {
  const v = readAccounts(primary);
  if (!Number.isInteger(index) || index < 0 || index >= v.count || !ADDRESS.test(address)) return v;
  if (v.addresses[index] === address.toLowerCase()) return v;
  return write({ ...v, addresses: { ...v.addresses, [index]: address.toLowerCase() } });
}

/** What an account is called: its own name, or "Account N". */
export function accountLabel(list: WalletAccounts, index: number): string {
  return list.labels[index] ?? `Account ${index + 1}`;
}
