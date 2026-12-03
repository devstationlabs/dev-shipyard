// UI-facing state for the in-app generated wallet. Holds only lock status and
// the public address; the mnemonic/private key never enter this store: they
// live transiently in the connector module after unlock.
import { create } from "zustand";
import type { HDAccount } from "viem/accounts";
import {
  accountFromMnemonic,
  clearVault,
  createMnemonic,
  loadVault,
  saveVault,
  unlockVault,
  type SaveVaultOptions,
} from "./vault";
import { onBurnerDisconnect, setBurnerAccount, signingInProgress } from "./connector";
import {
  addAccount as addListedAccount,
  clearAccounts,
  readAccounts,
  rememberAddress,
  renameAccount as renameListedAccount,
  resetAccounts,
  setActiveAccount,
  type WalletAccounts,
} from "./accounts";
import {
  clearBurnerSession,
  loadBurnerSession,
  resumeBurnerSession,
  saveBurnerSession,
} from "./session";
/** Thrown by switchAccount/addAccount when this browser holds no unlocked
 *  session to derive the account from: ask for the password and call again. */
export const PASSWORD_NEEDED = "PASSWORD_NEEDED";

interface BurnerState {
  exists: boolean;
  unlocked: boolean;
  /** The account in use (the first account's address while locked). */
  address: `0x${string}` | null;
  /** The wallet's accounts: how many, their names, which is in use. */
  accounts: WalletAccounts | null;
  /** An instant wallet that has not been secured with a password yet. */
  quick: boolean;
  /** One click: a new wallet, no password or seed phrase to deal with first.
   *  Kept unlocked by this browser's device key until it is secured. */
  createInstantWallet: () => Promise<`0x${string}`>;
  /** Give an instant wallet a password of its own. Returns the seed phrase,
   *  to show once for backup. */
  secureWallet: (password: string) => Promise<string>;
  /** Bring back an instant wallet that was disconnected (paused). */
  reconnectInstant: () => Promise<void>;
  /** Create + persist a new wallet, returning the mnemonic ONCE for backup.
   *  Pass `{ overwrite: true }` to replace an existing wallet (see saveVault). */
  createWallet: (password: string, opts?: SaveVaultOptions) => Promise<string>;
  /** Import an existing mnemonic and persist it under a password. */
  importWallet: (mnemonic: string, password: string, opts?: SaveVaultOptions) => Promise<void>;
  unlock: (password: string) => Promise<void>;
  lock: () => void;
  remove: () => void;
  /** Reveal the decrypted seed phrase (requires the password again). */
  revealMnemonic: (password: string) => Promise<string>;
  refresh: () => void;
  /** Restore an unlocked session after a refresh or a browser restart.
   *  Async because the mnemonic is decrypted with a device key from IndexedDB. */
  restoreSession: () => Promise<void>;
  /** Use another of the wallet's accounts. */
  switchAccount: (index: number, password?: string) => Promise<void>;
  /** Add the wallet's next account and use it. */
  addAccount: (password?: string) => Promise<void>;
  renameAccount: (index: number, name: string) => void;
}
function activate(account: HDAccount) {
  setBurnerAccount(account);
}

/** The account this wallet has in use: the one picked in its list, derived
 *  from the phrase, or the first account when none other was picked. */
function inUse(mnemonic: string, first: HDAccount): { account: HDAccount; list: WalletAccounts } {
  const active = readAccounts(first.address).active;
  const account = active === 0 ? first : accountFromMnemonic(mnemonic, active);
  return { account, list: rememberAddress(first.address, active, account.address) };
}

/** The phrase of the unlocked wallet, from this browser's session or, failing
 *  that, the password. Checked against the vault, so an account can only be
 *  derived from the wallet the vault holds. */
async function unlockedPhrase(password?: string): Promise<{ mnemonic: string; first: HDAccount }> {
  const vault = loadVault();
  if (!vault) throw new Error("There is no wallet in this browser.");
  let mnemonic = await loadBurnerSession();
  if (!mnemonic) {
    if (!password) throw new Error(PASSWORD_NEEDED);
    mnemonic = (await unlockVault(password)).mnemonic;
  }
  const first = accountFromMnemonic(mnemonic);
  if (first.address.toLowerCase() !== vault.address.toLowerCase()) {
    throw new Error("This browser's session belongs to another wallet. Lock and unlock it again.");
  }
  return { mnemonic, first };
}

