// The one GitHub repository DevStation's source and CLI releases live in.
//
// Every link to the source, the installer (/install.sh), the CLI's `upgrade`
// and the npm package's download read it from here, so moving the repository
// (to QIE's GitHub organisation at handover) is one setting: VITE_SOURCE_REPO
// as "owner/name". It names a public repository, never a credential.

const DEFAULT_SOURCE_REPO = "devstationlabs/dev-shipyard";

function clean(v: unknown): string | null {
  const s = String(v ?? "").trim();
  return /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(s) ? s : null;
}

const fromEnv = (() => {
  try {
    return clean(import.meta.env?.VITE_SOURCE_REPO);
  } catch {
    return null;
  }
})();

/** "owner/name". */
export const SOURCE_REPO = fromEnv ?? DEFAULT_SOURCE_REPO;
export const SOURCE_REPO_URL = `https://github.com/${SOURCE_REPO}`;
/** Where CLI binaries and their SHA256SUMS are published. */
export const RELEASES_URL = `${SOURCE_REPO_URL}/releases`;
export const releaseAsset = (name: string, version = "latest") =>
  version === "latest"
    ? `${RELEASES_URL}/latest/download/${name}`
    : `${RELEASES_URL}/download/${version}/${name}`;
