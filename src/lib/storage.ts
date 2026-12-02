// localStorage persistence so deployments and inspection history survive a
// page refresh. SSR-safe: every access is guarded for the absence of `window`.

const KEYS = {
  projects: "devstation-projects-v1",
  inspections: "devstation-inspections-v1",
  searches: "devstation-explorer-searches-v1",
} as const;

/** A recent explorer search the user ran (address, tx, or block), persisted so
 *  the SearchBar can offer it again on focus: Etherscan-style. For addresses we
 *  remember the resolved name (contract/token) once the detail page loads it. */
export interface SearchEntry {
  /** The raw query: an address, a tx hash, or a block number. */
  query: string;
  /** "address" | "tx" | "block": drives the icon and the link target. */
  kind: "address" | "tx" | "block";
  /** Network the search ran on ("testnet" | "mainnet"). */
  network: string;
  /** Resolved label for an address/contract (e.g. token name), when known. */
  name?: string;
  /** Whether the address is a contract (shows a code icon). */
  isContract?: boolean;
  /** When it was last searched (epoch ms), for ordering. */
  ts: number;
}

const MAX_SEARCHES = 12;

export interface StoredProject {
  id: string;
  name: string;
  templateId: string;
  templateName: string;
  address: string;
  txHash: string;
  blockNumber: number;
  deployedAt: number;
  /** DEPLOYED until the explorer confirms the source; VERIFIED only then. */
  status: "DEPLOYED" | "VERIFIED" | "PENDING" | "FAILED";
  constructorArgs: Record<string, string>;
  chainId?: number;
  imageUrl?: string;
  /** Compiled ABI, stored so the Projects page can offer contract interaction. */
  abi?: unknown[];
  /** Lowercased wallet address that deployed this, so Projects can scope to the
   *  connected wallet. Absent on legacy records (pre-per-wallet). */
  deployer?: string;
  // ── Source-verification metadata, stored so the Projects page can (re)verify
  //    a deployment later via the robust standard-input path. Absent on legacy
  //    records, which fall back to the manual "paste source" flow. ──
  /** Exact solc standard-JSON the contract was compiled with. */
  standardJsonInput?: string;
  /** Fully-qualified contract name "File.sol:Name". */
  qualifiedName?: string;
  /** solc version used (e.g. "0.8.20"). */
  compilerVersion?: string;
  /** ABI-encoded constructor args (0x, no selector), for explicit verification. */
  constructorArgsEncoded?: string;
  /** Set when this deployment's ProjectRegistry record was confirmed on chain
   *  from this browser, so Projects stops offering to register it again
   *  before the explorer has indexed the transaction. */
  registeredOnChain?: boolean;
  /** Internal to storage: `abi` and `standardJsonInput` are kept under their
   *  own key (see saveProjects). */
  hasBlob?: boolean;
}

function hasWindow() {
  return typeof window !== "undefined" && typeof localStorage !== "undefined";
}

function read<T>(key: string, fallback: T): T {
  if (!hasWindow()) return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** True when the value was stored. */
function write(key: string, value: unknown): boolean {
  if (!hasWindow()) return false;
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    /* storage full or unavailable */
    return false;
  }
}

/** Project images are data URLs of up to 1.5MB each, and localStorage holds
 *  about 5MB, so a few of them used to fill it. When that happened the whole
 *  project list failed to save, silently, and the history was lost. The list
 *  itself is the record that matters: images are dropped, newest kept first,
 *  until it fits. */
function withoutImages(projects: StoredProject[], keep: number): StoredProject[] {
  return projects.map((p, i) =>
    i < keep || !p.imageUrl?.startsWith("data:") ? p : { ...p, imageUrl: undefined },
  );
}

// The bulky parts of a project (its ABI and the solc standard-JSON input it
// was compiled from, together often 50-500 KB) are kept out of the list, one
// key per project. The list stays small and always saves; a full browser
// store costs the oldest projects their "verify again"/"interact" data, never
// the record that they were deployed. Older lists with these fields inline
// still load as they are and are moved out on the next save.
const BLOB_PREFIX = "devstation-project-blob-v1:";
/** Newest projects whose bulky data is kept when space runs out. */
const BLOBS_KEPT_WHEN_FULL = 10;

interface ProjectBlob {
  abi?: unknown[];
  standardJsonInput?: string;
}

/** The standard JSON with whitespace removed: compilers emit it pretty-printed. */
function compactJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text));
  } catch {
    return text;
  }
}

function blobKey(id: string): string {
  return BLOB_PREFIX + id;
}

/** The list entry without its bulky fields, flagged when they live apart. */
function splitProject(p: StoredProject): { entry: StoredProject; blob: ProjectBlob | null } {
  const { abi, standardJsonInput, ...rest } = p;
  if (!abi && !standardJsonInput) return { entry: p, blob: null };
  return {
    entry: { ...rest, hasBlob: true },
    blob: {
      abi,
      standardJsonInput: standardJsonInput ? compactJson(standardJsonInput) : undefined,
    },
  };
}

