// The library: what a wallet bought, read from the purchase record itself.
//
// It used to be the catalog filtered by purchasesOf, and the catalog leaves
// out listings that are inactive or hidden, so a purchase disappeared from
// the library the day its listing was taken down, though the files stay the
// buyer's (the download route and hasAccess both honour the purchase). Now
// each purchase is read with getListing, whatever its state, and one that is
// no longer for sale is shown as such.

/** Whether a listing is still offered in the marketplace. */
export function isListed(l: { active: boolean; hidden: boolean }): boolean {
  return l.active && !l.hidden;
}

/** Each purchased listing, read with `read`, a few at a time. The ids come
 *  from purchasesOf (a repeat is read once), newest purchase first. A read
 *  that fails fails the whole network: a library that silently drops a
 *  purchase is the bug this replaces. A listing that no longer exists
 *  (`read` gives null) is left out. */
export async function readPurchased<T>(
  ids: readonly number[],
  read: (id: number) => Promise<T | null>,
  batch = 8,
): Promise<T[]> {
  const unique = [...new Set(ids)].reverse();
  const out: T[] = [];
  for (let i = 0; i < unique.length; i += batch) {
    const got = await Promise.all(unique.slice(i, i + batch).map(read));
    for (const g of got) if (g !== null) out.push(g);
  }
  return out;
}
