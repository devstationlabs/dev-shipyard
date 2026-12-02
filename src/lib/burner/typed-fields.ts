// The fields of EIP-712 typed data, read the way a signature reads them.
//
// A signature covers exactly the fields `types` defines, reached from the
// primary type, and nothing else. Showing the keys of `message` instead let a
// request bury the fields that matter under junk keys the signature ignores
// (a Permit2 details block pushed past a 16-row cut-off). So the approval
// screen shows these rows, every one, in full; and a message carrying keys its
// types do not define is refused before anything is shown.

export interface TypedRow {
  /** Dotted path from the message: "details.amount", "items[0].token". */
  name: string;
  value: string;
}

export class TypedShapeError extends Error {}

type Types = Record<string, Array<{ name: string; type: string }>>;

const MAX_ROWS = 80;
const MAX_DEPTH = 8;
const MAX_VALUE = 4000;

function base(type: string): { name: string; array: boolean } {
  const m = /^(.*)\[\d*\]$/.exec(type);
  return m ? { name: m[1], array: true } : { name: type, array: false };
}

function show(v: unknown): string {
  const text = typeof v === "string" ? v : JSON.stringify(v);
  if (text === undefined) return String(v);
  if (text.length > MAX_VALUE) throw new TypedShapeError("A field is too long to show.");
  return text;
}

/** Every signed field as a row, or TypedShapeError when the message does not
 *  match its types (extra or missing keys, too deep, too many rows). */
export function typedRows(types: Types, primaryType: string, message: unknown): TypedRow[] {
  const rows: TypedRow[] = [];
  const walk = (typeName: string, value: unknown, path: string, depth: number) => {
    if (depth > MAX_DEPTH) throw new TypedShapeError("The typed data is nested too deeply.");
    const { name, array } = base(typeName);
    if (array) {
      if (!Array.isArray(value))
        throw new TypedShapeError(`${path || "message"} should be a list.`);
      value.forEach((item, i) => walk(name, item, `${path}[${i}]`, depth + 1));
      return;
    }
    const struct = types[name];
    if (struct) {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new TypedShapeError(`${path || "message"} should be an object.`);
      }
      const obj = value as Record<string, unknown>;
      const defined = new Set(struct.map((f) => f.name));
      const extra = Object.keys(obj).filter((k) => !defined.has(k));
      if (extra.length) {
        throw new TypedShapeError(
          `The message has fields its type does not define (${extra.slice(0, 3).join(", ")}): they would not be signed.`,
        );
      }
      for (const f of struct) {
        if (!(f.name in obj)) throw new TypedShapeError(`The message is missing ${f.name}.`);
        walk(f.type, obj[f.name], path ? `${path}.${f.name}` : f.name, depth + 1);
      }
      return;
    }
    rows.push({ name: path, value: show(value) });
    if (rows.length > MAX_ROWS)
      throw new TypedShapeError("The typed data has too many fields to review.");
  };
  if (!types[primaryType]) throw new TypedShapeError(`No type ${primaryType} is defined.`);
  walk(primaryType, message, "", 0);
  return rows;
}

/** Typed data that can hand over tokens, orders or execution rights. */
const RISKY_TYPE =
  /permit|order|approv|delegat|allowance|authoriz|transfer|forward|safetx|metatx|withdraw|execut|call|relay|intent|swap/i;
const RISKY_FIELD = /(^|\.)(spender|operator|to|recipient|taker|delegatee)$/i;

export function typedIsRisky(types: Types, primaryType: string, rows: TypedRow[]): boolean {
  return (
    RISKY_TYPE.test(primaryType) ||
    Object.keys(types).some((t) => t !== "EIP712Domain" && RISKY_TYPE.test(t)) ||
    rows.some((r) => RISKY_FIELD.test(r.name.replace(/\[\d+\]/g, "")))
  );
}
