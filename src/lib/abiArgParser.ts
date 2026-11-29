// Convert string inputs from the contract-interaction UI into the JS types
// viem/wagmi expect for each Solidity ABI type.
//
// Every branch VALIDATES rather than coerces. A deploy is irreversible, so a
// blank number silently becoming 0, a typo'd address, or a bytes32 quietly
// truncated would put a broken contract on-chain with nothing to show why.
// Throwing a plain-English message instead lets the form show it next to the
// field and refuse to submit.

import { isAddress, isHex } from "viem";

export interface AbiArgInput {
  name?: string;
  type: string;
  /** Present on tuple types (straight from the ABI). */
  components?: readonly AbiArgInput[];
}

// `T[]`, `T[3]`, `T[3][]`… The LAST bracket group is the outer dimension:
// `uint256[3][2]` is two `uint256[3]`s.
const ARRAY_RE = /^(.*)\[(\d*)\]$/;
const INT_RE = /^(u?)int(\d*)$/;
const FIXED_BYTES_RE = /^bytes(\d+)$/;

/** Turn one element of a parsed JSON value back into the string form parseArg
 *  takes. JSON numbers past 2^53 have already lost precision by the time
 *  JSON.parse hands them over, so refuse them instead of encoding a wrong value. */
function elementToString(el: unknown): string {
  if (typeof el === "string") return el;
  if (typeof el === "number" && !Number.isSafeInteger(el) && Number.isInteger(el)) {
    throw new Error(`${el} is too large for a JSON number: wrap it in quotes`);
  }
  return JSON.stringify(el);
}

function parseList(v: string, inner: string, components?: readonly AbiArgInput[]): unknown[] {
  let items: unknown[] | null = null;
  if (v.startsWith("[")) {
    try {
      const parsed = JSON.parse(v) as unknown;
      if (Array.isArray(parsed)) items = parsed;
    } catch {
      /* fall through to comma-separated */
    }
    if (!items) throw new Error("Not a valid JSON array");
  }
  if (!items) {
    // Comma-separated convenience form only makes sense for flat lists of
    // scalars: a nested array or tuple needs JSON to be unambiguous.
    if (ARRAY_RE.test(inner) || inner.startsWith("tuple")) {
      throw new Error("Enter a JSON array, e.g. [[1,2],[3,4]]");
    }
    items = v === "" ? [] : v.split(",");
  }
  return items.map((el, i) => {
    try {
      return parseArg(elementToString(el), inner, components);
    } catch (e) {
      throw new Error(`item ${i + 1}: ${e instanceof Error ? e.message : String(e)}`);
    }
  });
}

function parseTuple(v: string, components: readonly AbiArgInput[]): unknown[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(v);
  } catch {
    throw new Error("Enter the struct as a JSON array or object");
  }
  return components.map((c, i) => {
    const key = c.name || `field ${i + 1}`;
    let raw: unknown;
    if (Array.isArray(parsed)) raw = parsed[i];
    else if (parsed && typeof parsed === "object")
      raw = (parsed as Record<string, unknown>)[c.name ?? ""];
    else throw new Error("Enter the struct as a JSON array or object");
    if (raw === undefined) throw new Error(`${key}: missing`);
    try {
      return parseArg(elementToString(raw), c.type, c.components);
    } catch (e) {
      throw new Error(`${key}: ${e instanceof Error ? e.message : String(e)}`);
    }
  });
}

