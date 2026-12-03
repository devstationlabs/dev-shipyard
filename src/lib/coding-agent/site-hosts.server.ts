import { readSite, siteStore } from "@/lib/publish/sites.server";
import {
  addAppHost,
  capacityFor,
  claimAppHost,
  maxAppAliases,
  registersHosts,
  releaseAppHost,
  removeAppHost,
} from "@/lib/publish/app-host.server";
import { APPS_DOMAIN } from "@/lib/site-hosts";

// The Coding Agent publishes to the same <name>.devstation.online addresses as
// the console's own publishing, from a store of its own (lib/hosting). These
// keep the two in step: a name has one owner across both, and on Netlify an
// agent app's hostname goes on the site's alias list the same way
// (lib/publish/app-host.server.ts), which is what makes its address open.

/** The console-published app holding this name for someone else, if any. */
export async function heldInConsole(slug: string, owner: string): Promise<boolean> {
  const store = await siteStore();
  if (!store) return false;
  const site = await readSite(store, slug).catch(() => null);
  return !!site && site.owner.toLowerCase() !== owner.toLowerCase();
}

/** Room for a new address (Netlify caps a site's aliases). */
export async function addressRoom(
  slug: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const store = await siteStore();
  if (!store || !registersHosts()) return { ok: true };
  const room = await capacityFor(store, slug, maxAppAliases()).catch(() => null);
  return room && !room.ok ? { ok: false, message: room.message } : { ok: true };
}

/** Give a published agent app its address. Never throws. */
export async function registerAgentHost(
  slug: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const store = await siteStore();
  if (!store) return { ok: true };
  try {
    if (!registersHosts()) {
      // Local, tests: served by host anyway; keep the list a Netlify
      // deployment would start from.
      await claimAppHost(store, slug, Number.POSITIVE_INFINITY);
      return { ok: true };
    }
    const host = await addAppHost(store, slug, APPS_DOMAIN);
    return host.ok ? { ok: true } : { ok: false, message: host.message };
  } catch (error) {
    console.error("agent publish: address step failed", error);
    return { ok: false, message: "The address could not be registered." };
  }
}

/** Take an unpublished agent app's address away, unless a console app now
 *  holds the name. Never throws. */
export async function releaseAgentHost(slug: string): Promise<void> {
  const store = await siteStore();
  if (!store) return;
  try {
    if (await readSite(store, slug)) return;
    if (registersHosts()) {
      const host = await removeAppHost(store, slug, APPS_DOMAIN);
      if (!host.ok) console.error("agent unpublish: address not removed:", host.message);
    } else {
      await releaseAppHost(store, slug);
    }
  } catch (error) {
    console.error("agent unpublish: address step failed", error);
  }
}
