// Password-encrypted local key vault for the in-app generated ("burner") wallet.
//
// Security model: the mnemonic is encrypted with AES-GCM using a key derived
// from the user's password via PBKDF2 (SHA-256, 600k iterations, OWASP's
// current figure; vaults saved at the earlier 310k still open, and are
// re-encrypted at 600k the next time they are unlocked). Only the
// ciphertext, salt, and IV are persisted to localStorage: the plaintext
// mnemonic and private key live in memory only after a successful unlock and
// are never logged or transmitted. This is appropriate for testnet and small
// mainnet balances; it is NOT a substitute for a hardware wallet.

import { english, generateMnemonic, mnemonicToAccount } from "viem/accounts";
import type { HDAccount } from "viem/accounts";
// The same @scure/bip39 viem builds its mnemonic support on. viem re-exports
// the wordlist but not the checksum validator, so it is imported directly.
import { validateMnemonic } from "@scure/bip39";
import { wordlist as englishWordlist } from "@scure/bip39/wordlists/english";

const VAULT_KEY = "devstation-burner-vault-v1";
/** Iterations for every vault saved from now on. */
export const PBKDF2_ITERATIONS = 600_000;
/** What vaults saved before `iterations` was stored used. */
export const LEGACY_PBKDF2_ITERATIONS = 310_000;

export interface EncryptedVault {
  version: 1;
  address: `0x${string}`;
  /** An instant wallet: created in one click under a random password nobody
   *  was shown, kept unlocked by this browser's device key until the person
   *  secures it with a password of their own (see store.secureWallet). */
  quick?: true;
  ciphertext: string; // base64
  /** PBKDF2 iterations this vault's key was derived with; absent on vaults
   *  saved before it was recorded, which used LEGACY_PBKDF2_ITERATIONS. */
  iterations?: number;
  salt: string; // base64
  iv: string; // base64
  createdAt: string;
}

function bufToB64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function b64ToBuf(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** Random bytes backed by a plain ArrayBuffer (satisfies BufferSource typing). */
function randomBytes(len: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(len));
  crypto.getRandomValues(bytes);
  return bytes;
}

// Web Crypto's SubtleCrypto is only exposed on secure origins (https:// or
// localhost/127.0.0.1): browsers make `crypto.subtle` undefined everywhere
// else, including plain-HTTP preview URLs. There is no polyfill or workaround
// for this; it's a deliberate browser security restriction. Fail with a clear
// message here instead of the raw "Cannot read properties of undefined
// (reading 'importKey')" TypeError.
function assertCryptoAvailable(): void {
  if (typeof crypto === "undefined" || !crypto.subtle) {
    throw new Error(
      "Generating or unlocking a wallet needs a secure connection (HTTPS or localhost): this page is loaded over plain HTTP, and browsers disable the encryption APIs there.",
    );
  }
}

