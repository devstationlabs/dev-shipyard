// Hackathons and bounties on DevStation: the data and the rules.
//
// An event is one document (store.server.ts) holding its own registrations,
// submissions, judges' scores, winners and payouts, so every change is one
// compare-and-swap write. Everything here is pure: the API applies these
// functions to the stored document, and the tests exercise them directly.
//
// Who may do what:
//   organisers   wallets on HACKATHON_ORGANISERS (server config) create events;
//                an event's own organisers edit it, see every submission and
//                score, pick and publish winners, and record payouts
//   judges       wallets an organiser names; they see every submission and
//                score them
//   builders     any wallet with a DevStation session: register, submit
//                (one entry per wallet per event, editable until the deadline)
// Nothing here trusts a wallet named in a request body: the acting wallet is
// always the one that signed in (lib/accounts.server.ts grantedOwner).

import { z } from "zod";

export const EVENT_KINDS = ["hackathon", "bounty"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export const CURRENCIES = ["QUSDC", "QIE", "USDT"] as const;
export type Currency = (typeof CURRENCIES)[number];
export const QIE_CHAINS = [1983, 1990] as const;

const wallet = z
  .string()
  .regex(/^0x[a-fA-F0-9]{40}$/, "Not a wallet address")
  .transform((w) => w.toLowerCase());
const httpUrl = z
  .string()
  .trim()
  .max(300)
  .url()
  .refine((u) => /^https?:\/\//i.test(u), "Use an http(s) link");
const optionalUrl = z.union([httpUrl, z.literal("")]).optional();
const text = (max: number) => z.string().trim().max(max);

export const prizeSchema = z.object({
  label: text(80).min(1),
  amount: z.number().positive().max(1e12),
  currency: z.enum(CURRENCIES),
  /** The track it belongs to, if any. */
  track: text(60).optional(),
});
export type Prize = z.infer<typeof prizeSchema>;

export const trackSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]{1,40}$/, "Use lower-case letters, digits and dashes"),
  name: text(80).min(1),
  description: text(600).default(""),
});
export type Track = z.infer<typeof trackSchema>;

/** What an organiser fills in to create or edit an event. */
export const eventInputSchema = z
  .object({
    kind: z.enum(EVENT_KINDS),
    title: text(120).min(3),
    tagline: text(200).default(""),
    description: text(8000).default(""),
    rules: text(8000).default(""),
    /** Acceptance criteria, for a bounty. */
    criteria: text(4000).default(""),
    host: text(80).min(1),
    hostUrl: optionalUrl,
    tracks: z.array(trackSchema).max(12).default([]),
    prizes: z.array(prizeSchema).max(30).default([]),
    /** Epoch ms. Submissions open at startsAt and close at deadline. */
    startsAt: z.number().int().positive(),
    deadline: z.number().int().positive(),
    /** When winners are expected, for display. */
    resultsBy: z.number().int().positive().optional(),
    chains: z
      .array(z.union([z.literal(1983), z.literal(1990)]))
      .min(1)
      .default([1983, 1990]),
    organisers: z.array(wallet).max(10).default([]),
    judges: z.array(wallet).max(30).default([]),
    published: z.boolean().default(false),
  })
  .refine((e) => e.deadline > e.startsAt, {
    message: "The deadline must be after the start",
    path: ["deadline"],
  });
export type EventInput = z.infer<typeof eventInputSchema>;

export const registrationInputSchema = z.object({
  team: text(80).default(""),
  members: z.array(wallet).max(10).default([]),
});

export const submissionInputSchema = z.object({
  title: text(120).min(3),
  tagline: text(200).default(""),
  description: text(5000).min(20, "Say what it does in at least a sentence or two"),
  track: text(60).default(""),
  chainId: z.union([z.literal(1983), z.literal(1990)]),
  contract: wallet,
  appUrl: optionalUrl,
  repoUrl: optionalUrl,
  videoUrl: optionalUrl,
  team: text(80).default(""),
  members: z.array(wallet).max(10).default([]),
});
export type SubmissionInput = z.infer<typeof submissionInputSchema>;

export const scoreInputSchema = z.object({
  submissionId: z.string().min(1).max(80),
  score: z.number().int().min(0).max(10),
  note: text(1000).default(""),
});