/** Stores a project's bulky data; skips the write when it is unchanged, since
 *  every save passes the whole list. True when it is stored. */
function writeBlob(id: string, blob: ProjectBlob): boolean {
  if (!hasWindow()) return false;
  const text = JSON.stringify(blob);
  try {
    if (localStorage.getItem(blobKey(id)) === text) return true;
    localStorage.setItem(blobKey(id), text);
    return true;
  } catch {
    return false;
  }
}

function removeBlob(id: string) {
  if (hasWindow()) localStorage.removeItem(blobKey(id));
}

export const storage = {
  loadProjects(): StoredProject[] {
    const list = read<StoredProject[]>(KEYS.projects, []);
    return list.map((p) => {
      if (!p.hasBlob) return p;
      const blob = read<ProjectBlob | null>(blobKey(p.id), null);
      return blob ? { ...p, ...blob } : p;
    });
  },
  /** False when even the image-free list could not be stored. */
  saveProjects(projects: StoredProject[]): boolean {
    const split = projects.map(splitProject);
    const entries = split.map((s) => s.entry);

    // Bulky data of projects no longer in the list, freed first.
    if (hasWindow()) {
      const listed = new Set(projects.map((p) => blobKey(p.id)));
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key?.startsWith(BLOB_PREFIX) && !listed.has(key)) localStorage.removeItem(key);
      }
    }

    // The list first, so it always gets the space it needs.
    const saveList = (list: StoredProject[]) => {
      if (write(KEYS.projects, list)) return true;
      for (let keep = Math.min(list.length, 3); keep >= 0; keep--) {
        if (write(KEYS.projects, withoutImages(list, keep))) return true;
      }
      return false;
    };
    if (!saveList(entries)) {
      console.warn("[devstation] Could not save the project list: browser storage is full.");
      return false;
    }

    // Then the bulky data, newest project first.
    let full = false;
    let lost = false;
    split.forEach(({ blob }, i) => {
      if (!blob) return;
      const id = projects[i].id;
      let stored = !(full && i >= BLOBS_KEPT_WHEN_FULL) && writeBlob(id, blob);
      if (!stored && !full) {
        // Out of space: drop the bulky data of every project past the newest
        // few, then try once more.
        full = true;
        for (const old of projects.slice(Math.max(i + 1, BLOBS_KEPT_WHEN_FULL))) {
          removeBlob(old.id);
        }
        stored = writeBlob(id, blob);
      }
      if (!stored) {
        removeBlob(id);
        entries[i] = { ...entries[i], hasBlob: undefined };
        lost = true;
      }
    });
    // Smaller than what was just written, so it fits.
    if (lost) saveList(entries);
    return true;
  },
  clearProjects() {
    if (!hasWindow()) return;
    for (const p of read<StoredProject[]>(KEYS.projects, [])) removeBlob(p.id);
    localStorage.removeItem(KEYS.projects);
  },

  loadInspections(): string[] {
    return read<string[]>(KEYS.inspections, []);
  },
  addInspection(txHash: string) {
    const existing = this.loadInspections().filter((h) => h !== txHash);
    write(KEYS.inspections, [txHash, ...existing].slice(0, 20));
  },
  clearInspections() {
    if (hasWindow()) localStorage.removeItem(KEYS.inspections);
  },

  loadSearches(): SearchEntry[] {
    return read<SearchEntry[]>(KEYS.searches, []);
  },
  // Record a search, de-duped per (network, query). Newest first, capped.
  addSearch(entry: Omit<SearchEntry, "ts">) {
    const q = entry.query.trim();
    if (!q) return;
    const key = `${entry.network}:${q.toLowerCase()}`;
    const existing = this.loadSearches().filter(
      (s) => `${s.network}:${s.query.toLowerCase()}` !== key,
    );
    write(
      KEYS.searches,
      [{ ...entry, query: q, ts: Date.now() }, ...existing].slice(0, MAX_SEARCHES),
    );
  },
  // Attach/refresh the resolved name + contract flag for an address search,
  // once the address detail page has loaded it.
  updateSearchName(network: string, query: string, name: string | undefined, isContract?: boolean) {
    const key = `${network}:${query.toLowerCase()}`;
    const list = this.loadSearches();
    let changed = false;
    for (const s of list) {
      if (`${s.network}:${s.query.toLowerCase()}` === key) {
        if (name && s.name !== name) {
          s.name = name;
          changed = true;
        }
        if (isContract != null && s.isContract !== isContract) {
          s.isContract = isContract;
          changed = true;
        }
      }
    }
    if (changed) write(KEYS.searches, list);
  },
  clearSearches() {
    if (hasWindow()) localStorage.removeItem(KEYS.searches);
  },
};