async function deriveKey(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number = PBKDF2_ITERATIONS,
): Promise<CryptoKey> {
  assertCryptoAvailable();
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** Generate a fresh BIP-39 mnemonic and its first account (does not persist). */
export function createMnemonic(): { mnemonic: string; account: HDAccount } {
  const mnemonic = generateMnemonic(english);
  return { mnemonic, account: mnemonicToAccount(mnemonic) };
}

/** The phrase exactly as the wallet derives from it: whitespace collapsed,
 *  case kept. A vault saved before phrases were lower-cased on import still
 *  derives the address it always had; lower-casing it here turned such a
 *  wallet into a different, empty one after a reload. New vaults are stored
 *  lower-case already (saveVault normalises on the way in). */
export function derivationForm(mnemonic: string): string {
  return mnemonic.trim().split(/\s+/).filter(Boolean).join(" ");
}

/** The wallet's account at `index` on the standard path (m/44'/60'/0'/0/index).
 *  Index 0 is the wallet's first account, the one its vault records. */
export function accountFromMnemonic(mnemonic: string, index = 0): HDAccount {
  return mnemonicToAccount(derivationForm(mnemonic), { addressIndex: index });
}

/** Canonical form of a pasted phrase: lower-case words separated by single
 *  spaces. A phrase pasted one word per line, or with double spaces, is the
 *  same phrase; without this it passed the word-count check and then failed
 *  key derivation (or derived a different wallet) further down. */
export function normalizeMnemonic(mnemonic: string): string {
  return mnemonic.trim().toLowerCase().split(/\s+/).filter(Boolean).join(" ");
}

/** Why a phrase can't be imported, or null when it can. Checks the BIP-39
 *  checksum, not just the word count: one mistyped or swapped word otherwise
 *  imports "successfully" as an empty wallet nobody has the phrase for. */
export function mnemonicError(mnemonic: string): string | null {
  const phrase = normalizeMnemonic(mnemonic);
  const words = phrase ? phrase.split(" ") : [];
  if (words.length !== 12 && words.length !== 24) {
    return `Seed phrase must be 12 or 24 words (got ${words.length})`;
  }
  const unknown = words.filter((w) => !englishWordlist.includes(w));
  if (unknown.length) {
    return `Not in the BIP-39 English word list: ${unknown.slice(0, 3).join(", ")}${unknown.length > 3 ? "…" : ""}`;
  }
  if (!validateMnemonic(phrase, englishWordlist)) {
    return "Seed phrase checksum is invalid: check the words and their order";
  }
  return null;
}

export interface SaveVaultOptions {
  /** Required to replace an existing vault. The vault holds the ONLY copy of
   *  that wallet's key on this device, so replacing it without the old seed
   *  phrase backed up loses the funds for good. */
  overwrite?: boolean;
  /** Mark the vault as an instant wallet (see EncryptedVault.quick). */
  quick?: boolean;
}

/** Encrypt a mnemonic under a password and persist the vault to localStorage. */
export async function saveVault(
  mnemonic: string,
  password: string,
  opts: SaveVaultOptions = {},
): Promise<EncryptedVault> {
  const existing = loadVault();
  if (existing && !opts.overwrite) {
    throw new Error(
      `A wallet (${existing.address}) already exists in this browser. Confirm replacing it first.`,
    );
  }
  const problem = mnemonicError(mnemonic);
  if (problem) throw new Error(problem);
  mnemonic = normalizeMnemonic(mnemonic);
  const account = mnemonicToAccount(mnemonic);
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await deriveKey(password, salt);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(mnemonic),
  );

  const vault: EncryptedVault = {
    version: 1,
    address: account.address,
    ciphertext: bufToB64(ciphertext),
    iterations: PBKDF2_ITERATIONS,
    salt: bufToB64(salt.buffer),
    iv: bufToB64(iv.buffer),
    createdAt: new Date().toISOString(),
    ...(opts.quick ? { quick: true as const } : {}),
  };
  localStorage.setItem(VAULT_KEY, JSON.stringify(vault));
  return vault;
}

export function loadVault(): EncryptedVault | null {
  try {
    const raw = localStorage.getItem(VAULT_KEY);
    return raw ? (JSON.parse(raw) as EncryptedVault) : null;
  } catch {
    return null;
  }
}

export function hasVault(): boolean {
  return loadVault() !== null;
}

export function clearVault(): void {
  localStorage.removeItem(VAULT_KEY);
}

/** Decrypt the stored mnemonic. Throws if the password is wrong. */
export async function unlockVault(
  password: string,
): Promise<{ mnemonic: string; account: HDAccount }> {
  const vault = loadVault();
  if (!vault) throw new Error("No wallet found");
  const salt = b64ToBuf(vault.salt);
  const iv = b64ToBuf(vault.iv);
  const iterations = vault.iterations ?? LEGACY_PBKDF2_ITERATIONS;
  const key = await deriveKey(password, salt, iterations);
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, b64ToBuf(vault.ciphertext));
  } catch {
    throw new Error("Incorrect password");
  }
  const mnemonic = new TextDecoder().decode(plain);
  if (iterations < PBKDF2_ITERATIONS) await upgradeVault(vault, mnemonic, password);
  return { mnemonic, account: mnemonicToAccount(mnemonic) };
}

/**
 * Re-encrypt a vault saved with fewer iterations, now that the password is
 * known to be right. The phrase is stored exactly as it was (no
 * normalisation: a vault from before phrases were lower-cased must keep
 * deriving the address it always had). Best effort: if it fails, the old
 * vault stays and still opens.
 */
async function upgradeVault(vault: EncryptedVault, mnemonic: string, password: string) {
  try {
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const key = await deriveKey(password, salt, PBKDF2_ITERATIONS);
    const ciphertext = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      new TextEncoder().encode(mnemonic),
    );
    const upgraded: EncryptedVault = {
      ...vault,
      ciphertext: bufToB64(ciphertext),
      iterations: PBKDF2_ITERATIONS,
      salt: bufToB64(salt.buffer),
      iv: bufToB64(iv.buffer),
    };
    // Only if the vault was not replaced meanwhile.
    if (loadVault()?.ciphertext === vault.ciphertext) {
      localStorage.setItem(VAULT_KEY, JSON.stringify(upgraded));
    }
  } catch {
    /* the old vault still opens */
  }
}
