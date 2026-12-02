// Where the console keeps marketplace listing files.
//
// On Netlify, in Netlify Blobs: the site's own key-value store, which needs no
// account or key of its own and survives deploys. Off Netlify (local
// development, a self-hosted server), in a folder on disk: LISTINGS_DIR, or
// .data/listings under the working directory.
//
// A serverless host with no Blobs is refused rather than given the disk: its
// disk is wiped between invocations, so files a creator uploaded would vanish
// after the listing was already sold. Saying "storage is not set up" is better
// than accepting an upload that cannot be kept.

import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { ListingStore } from "./listing-files";

const BLOB_STORE = "marketplace-listing-files";

function blobsAvailable(): boolean {
  return (
    !!process.env.NETLIFY_BLOBS_CONTEXT ||
    !!(globalThis as { netlifyBlobsContext?: unknown }).netlifyBlobsContext
  );
}

function serverless(): boolean {
  const e = process.env;
  return !!(e.AWS_LAMBDA_FUNCTION_NAME || e.LAMBDA_TASK_ROOT || e.NETLIFY || e.VERCEL);
}

async function blobStore(name = BLOB_STORE): Promise<ListingStore> {
  const { getStore } = await import("@netlify/blobs");
  // Strong consistency: a buyer who pays a second after the creator uploads
  // must see the files, not an edge cache's "not uploaded yet".
  // A fresh handle per operation: the Blobs token it copies expires, and a
  // warm function outlives it.
  const store = () => getStore({ name, consistency: "strong" });
  return {
    async read(key) {
      const value = await store().get(key, { type: "text" });
      return value ?? null;
    },
    async write(key, value) {
      await store().set(key, value);
    },
  };
}

export function diskStore(root: string): ListingStore {
  const base = resolve(root);
  const pathFor = (key: string) => {
    const path = resolve(join(base, key));
    // listingKey() only produces safe keys; this is the belt to its braces.
    // relative() rather than a "/" prefix test, so it holds on Windows too.
    const inside = relative(base, path);
    if (!inside || inside.startsWith("..") || isAbsolute(inside)) {
      throw new Error("Bad listing key");
    }
    return path;
  };
  return {
    async read(key) {
      try {
        return await readFile(pathFor(key), "utf8");
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw err;
      }
    },
    async write(key, value) {
      const path = pathFor(key);
      await mkdir(dirname(path), { recursive: true });
      // Written aside and renamed, so a crash mid-write never leaves a buyer a
      // truncated bundle. The temporary name is unique per write: two uploads
      // of the same listing at once (two tabs, the script and a browser) must
      // not rename each other's half-written file into place.
      const temporary = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
      try {
        await writeFile(temporary, value);
        await rename(temporary, path);
      } catch (err) {
        await rm(temporary, { force: true });
        throw err;
      }
    },
  };
}

/** A key-value store for this server: Netlify Blobs store `blobName` on
 *  Netlify, else the folder in env `dirEnv`, else .data/<subdir> on a
 *  long-lived server; null on a serverless host without Blobs, whose disk
 *  does not survive. */
export async function namedStore(
  blobName: string,
  dirEnv: string,
  subdir: string,
): Promise<ListingStore | null> {
  const dir = process.env[dirEnv];
  if (blobsAvailable() || process.env.NETLIFY || process.env.SITE_ID) {
    try {
      return await blobStore(blobName);
    } catch (err) {
      // getStore() throws when the Blobs context is missing. Said once in the
      // function log, where whoever runs the site will look.
      console.error(`[devstation] Netlify Blobs unavailable for ${blobName}:`, err);
      if (!dir) return null;
    }
  }
  if (dir) return diskStore(dir);
  if (serverless()) return null;
  return diskStore(join(process.cwd(), ".data", subdir));
}

/** The store for this server, or null when none can keep files safely. */
export function listingStore(): Promise<ListingStore | null> {
  return namedStore(BLOB_STORE, "LISTINGS_DIR", "listings");
}
