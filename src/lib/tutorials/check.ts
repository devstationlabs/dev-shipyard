import type { StepCheck } from "./types";

// Whether code meets a step's check, read from the compiler's output: the
// contract exists and has the functions and events the step asked for. The
// ABI is what the deployed contract will actually expose, so this cannot be
// fooled by a comment or a misspelt name, and it does not care how the
// learner wrote it.

export interface CheckItem {
  label: string;
  ok: boolean;
}

export interface CompiledLike {
  status: "success" | "error";
  contracts: Record<string, { abi: unknown[] }>;
  errors: Array<{ formattedMessage?: string; message?: string }>;
}

type AbiItem = { type?: string; name?: string };

export function checkCompile(
  check: Extract<StepCheck, { kind: "compile" }> | { kind: "deploy"; contract: string },
  result: CompiledLike | null,
): CheckItem[] {
  if (!result) return [{ label: "Compile the code", ok: false }];
  const items: CheckItem[] = [
    { label: "Compiles without errors", ok: result.status === "success" },
  ];
  if (result.status !== "success") return items;
  const abi = (result.contracts[check.contract]?.abi ?? null) as AbiItem[] | null;
  items.push({ label: `Has a contract named ${check.contract}`, ok: !!abi });
  if (!abi || check.kind !== "compile") return items;
  const has = (type: string, name: string) => abi.some((x) => x.type === type && x.name === name);
  for (const f of check.functions ?? [])
    items.push({ label: `Has ${f}()`, ok: has("function", f) });
  for (const e of check.events ?? []) items.push({ label: `Emits ${e}`, ok: has("event", e) });
  return items;
}

export const allPass = (items: CheckItem[]) => items.length > 0 && items.every((i) => i.ok);
