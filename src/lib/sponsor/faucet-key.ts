const PK_RE = /^0x[0-9a-fA-F]{64}$/;

/** A private key from the environment, or null. Accepted with or without the
 *  0x prefix and with stray whitespace: a key pasted into a dashboard either
 *  way should not silently turn the faucet off. */
export function parsePrivateKey(raw: string | undefined): `0x${string}` | null {
  const v = raw?.trim() ?? "";
  const pk = v && !v.startsWith("0x") ? `0x${v}` : v;
  return PK_RE.test(pk) ? (pk as `0x${string}`) : null;
}
