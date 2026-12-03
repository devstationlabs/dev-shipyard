import { siteUrl } from "@/lib/hosting/sites.server";
import {
  appsOf,
  recordPublished,
  recordUnpublished,
  setShowcase,
  type PublishedApp,
} from "@/lib/records/apps.server";

// Coding Agent apps on DevStation's showcase.
//
// The agent and the rest of DevStation share one account: the same email
// signs in to both (lib/users). An app published from /agent is recorded in
// the same list as the console's (lib/records/apps.server.ts), so it shows on
// the showcase and in the builder's apps, under the builder DevStation
// already knows:
//
//   - the wallet linked to that DevStation account, when there is one (the
//     app then counts for that wallet, with its .qie name, like any other);
//   - otherwise the account itself (accountAddress of the email, the agent's
//     own owner id), shown with the account's name.
//
// A record is keyed by its address (site-<name>), the same key the console
// uses, so an address is one app wherever it was published from.

const ADDRESS = /^0x[0-9a-f]{40}$/;

export interface ShowcaseIdentity {
  /** Who the record is in the name of. */
  owner: string;
  /** True when `owner` is the account, not a wallet. */
  account: boolean;
  /** The account's name, shown when there is no wallet. */
  builder?: string;
  /** Every owner a record of this person's may be under: the wallet and the
   *  account (a builder may link a wallet after publishing). */
  owners: string[];
}

type FindUser = (
  email: string,
) => Promise<{ name?: string; wallet?: { address: string } } | null | undefined>;

async function defaultFindUser(email: string) {
  const { userStore } = await import("@/lib/users/store.server");
  const store = await userStore();
  return store ? store.byEmail(email) : null;
}

/** The identity an agent account's apps are recorded under. */
export async function showcaseIdentity(
  account: string,
  email: string | null | undefined,
  findUser: FindUser = defaultFindUser,
): Promise<ShowcaseIdentity> {
  const self = account.toLowerCase();
  const user = email ? await findUser(email).catch(() => null) : null;
  const wallet = user?.wallet?.address?.toLowerCase();
  if (wallet && ADDRESS.test(wallet)) {
    return { owner: wallet, account: false, owners: [wallet, self] };
  }
  const name = user?.name?.trim();
  return { owner: self, account: true, ...(name ? { builder: name } : {}), owners: [self] };
}

/** Record a publish. A failure is logged inside, never thrown. */
export async function recordAgentPublish(input: {
  slug: string;
  name: string;
  account: string;
  email: string | null | undefined;
  /** Undefined keeps an existing record's choice (new records: hidden). */
  showcase?: boolean;
}): Promise<void> {
  try {
    const who = await showcaseIdentity(input.account, input.email);
    await recordPublished({
      siteId: `site-${input.slug}`,
      url: siteUrl(input.slug),
      name: input.name,
      owner: who.owner,
      hosted: "devstation",
      via: "agent",
      account: who.account,
      builder: who.builder,
      showcase: input.showcase,
      formerOwners: who.owners.filter((o) => o !== who.owner),
    });
  } catch (error) {
    console.error("agent publish: showcase record failed", error);
  }
}

/** Remove a site's record, whichever of the person's owners it is under. */
export async function recordAgentUnpublish(
  slug: string,
  account: string,
  email: string | null | undefined,
): Promise<void> {
  try {
    const who = await showcaseIdentity(account, email);
    for (const owner of who.owners) await recordUnpublished(`site-${slug}`, owner);
  } catch (error) {
    console.error("agent unpublish: showcase record failed", error);
  }
}

/** Show or hide one of the person's apps on the showcase. */
export async function setAgentShowcase(
  slug: string,
  account: string,
  email: string | null | undefined,
  show: boolean,
  tagline?: string,
): Promise<"ok" | "not_found" | "not_owner" | "unavailable"> {
  const who = await showcaseIdentity(account, email);
  let result: Awaited<ReturnType<typeof setShowcase>> = "not_found";
  for (const owner of who.owners) {
    result = await setShowcase(owner, { siteId: `site-${slug}` }, show, tagline);
    if (result === "ok" || result === "unavailable") return result;
  }
  return result;
}

/** The person's showcase records, by site name. */
export async function agentShowcaseRecords(
  account: string,
  email: string | null | undefined,
): Promise<Record<string, Pick<PublishedApp, "showcase" | "tagline">>> {
  const who = await showcaseIdentity(account, email);
  const out: Record<string, Pick<PublishedApp, "showcase" | "tagline">> = {};
  for (const owner of who.owners) {
    for (const app of (await appsOf(owner).catch(() => null)) ?? []) {
      const slug = app.siteId.replace(/^site-/, "");
      out[slug] ??= { showcase: app.showcase, tagline: app.tagline };
    }
  }
  return out;
}
