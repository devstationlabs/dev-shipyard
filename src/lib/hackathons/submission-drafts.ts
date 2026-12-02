// Saved progress on a hackathon submission: a builder can fill in part of the
// submit form, save it as a draft and come back later, on any device. A draft
// is private to its author and is not an entry: organisers and judges never
// see it, and it is cleared once the entry is submitted.
//
// One document per account (submission-drafts.server.ts) holds the drafts of
// every event, so deleting an account clears them with one write.

import { z } from "zod";
import { EVENT_ID } from "./model";

/** The most events one account keeps drafts for; the oldest go first. */
export const DRAFTS_MAX = 20;

const str = (max: number) => z.string().max(max).default("");

/** A draft is what the form holds, loosely checked: unfinished is fine, but
 *  every field is bounded. */
export const draftSchema = z.object({
  title: str(120),
  tagline: str(200),
  description: str(20000),
  track: str(64),
  chainId: z.union([z.literal(1983), z.literal(1990)]).optional(),
  contract: str(64),
  appUrl: str(500),
  repoUrl: str(500),
  videoUrl: str(500),
  team: str(80),
  members: str(4000),
  projectId: str(80),
  feedback: str(3000),
});

export type SubmissionDraft = z.output<typeof draftSchema>;

export interface SavedDraft {
  draft: SubmissionDraft;
  savedAt: number;
}

export interface DraftBox {
  drafts: Record<string, SavedDraft>;
}

export const draftRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), id: z.string().regex(EVENT_ID), draft: draftSchema }),
  z.object({ action: z.literal("discard"), id: z.string().regex(EVENT_ID) }),
]);

/** Whether a draft has anything worth keeping. */
export function hasContent(d: SubmissionDraft): boolean {
  return Object.entries(d).some(([k, v]) => k !== "chainId" && typeof v === "string" && v.trim());
}

/** `box` with `draft` saved for `eventId` (or removed when it is empty),
 *  keeping at most DRAFTS_MAX events, the most recently saved. */
export function withDraft(
  box: DraftBox | null,
  eventId: string,
  draft: SubmissionDraft | null,
  now: number,
): DraftBox {
  const drafts = { ...(box?.drafts ?? {}) };
  if (draft && hasContent(draft)) drafts[eventId] = { draft, savedAt: now };
  else delete drafts[eventId];
  const kept = Object.entries(drafts)
    .sort((a, b) => b[1].savedAt - a[1].savedAt)
    .slice(0, DRAFTS_MAX);
  return { drafts: Object.fromEntries(kept) };
}
