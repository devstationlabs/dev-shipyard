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
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    });
  } finally {
    db.close();
  }
}

/** Best effort: a browser that cannot store it still publishes, it just has
 *  no copy to retry from. */
export async function savePendingUpload(
  chainId: number,
  contentHash: string,
  files: Bundle,
): Promise<void> {
  await run("readwrite", (s) => s.put(files, key(chainId, contentHash)));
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

/** Thrown when the listing is on chain but its files did not reach the server. */
export class UploadPendingError extends Error {
  constructor(
    readonly listingId: number,
    reason: string,
  ) {
    super(
      `Your listing is on chain, but its files did not upload (${reason}). ` +
        "Open the listing and choose Finish upload; your files are saved in this browser.",
    );
    this.name = "UploadPendingError";
  }
}
