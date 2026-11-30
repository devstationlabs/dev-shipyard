// Locked marketplace files on the runner's own disk.
//
// The logic (creator-only uploads, hash checks, access from the chain) lives
// in src/lib/marketplace/listing-files.ts and is shared with the console,
// which now keeps listing files itself. This keeps the runner's /listings
// endpoint working for self-hosted setups, with its files under its state
// directory.

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  readListingFiles as readShared,
  rpcListingChain,
  storeListingFiles as storeShared,
  type ListingChain,
  type ListingResult,
  type ListingStore,
} from "../../../src/lib/marketplace/listing-files";

export { rpcListingChain };
export type {
  ListingChain,
  ListingFacts,
  ListingResult,
} from "../../../src/lib/marketplace/listing-files";

/** Under the service's StateDirectory: the unit mounts /root read-only. */
export function listingsDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.LISTINGS_DIR ?? join(env.STATE_DIRECTORY ?? "/var/lib/devstation-runner", "listings");
}

function fsStore(root: string): ListingStore {
  return {
    async read(key) {
      const path = join(root, key);
      return existsSync(path) ? readFileSync(path, "utf8") : null;
    },
    async write(key, value) {
      const path = join(root, key);
      mkdirSync(dirname(path), { recursive: true });
      // Written aside and renamed, so a crash mid-write never leaves a buyer a
      // truncated bundle. Unique per write, so two concurrent uploads of the
      // same listing cannot rename each other's half-written file into place.
      const temporary = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
      try {
        writeFileSync(temporary, value);
        renameSync(temporary, path);
      } catch (err) {
        rmSync(temporary, { force: true });
        throw err;
      }
    },
  };
}

export function storeListingFiles(input: {
  chain: ListingChain;
  chainId: number;
  id: number;
  owner: string;
  files: unknown;
  root?: string;
}): Promise<ListingResult> {
  return storeShared({ ...input, store: fsStore(input.root ?? listingsDir()) });
}

export function readListingFiles(input: {
  chain: ListingChain;
  chainId: number;
  id: number;
  wallet: string;
  root?: string;
}): Promise<ListingResult> {
  return readShared({ ...input, store: fsStore(input.root ?? listingsDir()) });
}
