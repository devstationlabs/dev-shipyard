// Reading EVM bytecode for instructions QIE does not run.
//
// QIE has no MCOPY (opcode 0x5e). A contract compiled for cancun or later
// deploys there but reverts with "invalid opcode" as soon as it copies memory:
// exactly what happened to the testnet ProjectRegistry, whose getDeployments
// has never worked.

const MCOPY = 0x5e;
const PUSH1 = 0x60;
const PUSH32 = 0x7f;

/** Offsets of real MCOPY instructions, skipping PUSH immediates (data) and
 *  the CBOR metadata Solidity appends after the code. */
export function mcopyOffsets(bytecode: string): number[] {
  const hex = bytecode.replace(/^0x/, "");
  const bytes = Uint8Array.from(hex.match(/../g) ?? [], (b) => parseInt(b, 16));
  // The metadata's length is in the last 2 bytes.
  const metaLen = bytes.length >= 2 ? (bytes[bytes.length - 2] << 8) | bytes[bytes.length - 1] : 0;
  const end = metaLen + 2 <= bytes.length ? bytes.length - metaLen - 2 : bytes.length;
  const found: number[] = [];
  for (let i = 0; i < end; i++) {
    const op = bytes[i];
    if (op >= PUSH1 && op <= PUSH32) i += op - PUSH1 + 1;
    else if (op === MCOPY) found.push(i);
  }
  return found;
}
