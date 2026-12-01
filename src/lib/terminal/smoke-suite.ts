import type { TestSuite } from "@/lib/testing/types";

// `test` in the editor terminal: deploy the contract in an in-browser EVM and
// call every read function that takes no input. A quick "does it construct,
// and do its getters answer" check for any contract, with no test file to
// write. Constructor arguments come from the command line, or a sensible
// default per type: the test account for an address, 1 for a number.

type AbiParam = { name?: string; type: string };
type AbiItem = {
  type?: string;
  name?: string;
  inputs?: AbiParam[];
  stateMutability?: string;
};

export function defaultFor(type: string): unknown | undefined {
  if (type.endsWith("]")) return [];
  if (type === "address") return "$OWNER";
  if (/^u?int\d*$/.test(type)) return "1";
  if (type === "bool") return false;
  if (type === "string") return "test";
  const bytes = /^bytes(\d+)$/.exec(type);
  if (bytes) return `0x${"00".repeat(Number(bytes[1]))}`;
  if (type === "bytes") return "0x";
  return undefined; // tuples and the like: needs the caller's value
}

/** Placeholder call when a contract has no read functions: the suite schema
 *  needs one test; the terminal reports only whether it deployed. */
export const DEPLOY_ONLY = "__deploy_only__";

export interface SmokePlan {
  suite?: TestSuite;
  /** Constructor arguments as used, for the log. */
  args: unknown[];
  error?: string;
}

/** `given`: constructor arguments typed after the contract name, in order. */
export function smokeSuite(abi: unknown[], given: string[]): SmokePlan {
  const items = abi as AbiItem[];
  const ctor = items.find((x) => x.type === "constructor")?.inputs ?? [];
  const args: unknown[] = [];
  for (let i = 0; i < ctor.length; i++) {
    const p = ctor[i];
    if (given[i] !== undefined) {
      args.push(p.type.endsWith("]") ? given[i].split(",").filter(Boolean) : given[i]);
      continue;
    }
    const d = defaultFor(p.type);
    if (d === undefined) {
      return {
        args,
        error: `Constructor argument ${p.name || i + 1} (${p.type}) has no default: give it after the contract name.`,
      };
    }
    args.push(d);
  }
  const reads = items.filter(
    (x) =>
      x.type === "function" &&
      (x.stateMutability === "view" || x.stateMutability === "pure") &&
      (x.inputs?.length ?? 0) === 0 &&
      x.name,
  );
  const tests = reads.map((x) => ({
    name: `${x.name}()`,
    call: x.name!,
    args: [],
    expect: { reverts: false as const },
  }));
  if (tests.length === 0) {
    // Still worth running: it proves the constructor does not revert.
    tests.push({ name: "deploys", call: DEPLOY_ONLY, args: [], expect: { reverts: false } });
  }
  return { args, suite: { deploy: [], deployArgs: args as TestSuite["deployArgs"], tests } };
}
