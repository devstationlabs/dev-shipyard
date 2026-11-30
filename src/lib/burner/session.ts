// Session persistence for the in-app generated ("burner") wallet.
//
// The wallet must survive a browser close, not just a refresh, so the unlocked
// mnemonic has to reach disk. It is NOT written in plaintext: it is encrypted
// with AES-GCM under a key that lives in IndexedDB and is created
// `extractable: false`, so script can ask the key to decrypt but can never read
// the key itself out of the browser.
//
// What that does and does not buy:
//   - No plaintext seed phrase at rest. Copying localStorage off the machine
//     yields ciphertext and nothing else.
//   - The key cannot be exfiltrated, so it cannot be replayed elsewhere.
//   - It does NOT stop script running on this origin from asking the key to
//     decrypt while the session is live. XSS on the page can still reach the
//     mnemonic. The unlock window is the mitigation, which is why it is capped
//     and why the shortest usable value is the right default.
//
// The encrypted vault in localStorage remains the durable, at-rest store; this
// is only the "already unlocked" shortcut.

const BLOB_KEY = "devstation-burner-session-v2";
const DB_NAME = "devstation-wallet";
const STORE = "keys";
const KEY_ID = "session-key";

/** An unlock window with no end: the wallet stays unlocked, and connected,
 *  until the person locks it or clears this site's browser data. */
export const UNLOCK_NEVER = 0;

/** How long the wallet stays unlocked with no activity. Offered in settings. */
export const UNLOCK_OPTIONS = [
  { label: "Until I clear my browser data", ms: UNLOCK_NEVER },
  { label: "5 minutes", ms: 5 * 60 * 1000 },
  { label: "30 minutes", ms: 30 * 60 * 1000 },
  { label: "1 hour", ms: 60 * 60 * 1000 },
  { label: "5 hours", ms: 5 * 60 * 60 * 1000 },
  { label: "1 day", ms: 24 * 60 * 60 * 1000 },
] as const;

const UNLOCK_PREF_KEY = "devstation-burner-unlock-ms";
/** One day: long enough that a daily user isn't asked for the password on
 *  every visit (which made people think they had been disconnected), short
 *  enough that a session left on a machine doesn't stay usable forever. The
 *  unlock window is the XSS mitigation described above, so the default must be
 *  finite. "Never" is still offered, and anyone who explicitly chose it keeps
 *  it: getUnlockMs only falls back to this when nothing was saved. */
export const DEFAULT_UNLOCK_MS = 24 * 60 * 60 * 1000;

/** When a session unlocked now, under the chosen window, stops being usable. */
function expiryFromNow(): number {
  const ms = getUnlockMs();
  return ms === UNLOCK_NEVER ? Number.MAX_SAFE_INTEGER : Date.now() + ms;
}

export function getUnlockMs(): number {
  try {
    if (typeof localStorage === "undefined") return DEFAULT_UNLOCK_MS;
    const stored = localStorage.getItem(UNLOCK_PREF_KEY);
    // Number(null) is 0, which is UNLOCK_NEVER: only a value somebody saved counts.
    if (stored === null) return DEFAULT_UNLOCK_MS;
    const raw = Number(stored);
    return UNLOCK_OPTIONS.some((o) => o.ms === raw) ? raw : DEFAULT_UNLOCK_MS;
  } catch {
    return DEFAULT_UNLOCK_MS;
  }
}

export function setUnlockMs(ms: number): void {
  try {
    if (!UNLOCK_OPTIONS.some((o) => o.ms === ms)) return;
    localStorage.setItem(UNLOCK_PREF_KEY, String(ms));
  } catch {
    /* ignore */
  }
}

// --- the non-extractable device key ---------------------------------------

function idb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idbGet(db: IDBDatabase, key: string): Promise<CryptoKey | null> {
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, "readonly").objectStore(STORE).get(key);
      req.onsuccess = () => resolve((req.result as CryptoKey) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idbPut(db: IDBDatabase, key: string, value: CryptoKey): Promise<void> {
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, "readwrite").objectStore(STORE).put(value, key);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** The device key, created on first use. `extractable: false` is the whole
 *  point: the browser will use it but will not hand it back. */
async function deviceKey(create: boolean): Promise<CryptoKey | null> {
  const db = await idb();
  if (!db) return null;
  const existing = await idbGet(db, KEY_ID);
  if (existing) return existing;
  if (!create) return null;
  try {
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]);
    await idbPut(db, KEY_ID, key);
    return key;
  } catch {
    return null;
  }
}

