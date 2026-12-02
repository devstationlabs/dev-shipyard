import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diskDocStore } from "@/lib/records/doc-store.server";
import {
  DRAFTS_MAX,
  draftRequestSchema,
  draftSchema,
  hasContent,
  withDraft,
} from "./submission-drafts";
import { discardDraft, forgetDrafts, readDraft, saveDraft } from "./submission-drafts.server";

const draft = (title: string) => draftSchema.parse({ title });

describe("submission drafts", () => {
  test("a partial form is a valid draft; oversized fields are not", () => {
    expect(draftSchema.safeParse({ title: "x" }).success).toBe(true);
    expect(draftSchema.safeParse({ description: "a".repeat(20001) }).success).toBe(false);
    expect(
      draftRequestSchema.safeParse({ action: "save", id: "../x", draft: { title: "x" } }).success,
    ).toBe(false);
  });

  test("empty drafts are dropped, and only the newest DRAFTS_MAX are kept", () => {
    expect(hasContent(draftSchema.parse({ chainId: 1990 }))).toBe(false);
    let box = withDraft(null, "ev-1", draft("A"), 1);
    box = withDraft(box, "ev-1", draftSchema.parse({}), 2);
    expect(box.drafts["ev-1"]).toBeUndefined();
    for (let i = 0; i < DRAFTS_MAX + 3; i++) box = withDraft(box, `ev-${i}`, draft("t"), i);
    expect(Object.keys(box.drafts)).toHaveLength(DRAFTS_MAX);
    expect(box.drafts["ev-0"]).toBeUndefined();
  });

  test("saved per account and event, discarded, and forgotten with the account", async () => {
    const store = diskDocStore(mkdtempSync(join(tmpdir(), "drafts-")));
    await saveDraft(store, "acct-a", "ev-1", draft("Orbit"), 10);
    expect((await readDraft(store, "acct-a", "ev-1"))?.draft.title).toBe("Orbit");
    expect(await readDraft(store, "acct-b", "ev-1")).toBeNull();
    expect(await readDraft(store, "acct-a", "ev-2")).toBeNull();
    await discardDraft(store, "acct-a", "ev-1");
    expect(await readDraft(store, "acct-a", "ev-1")).toBeNull();
    await saveDraft(store, "acct-a", "ev-2", draft("Later"), 11);
    await forgetDrafts(store, "acct-a");
    expect(await readDraft(store, "acct-a", "ev-2")).toBeNull();
  });
});
