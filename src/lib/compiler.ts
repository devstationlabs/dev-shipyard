// Thin main-thread wrapper around the solc Web Worker. Call compile() with
// Solidity sources and get back typed ABI + bytecode + errors/warnings.

export interface CompileError {
  severity: "error" | "warning";
  message: string;
  formattedMessage: string;
  sourceLocation?: { file: string; start: number; end: number };
}

export interface ResolvedImport {
  path: string;
  via: "cdn";
}

export interface CompileOutput {
  status: "success" | "error";
  contracts: Record<
    string,
    {
      abi: unknown[];
      bytecode: `0x${string}`;
      deployedBytecode: `0x${string}`;
      /** Fully-qualified "File.sol:Name": what Blockscout standard-input
       *  verification expects as the contract_name. */
      qualifiedName: string;
    }
  >;
  errors: CompileError[];
  warnings: CompileError[];
  /** External imports (e.g. OpenZeppelin) resolved before compiling. */
  resolvedImports: ResolvedImport[];
  /** Import paths that could not be resolved. */
  importErrors: string[];
  /** The exact solc standard-JSON input string the worker compiled, byte for
   *  byte. Reused verbatim for standard-input source verification so the
   *  explorer reproduces identical bytecode (metadata hash included). */
  standardJsonInput: string;
  timeMs: number;
}

type RawContracts = Record<
  string,
  Record<
    string,
    {
      abi?: unknown[];
      evm: { bytecode: { object: string }; deployedBytecode: { object: string } };
    }
  >
>;

/** solc's per-file contracts, keyed for the app by contract name.
 *
 *  Two files can each define a contract with the same name (a Token in your
 *  file and a Token in an import). Keyed by name alone, the second silently
 *  replaced the first, and Deploy could send the wrong one. A name defined
 *  once keeps its plain key; a name defined more than once keeps the plain
 *  key only for the main file's contract, and every other gets its
 *  qualified "File.sol:Name" key. */
export function collectContracts(
  raw: RawContracts | undefined,
  mainFile: string,
): CompileOutput["contracts"] {
  const contracts: CompileOutput["contracts"] = {};
  if (!raw) return contracts;
  const count = new Map<string, number>();
  for (const fileContracts of Object.values(raw)) {
    for (const name of Object.keys(fileContracts)) count.set(name, (count.get(name) ?? 0) + 1);
  }
  for (const [file, fileContracts] of Object.entries(raw)) {
    for (const [name, data] of Object.entries(fileContracts)) {
      const qualifiedName = `${file}:${name}`;
      const unique = count.get(name) === 1;
      const key = unique || file === mainFile ? name : qualifiedName;
      contracts[key] = {
        abi: data.abi ?? [],
        bytecode: `0x${data.evm.bytecode.object}`,
        deployedBytecode: `0x${data.evm.deployedBytecode.object}`,
        qualifiedName,
      };
    }
  }
  return contracts;
}

interface CompileRequest {
  sources: Record<string, string>;
  version: string;
  mainFile: string;
  optimize?: boolean;
  optimizerRuns?: number;
  /** Target EVM version. Defaults to DEFAULT_EVM_VERSION: see the note there
   *  for why leaving this to solc's default is not safe on QIE. */
  evmVersion?: string;
}

// QIE's EVM does not implement MCOPY (0x5e). solc >= 0.8.25 emits it by
// default (its default evmVersion moved to "cancun"), and any contract that
// does will revert on QIE the moment it hits that opcode: typically in a
// string-returning view, which is how ContractLabelRegistry.getLabel() ended
// up unusable in production. "shanghai" is the newest target that predates
// MCOPY, and bytecode built for it runs fine on cancun chains too, so pinning
// it is safe for every chain DevStation supports rather than only QIE.
// scripts/compile.ts pins the same value for the registry contracts.
export const DEFAULT_EVM_VERSION = "shanghai";

/** EVM targets, oldest first, with the first solc release that accepts each.
 *  Asking an older compiler for a newer target is not a warning, it is an
 *  "Invalid EVM version requested" error and no output, which is what every
 *  version below 0.8.20 in the picker produced while "shanghai" was sent
 *  unconditionally. */
const EVM_TARGETS: Array<[target: string, minSolc: string]> = [
  ["istanbul", "0.5.14"],
  ["berlin", "0.8.5"],
  ["london", "0.8.7"],
  ["paris", "0.8.18"],
  ["shanghai", "0.8.20"],
  ["cancun", "0.8.24"],
];

