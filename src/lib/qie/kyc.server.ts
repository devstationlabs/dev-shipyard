import { checkKycQieId, type KycCheck } from "./kyc";
import { officialSources } from "./names.server";

let override: ((raw: string) => Promise<KycCheck>) | null = null;

/** QIE's KYC check for a .qie ID, against the live API and QIE Mainnet. */
export function verifyKycQieId(raw: string): Promise<KycCheck> {
  if (override) return override(raw);
  const sources = officialSources();
  return checkKycQieId(raw, { fetcher: fetch, forward: (name) => sources.forward(name) });
}

/** For tests: replace the live check. */
export function setKycCheck(fn: ((raw: string) => Promise<KycCheck>) | null) {
  override = fn;
}
