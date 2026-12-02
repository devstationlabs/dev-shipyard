import { describe, expect, test } from "bun:test";
import { docStore } from "./doc-store.server";
import { LIVENESS_SAMPLE, publishedCounts, refreshApps, type PublishedApp } from "./apps.server";

// The leaderboard reads the records as they are: unpublishing removes a
// record, so a read no longer checks every app's site (one store read per
// app, up to 5000 per cache miss). A bounded sample is still checked, and
// records whose sites are gone wear away a sample at a time.

const OWNER = "0x6666666666666666666666666666666666666666";

describe("reading the published-app records", () => {
  test("checks at most a sample per read, and drops what it finds gone", async () => {
    const store = (await docStore("records"))!;
    const stray: PublishedApp[] = Array.from({ length: 30 }, (_, i) => ({
      siteId: `site-never-published-${i}`,
      url: `https://never-published-${i}.devstation.online`,
      name: `Stray ${i}`,
      owner: OWNER,
      publishedAt: 1,
      updatedAt: 1,
      hosted: "devstation",
      showcase: false,
    }));
    await store.update<{ apps: PublishedApp[] }>("apps/index", (doc) => ({
      apps: [...(doc?.apps ?? []), ...stray],
    }));
    refreshApps();
    const first = (await publishedCounts())?.[OWNER] ?? 0;
    // Only the sampled records were looked up, and those were dropped.
    expect(first).toBeGreaterThanOrEqual(30 - LIVENESS_SAMPLE);
    expect(first).toBeLessThan(30);
    const left = (await store.get<{ apps: PublishedApp[] }>("apps/index"))!.apps.filter(
      (a) => a.owner === OWNER,
    );
    expect(left.length).toBe(first);
    for (let i = 0; i < 40; i++) {
      refreshApps();
      await publishedCounts();
    }
    refreshApps();
    expect((await publishedCounts())?.[OWNER] ?? 0).toBe(0);
  });
});
