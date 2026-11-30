// A listing's files, kept in this browser until the server has them.
//
// Publishing is two steps: the listing goes on chain (the creator pays gas),
// then its files are uploaded. If the upload fails -- a dropped connection, a
// declined signature, a server hiccup -- the listing exists with no files, and
// the creator may have closed the tab that held them. So the files are saved
// here before the on-chain step and removed once the server confirms it has
// them; the listing page offers "Finish upload" while a copy is waiting.
//
// IndexedDB rather than localStorage: a listing can be up to 4 MB, which would
// crowd out everything else in localStorage's ~5 MB.
//
// Keyed by network and content hash, which are known before the listing id is.

import type { Bundle } from "./bundle";

const DB = "devstation-marketplace";
const STORE = "pending-uploads";

function key(chainId: number, contentHash: string): string {
  return `${chainId}:${contentHash.toLowerCase()}`;
}

function open(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

async function run<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T | null> {
  const db = await open();
  if (!db) return null;
  try {
    return await new Promise<T | null>((resolve) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      // Settled by the TRANSACTION, not the request: a write can succeed as a
      // request and still be rolled back when the transaction aborts (a full
      // disk reports QuotaExceededError only then), and "saved" must mean saved.
      tx.oncomplete = () => resolve(req.result ?? null);
      tx.onabort = () => resolve(null);
      tx.onerror = () => resolve(null);
    });
  } finally {
    db.close();
  }
}

/** Best effort: a browser that cannot store it still publishes, it just has
 *  no copy to retry from. Says whether the copy was kept, so the error a
 *  creator sees never promises a copy that does not exist. */
export async function savePendingUpload(
  chainId: number,
  contentHash: string,
  files: Bundle,
): Promise<boolean> {
  return (await run("readwrite", (s) => s.put(files, key(chainId, contentHash)))) !== null;
}

export async function loadPendingUpload(
  chainId: number,
  contentHash: string,
): Promise<Bundle | null> {
  const value = await run<unknown>("readonly", (s) => s.get(key(chainId, contentHash)));
  return value && typeof value === "object" ? (value as Bundle) : null;
}

export async function clearPendingUpload(chainId: number, contentHash: string): Promise<void> {
  await run("readwrite", (s) => s.delete(key(chainId, contentHash)));
}

/** The server's answer to an upload it will not accept, as it gave it. */
export class UploadRefused extends Error {
  constructor(
    readonly status: number,
    readonly reason: string,
    message: string,
  ) {
    super(message);
    this.name = "UploadRefused";
  }

  /** Refusals that trying again cannot change: the files themselves do not
   *  match what the listing records. Not "not_creator": that can be a sign-in
   *  left over from another wallet, and signing again as the creator fixes it.
   *  Everything else (network, server trouble, a declined signature) may well
   *  work later. */
  get permanent(): boolean {
    return ["invalid_files", "hash_mismatch", "invalid", "invalid_body"].includes(this.reason);
  }
}

/** Worth asking again in a moment: the server or the network had trouble,
 *  or the server's RPC node has not yet seen the block the listing was just
 *  published in ("no such listing" straight after publishing). */
function transient(status: number, reason: string): boolean {
  // Missing storage is a setup problem: asking again only spends the
  // wallet's upload allowance.
  if (reason === "storage_unavailable") return false;
  return status >= 500 || status === 429 || (status === 404 && reason === "no_listing");
}

/**
 * Sends an upload, retrying briefly when the failure is likely to pass.
 * Resolves when the server has the files; throws UploadRefused otherwise.
 */
export async function sendUpload(
  send: () => Promise<Response>,
  // Plain fetch, no DOM: also used by scripts/publish-marketplace.ts.
  opts: { attempts?: number; delayMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<void> {
  const attempts = opts.attempts ?? 4;
  const delayMs = opts.delayMs ?? 1500;
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  let last = new UploadRefused(0, "network", "the server could not be reached");
  for (let attempt = 1; attempt <= attempts; attempt++) {
    let res: Response;
    try {
      res = await send();
    } catch {
      last = new UploadRefused(0, "network", "the server could not be reached");
      if (attempt < attempts) await sleep(delayMs * attempt);
      continue;
    }
    if (res.ok) return;
    const body = (await res.json().catch(() => ({}))) as { reason?: string; message?: string };
    const reason = String(body.reason ?? "");
    last = new UploadRefused(
      res.status,
      reason,
      String(body.message ?? "Uploading the files failed.").replace(/\.$/, ""),
    );
    if (!transient(res.status, reason) || attempt === attempts) break;
    await sleep(delayMs * attempt);
  }
  throw last;
}

/** Thrown when the listing is on chain but its files did not reach the server. */
export class UploadPendingError extends Error {
  constructor(
    readonly listingId: number,
    reason: string,
    saved: boolean,
  ) {
    super(
      `Your listing is on chain, but its files did not upload (${reason}). ` +
        (saved
          ? "Open the listing and choose Finish upload; your files are saved in this browser."
          : "This browser could not save a copy of the files, so they cannot be re-sent from here."),
    );
    this.name = "UploadPendingError";
  }
}