export function parseArg(
  value: string,
  type: string,
  components?: readonly AbiArgInput[],
): unknown {
  const v = value.trim();

  // MUST come before the uint/int prefix check below: "uint256[]" and
  // "int128[]" both start with "uint"/"int" too, so checking array-ness
  // first is the only way a numeric array doesn't get routed into
  // BigInt(v), which throws on anything but a single plain number.
  const arr = ARRAY_RE.exec(type);
  if (arr) {
    const [, inner, len] = arr;
    const items = parseList(v, inner, components);
    if (len !== "" && items.length !== Number(len)) {
      throw new Error(`Expected exactly ${len} items, got ${items.length}`);
    }
    return items;
  }

  if (type === "tuple" || type.startsWith("tuple(")) {
    if (!components) throw new Error("Struct arguments need their ABI components");
    return parseTuple(v, components);
  }

  if (type === "address") {
    if (!v) throw new Error("Enter an address");
    // isAddress also rejects a mixed-case address whose checksum is wrong,
    // which is exactly the typo it exists to catch.
    // A single-case address carries no checksum to check, so all-lowercase
    // and ALL-UPPERCASE hex are both fine; only mixed case is checked.
    const body = v.slice(2);
    const singleCase = body === body.toLowerCase() || body === body.toUpperCase();
    if (!/^0x[0-9a-fA-F]{40}$/.test(v) || (!singleCase && !isAddress(v))) {
      throw new Error(`"${v}" is not a valid address`);
    }
    return v as `0x${string}`;
  }

  const int = INT_RE.exec(type);
  if (int) {
    if (!v) throw new Error("Enter a number");
    let n: bigint;
    try {
      n = BigInt(v);
    } catch {
      throw new Error(`"${v}" is not a whole number`);
    }
    const unsigned = int[1] === "u";
    const bits = BigInt(int[2] || "256");
    const min = unsigned ? 0n : -(1n << (bits - 1n));
    const max = unsigned ? (1n << bits) - 1n : (1n << (bits - 1n)) - 1n;
    if (n < min || n > max) {
      throw new Error(
        unsigned && n < 0n ? "Must not be negative" : `Out of range for ${type} (${min} to ${max})`,
      );
    }
    return n;
  }

  if (type === "bool") {
    const lower = v.toLowerCase();
    // The editor's toggles start unset, which reads as off.
    if (lower === "") return false;
    if (lower === "true") return true;
    if (lower === "false") return false;
    throw new Error('Enter "true" or "false"');
  }

  const fixed = FIXED_BYTES_RE.exec(type);
  if (fixed) {
    const size = Number(fixed[1]);
    if (v.startsWith("0x") || v.startsWith("0X")) {
      if (!isHex(v, { strict: true })) throw new Error(`"${v}" is not valid hex`);
      const got = (v.length - 2) / 2;
      if (got !== size)
        throw new Error(`Expected ${size} bytes (${size * 2} hex digits), got ${got}`);
      return v as `0x${string}`;
    }
    // Convenience kept for bytes32 only: encode a short string right-padded.
    // Anything that doesn't fit is an error, never a silent truncation.
    if (size === 32) {
      const bytes = new TextEncoder().encode(v);
      if (bytes.length > 32) throw new Error(`Text is ${bytes.length} bytes; bytes32 holds 32`);
      const padded = new Uint8Array(32);
      padded.set(bytes);
      return ("0x" +
        Array.from(padded)
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("")) as `0x${string}`;
    }
    throw new Error(`Enter ${size} bytes as 0x-prefixed hex`);
  }

  if (type === "bytes") {
    if (!v) return "0x";
    if (!isHex(v, { strict: true }) || (v.length - 2) % 2 !== 0) {
      throw new Error(`"${v}" is not valid 0x-prefixed hex`);
    }
    return v as `0x${string}`;
  }

  return v; // string and anything else
}

/** Parse every input, labelling a failure with the argument it came from.
 *  Throws on the first bad argument; use tryParseArgs to collect all of them. */
export function parseArgs(
  inputs: ReadonlyArray<AbiArgInput>,
  values: Record<string, string>,
): unknown[] {
  const res = tryParseArgs(inputs, values);
  if (res.ok) return res.args;
  const [key, msg] = Object.entries(res.errors)[0];
  throw new Error(`${key}: ${msg}`);
}

export type ParseArgsResult =
  | { ok: true; args: unknown[] }
  | { ok: false; errors: Record<string, string> };

/** Like parseArgs, but returns every argument's error keyed by its form key
 *  (`name`, or `arg{i}` for an unnamed parameter) so a form can show each one
 *  next to its field. */
export function tryParseArgs(
  inputs: ReadonlyArray<AbiArgInput>,
  values: Record<string, string>,
): ParseArgsResult {
  const args: unknown[] = [];
  const errors: Record<string, string> = {};
  inputs.forEach((input, i) => {
    const key = input.name || `arg${i}`;
    try {
      args.push(parseArg(values[key] ?? "", input.type, input.components));
    } catch (e) {
      errors[key] = e instanceof Error ? e.message : String(e);
    }
  });
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, args };
}