interface SessionBlob {
  ct: string;
  iv: string;
  /** Absolute ms. Pushed forward by touchBurnerSession on activity. */
  expiresAt: number;
  /** An instant wallet's session: it has no password to fall back on, so it
   *  does not expire until the wallet is secured or removed. */
  persistent?: true;
}

const b64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

function readBlob(): SessionBlob | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(BLOB_KEY);
    if (!raw) return null;
    const b = JSON.parse(raw) as SessionBlob;
    return typeof b?.ct === "string" && typeof b?.iv === "string" ? b : null;
  } catch {
    return null;
  }
}

/** Keep the unlocked wallet for this browser. Returns whether it was kept:
 *  an ordinary wallet can fall back on its password, an instant one cannot,
 *  so its caller must know. */
export async function saveBurnerSession(
  mnemonic: string,
  opts: { persistent?: boolean } = {},
): Promise<boolean> {
  try {
    const key = await deviceKey(true);
    if (!key) return false; // no IndexedDB: refuse rather than fall back to plaintext
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      new TextEncoder().encode(mnemonic),
    );
    const blob: SessionBlob = {
      ct: b64(ct),
      iv: b64(iv.buffer),
      expiresAt: opts.persistent ? Number.MAX_SAFE_INTEGER : expiryFromNow(),
      ...(opts.persistent ? { persistent: true as const } : {}),
    };
    localStorage.setItem(BLOB_KEY, JSON.stringify(blob));
    // A wallet being saved is a wallet in use: it is no longer paused.
    resumeBurnerSession();
    return true;
  } catch {
    /* a failure here means the user re-enters their password, which is safe */
    return false;
  }
}

export function touchBurnerSession(): void {
  const blob = readBlob();
  if (!blob) return;
  if (blob.expiresAt <= Date.now()) return;
  if (blob.persistent) return; // never shortened by activity
  try {
    localStorage.setItem(BLOB_KEY, JSON.stringify({ ...blob, expiresAt: expiryFromNow() }));
  } catch {
    /* ignore */
  }
}

export function isBurnerSessionIdle(): boolean {
  const blob = readBlob();
  return !!blob && blob.expiresAt <= Date.now();
}

/** True when something is stored, without decrypting it. Lets callers skip the
 *  async work when there is plainly nothing to restore. */
/** A session the app may restore on load: present, unexpired, not paused. */
export function hasBurnerSession(): boolean {
  if (isBurnerSessionPaused()) return false;
  const blob = readBlob();
  return !!blob && blob.expiresAt > Date.now();
}

export async function loadBurnerSession(): Promise<string | null> {
  const blob = readBlob();
  if (!blob) return null;
  if (blob.expiresAt <= Date.now()) {
    clearBurnerSession();
    return null;
  }
  try {
    const key = await deviceKey(false);
    if (!key) {
      // The key is gone (cleared site data, different profile). The ciphertext
      // is now undecryptable, so it is dead weight, unless it belongs to an
      // instant wallet: that blob is its only copy, so a read that failed this
      // once (a storage hiccup) must not destroy it.
      if (!blob.persistent) clearBurnerSession();
      return null;
    }
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: unb64(blob.iv) },
      key,
      unb64(blob.ct),
    );
    return new TextDecoder().decode(plain);
  } catch {
    if (!blob.persistent) clearBurnerSession();
    return null;
  }
}

export function clearBurnerSession(): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.removeItem(BLOB_KEY);
    // v1 kept the plaintext mnemonic in sessionStorage. Anyone upgrading may
    // still have one sitting there; remove it rather than leave it behind.
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.removeItem("devstation-burner-session-v1");
      sessionStorage.removeItem("devstation-burner-activity-v1");
    }
  } catch {
    /* ignore */
  }
}

// --- pausing an instant wallet ---------------------------------------------
//
// Disconnecting an ordinary wallet clears its session: its password brings it
// back. An instant wallet has no password, so clearing would lose it. It is
// paused instead: not restored on the next visit, until the person reconnects
// it from the connect picker.

const PAUSE_KEY = "devstation-burner-paused";

export function pauseBurnerSession(): void {
  try {
    localStorage.setItem(PAUSE_KEY, "1");
  } catch {
    /* ignore */
  }
}

export function resumeBurnerSession(): void {
  try {
    localStorage.removeItem(PAUSE_KEY);
  } catch {
    /* ignore */
  }
}

export function isBurnerSessionPaused(): boolean {
  try {
    return localStorage.getItem(PAUSE_KEY) === "1";
  } catch {
    return false;
  }
}
