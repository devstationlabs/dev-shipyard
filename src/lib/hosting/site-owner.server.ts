import { dbConfigured, select } from "@/lib/db/admin.server";

// Who holds an address as a Coding Agent site, on its own: the records and
// the console's alias list ask this from modules that must not carry the
// rest of the agent's hosting (its DNS checks need node:dns), which a
// server-function file could otherwise pull towards the browser's bundle.

/** Who holds this address as an agent site: null when nobody does (or the
 *  agent's database is not set up), undefined when it could not be read.
 *  Never throws. */
export async function agentSiteOwner(slug: string): Promise<string | null | undefined> {
  if (!dbConfigured()) return null;
  try {
    const [row] = await select<{ owner: string }>(
      "sites",
      `slug=eq.${encodeURIComponent(slug)}&select=owner`,
    );
    return row?.owner ?? null;
  } catch {
    return undefined;
  }
}
