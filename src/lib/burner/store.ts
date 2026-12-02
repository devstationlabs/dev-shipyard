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
import { onBurnerDisconnect, setBurnerAccount } from "./connector";
import {
  clearBurnerSession,
  loadBurnerSession,
  resumeBurnerSession,
  saveBurnerSession,
} from "./session";
interface BurnerState {
  exists: boolean;
  unlocked: boolean;
  address: `0x${string}` | null;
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
}
function activate(account: HDAccount) {
  setBurnerAccount(account);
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
    activate(account);
    set({ exists: true, unlocked: true, address: account.address, quick: true });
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
    activate(account);
    await saveBurnerSession(mnemonic);
    set({ exists: true, unlocked: true, address: account.address, quick: false });
    return mnemonic;
  },
  importWallet: async (mnemonic, password, opts) => {
    await saveVault(mnemonic, password, opts);
    const { mnemonic: stored, account } = await unlockVault(password);
    activate(account);
    // The session holds exactly what the vault derives from.
    await saveBurnerSession(stored);
    set({ exists: true, unlocked: true, address: account.address });
  },
  unlock: async (password) => {
    const { mnemonic, account } = await unlockVault(password);
    activate(account);
    await saveBurnerSession(mnemonic);
    set({ unlocked: true, address: account.address, quick: false });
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
    resumeBurnerSession();
    set({ exists: false, unlocked: false, address: null, quick: false });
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
    set({ exists: !!v, address: v?.address ?? null, quick: !!v?.quick });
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
      const account = accountFromMnemonic(mnemonic);
      activate(account);
      set({
        exists: true,
        unlocked: true,
        address: account.address,
        quick: !!loadVault()?.quick,
      });
    } catch {
      // An instant wallet's session is its only key: never thrown away here.
      if (!loadVault()?.quick) clearBurnerSession();
    }
  },
}));

// Disconnecting the burner through wagmi (the Disconnect button) locks it: the
// connector clears the account and the session blob, and this keeps the UI
// state in step. Without it the next load silently restored the session and
// reconnected, so "Disconnect" never actually put the wallet away.
onBurnerDisconnect(() => useBurner.setState({ unlocked: false }));
