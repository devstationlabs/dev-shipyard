// Retrying a store write that keeps a derived document (the events index, the
// project gallery) in step. The compare-and-swap loop in doc-store already
// retries a conflict a few times; this gives a write that still failed (a busy
// document, a network blip) a couple more chances, then logs and rethrows,
// so a failure is never silent. Refusals (RuleError) are not retried.

import { RuleError } from "./model";

export async function withRetry<T>(what: string, work: () => Promise<T>, tries = 3): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      return await work();
    } catch (err) {
      if (err instanceof RuleError) throw err;
      last = err;
      if (i < tries - 1) await new Promise((r) => setTimeout(r, 50 * (i + 1) + Math.random() * 50));
    }
  }
  console.error(`hackathons: ${what} failed after ${tries} tries:`, last);
  throw last;
}

/** Run `work` over `items`, `size` at a time. */
export async function inChunks<T, R>(
  items: T[],
  size: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size)
    out.push(...(await Promise.all(items.slice(i, i + size).map(work))));
  return out;
}
