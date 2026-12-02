// Paying per deploy for a marketplace template, honestly.
//
// What DevStationMarketplace actually does: the first recordDeploy() from a
// wallet grants it the listing for good (hasAccess turns true), so one
// payment unlocks the files. Every later deploy DevStation starts asks for
// the price again, but nothing on chain stops a buyer deploying their copy
// without paying. Making the fee truly per deploy needs a contract change
// (see docs/OWNER_ACTIONS.md).
//
// What DevStation does about the part it controls: a wallet that already has
// the files gets the template compiled before it is charged, so a template
// that does not compile is never paid for. A first-time buyer cannot have the
// files checked first (they unlock only on payment), and is told so.

import { DEFAULT_SOLC_VERSION, SOLC_VERSIONS, type CompileOutput } from "../compiler";

export const PER_DEPLOY_NOTE =
  "Per deploy: one payment unlocks the files. DevStation asks again each time you deploy it from here, after checking it compiles.";

/** The solc version to check a template with: DevStation's default when the
 *  pragma allows it, else the version the pragma names (if DevStation has
 *  it). null when the source has no usable pragma. */
export function solcVersionForPragma(source: string): string | null {
  const m = /pragma\s+solidity\s+([^;]+);/.exec(source);
  if (!m) return null;
  const spec = m[1].trim();
  const named = /(\d+\.\d+\.\d+)/.exec(spec)?.[1];
  if (!named) return null;
  const known = (SOLC_VERSIONS as readonly string[]).includes(named);
  // ^0.8.x and >=0.8.x accept 0.8.20 when x <= 20.
  const [, minor, patch] = named.split(".").map(Number);
  const loose = /^(\^|>=)/.test(spec);
  if (loose && minor === 8 && patch <= 20) return DEFAULT_SOLC_VERSION;
  return known ? named : null;
}

/** Why a compiled template cannot be deployed, or null when it can. */
export function perDeployCompileProblem(out: CompileOutput): string | null {
  if (out.status === "error" || out.errors.length > 0) {
    const first = out.errors[0];
    const text = first
      ? (first.formattedMessage || first.message).split("\n")[0].replace(/\.+$/, "")
      : "";
    return `This template does not compile${text ? `: ${text}` : ""}. Nothing was charged.`;
  }
  const deployable = Object.values(out.contracts).some((c) => c.bytecode.length > 2);
  return deployable ? null : "This template has no deployable contract. Nothing was charged.";
}