function notWhileSigning() {
  if (signingInProgress()) {
    throw new Error("A request is waiting for approval. Answer it before changing account.");
  }
}
export const useBurner = create<BurnerState>((set, get) => ({
  // Deliberately storage-free: reading localStorage here makes the server
  // render "no wallet" and the first client render "wallet 0x…", which React
  // reports as a hydration mismatch and then throws the tree away. Web3Provider
  // calls refresh() on mount to promote these to the real values, the same
  // pattern the network preference already uses.
  exists: false,
  unlocked: false,
  address: null,
  accounts: null,
  quick: false,
  createInstantWallet: async () => {
    const { mnemonic, account } = createMnemonic();
    // A password nobody sees: the vault format needs one, and the persistent
    // session below is what actually keeps the wallet usable.
    const throwaway = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    await saveVault(mnemonic, throwaway, { quick: true });
    if (!(await saveBurnerSession(mnemonic, { persistent: true }))) {
      // Without the session there is no way back into this wallet: remove
      // it rather than leave a wallet nobody can open.
      clearVault();
      throw new Error(
        "This browser cannot keep a wallet without a password (private browsing, or storage is blocked). Generate one with a password instead.",
      );
    }
    resumeBurnerSession();
    const accounts = resetAccounts(account.address);
    activate(account);
    set({ exists: true, unlocked: true, address: account.address, accounts, quick: true });
    return account.address;
  },
  secureWallet: async (password) => {
    const mnemonic = await loadBurnerSession();
    if (!mnemonic) throw new Error("The wallet is locked. Unlock it first.");
    await saveVault(mnemonic, password, { overwrite: true });
    await saveBurnerSession(mnemonic);
    set({ quick: false });
    return mnemonic;
  },
  createWallet: async (password, opts) => {
    const { mnemonic, account } = createMnemonic();
    await saveVault(mnemonic, password, opts);
    const accounts = resetAccounts(account.address);
    activate(account);
    await saveBurnerSession(mnemonic);
    set({ exists: true, unlocked: true, address: account.address, accounts, quick: false });
    return mnemonic;
  },
  importWallet: async (mnemonic, password, opts) => {
    await saveVault(mnemonic, password, opts);
    const { mnemonic: stored, account } = await unlockVault(password);
    const accounts = resetAccounts(account.address);
    activate(account);
    // The session holds exactly what the vault derives from.
    await saveBurnerSession(stored);
    set({ exists: true, unlocked: true, address: account.address, accounts });
  },
  unlock: async (password) => {
    const { mnemonic, account: first } = await unlockVault(password);
    const { account, list } = inUse(mnemonic, first);
    activate(account);
    await saveBurnerSession(mnemonic);
    set({ unlocked: true, address: account.address, accounts: list, quick: false });
  },
  lock: () => {
    // An instant wallet has no password to unlock it with again: locking it
    // would lose it. It has to be secured first (the UI says so).
    if (get().quick) return;
    setBurnerAccount(null);
    clearBurnerSession();
    set({ unlocked: false });
  },
  remove: () => {
    setBurnerAccount(null);
    clearBurnerSession();
    clearVault();
    clearAccounts();
    resumeBurnerSession();
    set({ exists: false, unlocked: false, address: null, accounts: null, quick: false });
  },
  revealMnemonic: async (password) => {
    // An instant wallet has no password, so anyone at this browser (or any
    // script on the page) could have read its phrase. It is shown once a
    // password is set instead: secureWallet returns it for backup.
    if (get().quick) {
      throw new Error(
        "Set a password for this instant wallet first. Its recovery phrase is shown then.",
      );
    }
    const { mnemonic } = await unlockVault(password);
    return mnemonic;
  },
  refresh: () => {
    const v = loadVault();
    set({
      exists: !!v,
      // Once unlocked, the address is the account in use; refreshing the
      // vault's flags must not put the first account back in its place.
      ...(get().unlocked ? {} : { address: v?.address ?? null }),
      accounts: v ? readAccounts(v.address) : null,
      quick: !!v?.quick,
    });
  },
  // Re-activate the burner from a persisted session. Survives a refresh AND a
  // browser restart, for as long as the configured unlock window: the mnemonic
  // is decrypted with a non-extractable device key, so no password is needed.
  reconnectInstant: async () => {
    resumeBurnerSession();
    await get().restoreSession();
    if (!get().unlocked)
      throw new Error("This instant wallet could not be opened in this browser.");
  },
  restoreSession: async () => {
    const mnemonic = await loadBurnerSession();
    if (!mnemonic) return;
    try {
      const { account, list } = inUse(mnemonic, accountFromMnemonic(mnemonic));
      activate(account);
      set({
        exists: true,
        unlocked: true,
        address: account.address,
        accounts: list,
        quick: !!loadVault()?.quick,
      });
    } catch {
      // An instant wallet's session is its only key: never thrown away here.
      if (!loadVault()?.quick) clearBurnerSession();
    }
  },
  switchAccount: async (index, password) => {
    if (!get().unlocked) throw new Error("Unlock the wallet first.");
    notWhileSigning();
    const { mnemonic, first } = await unlockedPhrase(password);
    setActiveAccount(first.address, index);
    const account = index === 0 ? first : accountFromMnemonic(mnemonic, index);
    const list = rememberAddress(first.address, index, account.address);
    activate(account);
    set({ address: account.address, accounts: list });
  },
  addAccount: async (password) => {
    if (!get().unlocked) throw new Error("Unlock the wallet first.");
    notWhileSigning();
    const { mnemonic, first } = await unlockedPhrase(password);
    const { index } = addListedAccount(first.address);
    const account = accountFromMnemonic(mnemonic, index);
    const list = rememberAddress(first.address, index, account.address);
    activate(account);
    set({ address: account.address, accounts: list });
  },
  renameAccount: (index, name) => {
    const v = loadVault();
    if (!v) return;
    set({ accounts: renameListedAccount(v.address, index, name) });
  },
}));

// Disconnecting the burner through wagmi (the Disconnect button) locks it: the
// connector clears the account and the session blob, and this keeps the UI
// state in step. Without it the next load silently restored the session and
// reconnected, so "Disconnect" never actually put the wallet away.
onBurnerDisconnect(() => useBurner.setState({ unlocked: false }));
