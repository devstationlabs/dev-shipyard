import { UNCHANGED, type DocStore } from "@/lib/records/doc-store.server";
import { pid } from "./model";
import {
  withDraft,
  type DraftBox,
  type SavedDraft,
  type SubmissionDraft,
} from "./submission-drafts";

// Where submission drafts live (submission-drafts.ts): one box per account.

const boxKey = (account: string) => `submission-drafts/${pid(account)}`;

export async function readDraft(
  store: DocStore,
  account: string,
  eventId: string,
): Promise<SavedDraft | null> {
  const box = await store.get<DraftBox>(boxKey(account));
  return box?.drafts?.[eventId] ?? null;
}

export async function saveDraft(
  store: DocStore,
  account: string,
  eventId: string,
  draft: SubmissionDraft,
  now = Date.now(),
): Promise<SavedDraft | null> {
  const box = await store.update<DraftBox>(boxKey(account), (cur) =>
    withDraft(cur, eventId, draft, now),
  );
  return box.drafts[eventId] ?? null;
}

export async function discardDraft(store: DocStore, account: string, eventId: string) {
  await store.updateIf<DraftBox>(boxKey(account), (cur) =>
    cur?.drafts?.[eventId] ? withDraft(cur, eventId, null, Date.now()) : UNCHANGED,
  );
}

/** Empty an account's drafts (when the account is deleted). */
export async function forgetDrafts(store: DocStore, account: string) {
  await store.updateIf<DraftBox>(boxKey(account), (cur) =>
    cur && Object.keys(cur.drafts ?? {}).length ? { drafts: {} } : UNCHANGED,
  );
}
