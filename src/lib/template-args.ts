import type { ConstructorArg } from "@/lib/data/templates";
import { tryParseArgs, type ParseArgsResult } from "@/lib/abiArgParser";

// Map a template's declared args + the user's form values to real,
// abi-encodable constructor arguments (in declaration order), or to one error
// per bad field. Delegates to the shared ABI parser so the wizard gets the same
// validation as the editor: empty numbers, bad addresses and out-of-range
// values are rejected instead of being coerced into something that deploys.
const TEMPLATE_ABI_TYPE: Record<ConstructorArg["type"], string> = {
  string: "string",
  uint: "uint256",
  address: "address",
  bool: "bool",
  "address[]": "address[]",
  "uint[]": "uint256[]",
};

export function parseTemplateArgs(
  defs: ConstructorArg[],
  values: Record<string, string>,
): ParseArgsResult {
  const cleaned: Record<string, string> = {};
  for (const a of defs) {
    let raw = (values[a.name] ?? "").trim();
    // The bool toggle starts unset; unset means off.
    if (a.type === "bool" && raw === "") raw = "false";
    if (raw === "" && a.emptyMeans !== undefined) raw = a.emptyMeans;
    // The list editor keeps a blank row for the next entry: drop blanks rather
    // than report "item 3: enter an address" for a row nobody filled in.
    if (a.type.endsWith("[]")) {
      raw = raw
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean)
        .join(",");
    }
    cleaned[a.name] = raw;
  }
  return tryParseArgs(
    defs.map((a) => ({ name: a.name, type: TEMPLATE_ABI_TYPE[a.type] })),
    cleaned,
  );
}