export const winnersInputSchema = z.object({
  winners: z
    .array(
      z.object({
        submissionId: z.string().min(1).max(80),
        prize: text(80).min(1),
        amount: z.number().positive().max(1e12),
        currency: z.enum(CURRENCIES),
      }),
    )
    .max(60),
});

export interface Registration {
  wallet: string;
  team: string;
  members: string[];
  at: number;
}

export interface Submission extends SubmissionInput {
  id: string;
  wallet: string;
  at: number;
  updatedAt: number;
}

export interface Score {
  submissionId: string;
  judge: string;
  score: number;
  note: string;
  at: number;
}

export interface Payout {
  txHash: string;
  chainId: number;
  /** Checked on chain when recorded (payout.server.ts). */
  verified: boolean;
  at: number;
}

export interface Winner {
  submissionId: string;
  prize: string;
  amount: number;
  currency: Currency;
  payout?: Payout;
}

export interface HackEvent extends EventInput {
  id: string;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  registrations: Registration[];
  submissions: Submission[];
  scores: Score[];
  winners: Winner[];
  winnersPublishedAt?: number;
}

export type Phase = "draft" | "upcoming" | "open" | "judging" | "ended";

export function phaseOf(
  e: Pick<HackEvent, "published" | "startsAt" | "deadline" | "winnersPublishedAt">,
  now = Date.now(),
): Phase {
  if (!e.published) return "draft";
  if (e.winnersPublishedAt) return "ended";
  if (now < e.startsAt) return "upcoming";
  if (now < e.deadline) return "open";
  return "judging";
}

export const PHASE_LABEL: Record<Phase, string> = {
  draft: "Draft",
  upcoming: "Upcoming",
  open: "Open for submissions",
  judging: "Judging",
  ended: "Winners announced",
};

// --- ids ---------------------------------------------------------------------

export function slugify(title: string): string {
  return (
    title
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "event"
  );
}

export function newId(prefix: string, rand: () => string = randomSuffix): string {
  return `${prefix}-${rand()}`;
}