function compareSemver(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * The EVM target to actually send: the one asked for, or, when this solc
 * predates it, the newest one this solc knows. Every fallback is older than
 * shanghai, so it never introduces MCOPY either.
 */
export function evmVersionFor(
  solcVersion: string,
  requested: string = DEFAULT_EVM_VERSION,
): string {
  const version = solcVersion.replace(/^v/, "").split("+")[0];
  const wanted = EVM_TARGETS.findIndex(([target]) => target === requested);
  // An unknown target is passed through untouched for solc to judge.
  if (wanted === -1) return requested;
  for (let i = wanted; i >= 0; i--) {
    if (compareSemver(version, EVM_TARGETS[i][1]) >= 0) return EVM_TARGETS[i][0];
  }
  return EVM_TARGETS[0][0];
}

let nextId = 0;
let worker: Worker | null = null;
/** The solc version the current worker has loaded. */
let workerVersion: string | null = null;

/** A compile that has not answered in this long is treated as hung. Covers
 *  the first download of a compiler (several MB) on a slow connection. */
const COMPILE_TIMEOUT_MS = 180_000;

function resetWorker() {
  worker?.terminate();
  worker = null;
  workerVersion = null;
}

/**
 * A worker for this solc version.
 *
 * Switching versions gets a fresh worker. soljson registers a global Emscripten
 * `Module`, and importScripts-ing a second compiler into the same scope reuses
 * it, so the "new" version could silently be the old one half-replaced. A new
 * worker has a clean global scope. Compiles of the same version reuse it.
 */
function getWorker(version: string): Worker {
  if (worker && workerVersion !== version) resetWorker();
  if (!worker) {
    // CLASSIC worker (not module): solc's soljson bundle is loaded with
    // importScripts(), which is only available in classic workers. A module
    // worker throws "Module scripts don't support importScripts()".
    worker = new Worker(new URL("./compiler.worker.ts", import.meta.url), { type: "classic" });
    workerVersion = version;
  }
  return worker;
}

export function compile({
  sources,
  version,
  mainFile,
  optimize = false,
  optimizerRuns = 200,
  evmVersion = DEFAULT_EVM_VERSION,
}: CompileRequest): Promise<CompileOutput> {
  const id = ++nextId;
  const w = getWorker(version);

  return new Promise((resolve, reject) => {
    // A crashed worker or one that never answers used to leave the compile
    // promise pending forever, and the editor spinning with it.
    const fail = (message: string) => {
      clearTimeout(timer);
      w.removeEventListener("message", handler);
      w.removeEventListener("error", onError);
      // Only the worker this compile used. A compile superseded by a version
      // switch must not tear down the worker that replaced it.
      if (worker === w) resetWorker();
      else w.terminate();
      reject(new Error(message));
    };
    const onError = (event: ErrorEvent) =>
      fail(`The compiler stopped unexpectedly${event.message ? `: ${event.message}` : ""}.`);
    const timer = setTimeout(
      () => fail("The compiler did not answer in time. Check your connection and try again."),
      COMPILE_TIMEOUT_MS,
    );
    w.addEventListener("error", onError);
    const handler = (
      e: MessageEvent<{
        id: number;
        type: string;
        status?: string;
        output?: Record<string, unknown>;
        errors?: CompileError[];
        warnings?: CompileError[];
        resolvedImports?: ResolvedImport[];
        importErrors?: string[];
        standardJsonInput?: string;
        timeMs?: number;
        message?: string;
      }>,
    ) => {
      if (e.data.id !== id) return;
      clearTimeout(timer);
      w.removeEventListener("message", handler);
      w.removeEventListener("error", onError);

      if (e.data.type === "error") {
        reject(new Error(e.data.message ?? "Compile failed"));
        return;
      }
      if (e.data.type !== "compiled") {
        reject(new Error("Unexpected worker message"));
        return;
      }

      const output = e.data.output ?? {};
      const contracts = collectContracts(output.contracts as RawContracts | undefined, mainFile);

      resolve({
        status: (e.data.status as "success" | "error") ?? "error",
        contracts,
        errors: e.data.errors ?? [],
        warnings: e.data.warnings ?? [],
        resolvedImports: e.data.resolvedImports ?? [],
        importErrors: e.data.importErrors ?? [],
        standardJsonInput: e.data.standardJsonInput ?? "",
        timeMs: e.data.timeMs ?? 0,
      });
    };

    w.addEventListener("message", handler);
    w.postMessage({
      id,
      sources,
      version,
      mainFile,
      optimize,
      optimizerRuns,
      evmVersion: evmVersionFor(version, evmVersion),
    });
  });
}

// Versions known to be available on binaries.soliditylang.org. Keep sorted
// newest-first.
export const SOLC_VERSIONS = [
  "0.8.26",
  "0.8.25",
  "0.8.24",
  "0.8.23",
  "0.8.22",
  "0.8.21",
  "0.8.20",
  "0.8.19",
  "0.8.18",
  "0.8.17",
  "0.8.16",
  "0.8.15",
  "0.8.14",
  "0.8.13",
  "0.8.12",
  "0.8.11",
  "0.8.10",
  "0.8.9",
  "0.8.8",
  "0.8.7",
  "0.8.6",
  "0.8.4",
  "0.8.2",
  "0.8.0",
  "0.7.6",
  "0.7.5",
  "0.7.4",
  "0.7.3",
  "0.7.2",
  "0.7.1",
  "0.7.0",
] as const;

export const DEFAULT_SOLC_VERSION = "0.8.20";
