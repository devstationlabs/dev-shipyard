// Reading Remix's compilation result, for the QIE plugin.
//
// Remix hands a plugin the compiler's output and the source files
// (solidity.getCompilationResult / compilationFinished), but not the exact
// standard-JSON input it compiled. Verification needs that input: the
// explorer recompiles it and must get byte-identical bytecode. solc's metadata
// for each contract records everything that shapes the bytecode (compiler
// version, optimizer, EVM version, via-IR, remappings, libraries, the
// metadata hash setting), so together with the sources it rebuilds the input
// exactly. Pure, so it is tested against real solc output.

export interface RemixSources {
  [file: string]: { content: string };
}

export interface RemixCompilation {
  data: {
    contracts?: Record<
      string,
      Record<
        string,
        {
          abi?: unknown[];
          metadata?: string;
          evm?: { bytecode?: { object?: string } };
        }
      >
    >;
    errors?: Array<{ severity?: string; formattedMessage?: string; message?: string }>;
  } | null;
  source: { sources?: RemixSources; target?: string | null } | null | undefined;
}

export interface DeployableContract {
  /** "contracts/Token.sol:Token", as the explorer wants it. */
  id: string;
  file: string;
  name: string;
  abi: unknown[];
  bytecode: `0x${string}`;
  metadata: SolcMetadata;
}

export interface SolcMetadata {
  compiler: { version: string };
  language: string;
  settings: {
    compilationTarget?: Record<string, string>;
    evmVersion?: string;
    libraries?: Record<string, string>;
    metadata?: { bytecodeHash?: string; useLiteralContent?: boolean; appendCBOR?: boolean };
    optimizer?: { enabled?: boolean; runs?: number; details?: unknown };
    remappings?: string[];
    viaIR?: boolean;
  };
  sources: Record<string, { keccak256?: string; content?: string; urls?: string[] }>;
}

/** Contracts with bytecode (not interfaces or abstract contracts), the
 *  compile target's first. */
export function deployableContracts(
  result: RemixCompilation | null | undefined,
): DeployableContract[] {
  const out: DeployableContract[] = [];
  const target = result?.source?.target ?? null;
  for (const [file, byName] of Object.entries(result?.data?.contracts ?? {})) {
    for (const [name, c] of Object.entries(byName)) {
      const object = c.evm?.bytecode?.object ?? "";
      if (!object || !c.metadata) continue;
      let metadata: SolcMetadata;
      try {
        metadata = JSON.parse(c.metadata) as SolcMetadata;
      } catch {
        continue;
      }
      out.push({
        id: `${file}:${name}`,
        file,
        name,
        abi: c.abi ?? [],
        bytecode: (object.startsWith("0x") ? object : `0x${object}`) as `0x${string}`,
        metadata,
      });
    }
  }
  return out.sort((a, b) => Number(b.file === target) - Number(a.file === target));
}

/** Errors (not warnings) from the compilation, as one line each. */
export function compileErrors(result: RemixCompilation | null | undefined): string[] {
  return (result?.data?.errors ?? [])
    .filter((e) => e.severity === "error")
    .map((e) => (e.formattedMessage ?? e.message ?? "").trim())
    .filter(Boolean);
}

/** The compiler version solc reports, short: "0.8.20" from "0.8.20+commit.a1b79de6". */
export function shortVersion(metadata: SolcMetadata): string {
  return metadata.compiler.version.split("+")[0];
}

/**
 * The standard-JSON input that reproduces this contract's bytecode: the
 * settings from its metadata and the sources it was built from. Throws when a
 * source the metadata names is missing (an import Remix did not report).
 */
export function standardInputFor(contract: DeployableContract, sources: RemixSources): string {
  const m = contract.metadata;
  const files: Record<string, { content: string }> = {};
  for (const file of Object.keys(m.sources)) {
    const content = m.sources[file].content ?? sources[file]?.content;
    if (content === undefined) throw new Error(`The source of ${file} is not available.`);
    files[file] = { content };
  }
  const s = m.settings;
  const settings: Record<string, unknown> = {
    optimizer: s.optimizer ?? { enabled: false, runs: 200 },
    outputSelection: { "*": { "*": ["abi", "evm.bytecode", "evm.deployedBytecode", "metadata"] } },
  };
  if (s.evmVersion) settings.evmVersion = s.evmVersion;
  if (s.viaIR) settings.viaIR = true;
  if (s.remappings?.length) settings.remappings = s.remappings;
  if (s.metadata) settings.metadata = s.metadata;
  if (s.libraries && Object.keys(s.libraries).length) {
    // Metadata lists libraries as "file:Name" -> address; the input wants
    // { file: { Name: address } }.
    const libs: Record<string, Record<string, string>> = {};
    for (const [key, address] of Object.entries(s.libraries)) {
      const i = key.lastIndexOf(":");
      const file = i >= 0 ? key.slice(0, i) : "";
      const name = i >= 0 ? key.slice(i + 1) : key;
      (libs[file] ??= {})[name] = address;
    }
    settings.libraries = libs;
  }
  return JSON.stringify({ language: m.language || "Solidity", sources: files, settings });
}