function randomSuffix(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export const EVENT_ID = /^[a-z0-9-]{3,64}$/;

// --- roles -------------------------------------------------------------------

export function isOrganiser(
  e: Pick<HackEvent, "organisers" | "createdBy">,
  who: string | null,
): boolean {
  if (!who) return false;
  const w = who.toLowerCase();
  return e.createdBy === w || e.organisers.includes(w);
}

export function isJudge(
  e: Pick<HackEvent, "judges" | "organisers" | "createdBy">,
  who: string | null,
): boolean {
  if (!who) return false;
  return isOrganiser(e, who) || e.judges.includes(who.toLowerCase());
}

/** Whether a wallet is on the server's organiser list (may create events). */
export function mayCreate(who: string | null, allowList: string[]): boolean {
  return !!who && allowList.map((w) => w.toLowerCase()).includes(who.toLowerCase());
}

export function parseAllowList(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((w) => w.trim().toLowerCase())
    .filter((w) => /^0x[0-9a-f]{40}$/.test(w));
}

// --- changes -----------------------------------------------------------------
//
// Each returns the new document, or throws a RuleError with a message for the
// person. The API turns RuleError into a 4xx.

export class RuleError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function createEvent(input: EventInput, by: string, now: number, id: string): HackEvent {
  const creator = by.toLowerCase();
  return {
    ...input,
    organisers: [...new Set([creator, ...input.organisers])],
    id,
    createdBy: creator,
    createdAt: now,
    updatedAt: now,
    registrations: [],
    submissions: [],
    scores: [],
    winners: [],
  };
}

export function editEvent(e: HackEvent, input: EventInput, by: string, now: number): HackEvent {
  if (!isOrganiser(e, by)) throw new RuleError(403, "Only this event's organisers can edit it.");
  if (e.winnersPublishedAt) throw new RuleError(409, "Winners are published; the event is closed.");
  return {
    ...e,
    ...input,
    // The creator stays an organiser whatever the list says.
    organisers: [...new Set([e.createdBy, ...input.organisers])],
    updatedAt: now,
  };
}

export function register(
  e: HackEvent,
  by: string,
  input: z.infer<typeof registrationInputSchema>,
  now: number,
): HackEvent {
  const phase = phaseOf(e, now);
  if (phase !== "upcoming" && phase !== "open") {
    throw new RuleError(
      409,
      phase === "draft" ? "This event is not published." : "Registration is closed.",
    );
  }
  const w = by.toLowerCase();
  const reg: Registration = {
    wallet: w,
    team: input.team,
    members: input.members.filter((m) => m !== w),
    at: now,
  };
  const others = e.registrations.filter((r) => r.wallet !== w);
  return { ...e, registrations: [...others, reg], updatedAt: now };
}

export function submit(
  e: HackEvent,
  by: string,
  input: SubmissionInput,
  now: number,
  newSubmissionId: () => string,
): { event: HackEvent; submission: Submission } {
  const phase = phaseOf(e, now);
  if (phase !== "open") {
    throw new RuleError(
      409,
      phase === "upcoming"
        ? "Submissions are not open yet."
        : phase === "draft"
          ? "This event is not published."
          : "Submissions are closed.",
    );
  }
  if (!(e.chains as number[]).includes(input.chainId)) {
    throw new RuleError(400, "This event does not accept contracts on that network.");
  }
  if (e.tracks.length && input.track && !e.tracks.some((t) => t.id === input.track)) {
    throw new RuleError(400, "Unknown track.");
  }
  const w = by.toLowerCase();
  const existing = e.submissions.find((s) => s.wallet === w);
  // Another team already entered this contract.
  if (
    e.submissions.some(
      (s) => s.wallet !== w && s.contract === input.contract && s.chainId === input.chainId,
    )
  ) {
    throw new RuleError(409, "That contract is already in another entry.");
  }
  const submission: Submission = {
    ...input,
    members: input.members.filter((m) => m !== w),
    id: existing?.id ?? newSubmissionId(),
    wallet: w,
    at: existing?.at ?? now,
    updatedAt: now,
  };
  // Submitting registers you, if you had not.
  const registered = e.registrations.some((r) => r.wallet === w)
    ? e.registrations
    : [...e.registrations, { wallet: w, team: input.team, members: submission.members, at: now }];
  return {
    event: {
      ...e,
      registrations: registered,
      submissions: [...e.submissions.filter((s) => s.wallet !== w), submission],
      updatedAt: now,
    },
    submission,
  };
}

export function withdraw(e: HackEvent, by: string, now: number): HackEvent {
  if (phaseOf(e, now) !== "open")
    throw new RuleError(409, "Entries can only be withdrawn while submissions are open.");
  const w = by.toLowerCase();
  if (!e.submissions.some((s) => s.wallet === w))
    throw new RuleError(404, "You have no entry here.");
  const gone = e.submissions.find((s) => s.wallet === w)!.id;
  return {
    ...e,
    submissions: e.submissions.filter((s) => s.wallet !== w),
    scores: e.scores.filter((s) => s.submissionId !== gone),
    updatedAt: now,
  };
}

export function score(
  e: HackEvent,
  by: string,
  input: z.infer<typeof scoreInputSchema>,
  now: number,
): HackEvent {
  if (!isJudge(e, by)) throw new RuleError(403, "Only this event's judges can score.");
  if (e.winnersPublishedAt) throw new RuleError(409, "Winners are published; scoring is closed.");
  if (!e.submissions.some((s) => s.id === input.submissionId))
    throw new RuleError(404, "No such entry.");
  const j = by.toLowerCase();
  const others = e.scores.filter((s) => !(s.judge === j && s.submissionId === input.submissionId));
  return {
    ...e,
    scores: [...others, { ...input, judge: j, at: now }],
    updatedAt: now,
  };
}

export function setWinners(
  e: HackEvent,
  by: string,
  input: z.infer<typeof winnersInputSchema>,
  publish: boolean,
  now: number,
): HackEvent {
  if (!isOrganiser(e, by))
    throw new RuleError(403, "Only this event's organisers can pick winners.");
  if (e.winnersPublishedAt) throw new RuleError(409, "Winners are already published.");
  if (publish && phaseOf(e, now) !== "judging") {
    throw new RuleError(409, "Winners can be published once submissions have closed.");
  }
  for (const w of input.winners) {
    if (!e.submissions.some((s) => s.id === w.submissionId))
      throw new RuleError(404, "A winner is not an entry here.");
  }
  // Keep payouts already recorded for the same entry and prize.
  const winners: Winner[] = input.winners.map((w) => {
    const prev = e.winners.find((p) => p.submissionId === w.submissionId && p.prize === w.prize);
    return prev?.payout ? { ...w, payout: prev.payout } : { ...w };
  });
  return { ...e, winners, winnersPublishedAt: publish ? now : undefined, updatedAt: now };
}

export function recordPayout(e: HackEvent, by: string, index: number, payout: Payout): HackEvent {
  if (!isOrganiser(e, by))
    throw new RuleError(403, "Only this event's organisers can record payouts.");
  if (!e.winners[index]) throw new RuleError(404, "No such winner.");
  if (e.winners.some((w) => w.payout?.txHash.toLowerCase() === payout.txHash.toLowerCase())) {
    throw new RuleError(409, "That transaction is already recorded for a winner.");
  }
  const winners = e.winners.map((w, i) => (i === index ? { ...w, payout } : w));
  return { ...e, winners, updatedAt: payout.at };
}

// --- what each viewer sees -----------------------------------------------------

export interface ScoreSummary {
  average: number | null;
  count: number;
}

export function scoreSummary(e: HackEvent, submissionId: string): ScoreSummary {
  const s = e.scores.filter((x) => x.submissionId === submissionId);
  if (!s.length) return { average: null, count: 0 };
  return {
    average: Math.round((s.reduce((a, b) => a + b.score, 0) / s.length) * 10) / 10,
    count: s.length,
  };
}

export interface EventSummary {
  id: string;
  kind: EventKind;
  title: string;
  tagline: string;
  host: string;
  phase: Phase;
  startsAt: number;
  deadline: number;
  prizePool: Array<{ currency: Currency; amount: number }>;
  participants: number;
  entries: number;
}

export function prizePool(prizes: Prize[]): Array<{ currency: Currency; amount: number }> {
  const by = new Map<Currency, number>();
  for (const p of prizes) by.set(p.currency, (by.get(p.currency) ?? 0) + p.amount);
  return [...by].map(([currency, amount]) => ({ currency, amount }));
}

export function summarise(e: HackEvent, now = Date.now()): EventSummary {
  return {
    id: e.id,
    kind: e.kind,
    title: e.title,
    tagline: e.tagline,
    host: e.host,
    phase: phaseOf(e, now),
    startsAt: e.startsAt,
    deadline: e.deadline,
    prizePool: prizePool(e.prizes),
    participants: e.registrations.length,
    entries: e.submissions.length,
  };
}

/**
 * The event as `viewer` may see it:
 *   - drafts: organisers only (null for anyone else)
 *   - entries: everyone's once submissions close; before that only your own
 *     (organisers and judges see all)
 *   - scores: organisers and judges only
 *   - winners: once published (organisers see their working list)
 */
export function viewFor(e: HackEvent, viewer: string | null, now = Date.now()) {
  const phase = phaseOf(e, now);
  const organiser = isOrganiser(e, viewer);
  const judge = isJudge(e, viewer);
  if (phase === "draft" && !organiser) return null;
  const me = viewer?.toLowerCase() ?? null;
  const showAll = judge || phase === "judging" || phase === "ended";
  return {
    ...e,
    phase,
    role: organiser ? ("organiser" as const) : judge ? ("judge" as const) : ("builder" as const),
    registered: !!me && e.registrations.some((r) => r.wallet === me),
    mine: me ? (e.submissions.find((s) => s.wallet === me) ?? null) : null,
    submissions: showAll ? e.submissions : e.submissions.filter((s) => s.wallet === me),
    entryCount: e.submissions.length,
    registrations: organiser ? e.registrations : [],
    participantCount: e.registrations.length,
    scores: judge ? e.scores : [],
    summaries: judge
      ? Object.fromEntries(e.submissions.map((s) => [s.id, scoreSummary(e, s.id)]))
      : {},
    winners: e.winnersPublishedAt || organiser ? e.winners : [],
    // Organiser and judge wallets are public (they act on the event); the
    // registration list is not.
  };
}
export type EventView = NonNullable<ReturnType<typeof viewFor>>;
