// Hackathons and bounties on DevStation: the data and the rules.
//
// Storage (store.server.ts) keeps each event in pieces so that a rush of
// builders does not queue behind one document:
//   events/<id>                 the event itself: what organisers write (the
//                               details, prizes, winners, payouts, bounty
//                               claim reviews)
//   events/<id>/entries/<n>     one of SHARDS documents holding the entries
//                               (registration, team, submission, judges'
//                               scores) of the participants that hash to it
// Everything here is pure: the API reads the pieces it needs, applies these
// functions, and writes back with compare-and-swap. The tests exercise these
// functions directly.
//
// Participants are opaque ids: an account id ("u_…") or, for a wallet
// session, the wallet address (lower-case). Who someone is never depends on
// holding a wallet; each entry carries an optional linked `wallet`, the one
// prizes are paid to and on-chain proofs check.
//
// Who may do what:
//   organisers   ids on HACKATHON_ORGANISERS (server config) create events;
//                an event's own organisers edit it, see every submission and
//                score, review bounty claims, pick and publish winners, and
//                record payouts
//   judges       participants an organiser names; they see every submission
//                and score them
//   builders     anyone signed in: register, invite teammates, accept an
//                invitation, submit (one entry per participant per event,
//                editable until the deadline)
// Nothing here trusts an identity named in a request body: the acting
// participant is always the one that signed in. A teammate counts only once
// they have accepted the invitation while signed in.
//
// An event may be `external`: run on another platform, listed here with its
// official links. Registration and submission on DevStation are off for it.
//
// Registration has a window: from publication until `registrationEndsAt`, or
// the submission deadline when the organisers set none. Being signed in is not
// being registered: only someone with their own entry (registering creates
// it) or an accepted place on another entrant's team may submit, and once
// registration closes nobody new can join, by registering or by accepting a
// team invitation. Those who registered in time submit and edit until the
// deadline.

import { z } from "zod";

export const EVENT_KINDS = ["hackathon", "bounty"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export const CURRENCIES = ["QUSDC", "QIE", "USDT"] as const;
export type Currency = (typeof CURRENCIES)[number];
export const QIE_CHAINS = [1983, 1990] as const;
export type QieChain = (typeof QIE_CHAINS)[number];

/** Entries per event unless the organiser sets another limit. */
export const DEFAULT_MAX_ENTRIES = 2000;
export const MAX_ENTRIES_LIMIT = 10_000;
/** Teammates one entrant may invite. */
export const MAX_TEAM = 10;

const wallet = z
  .string()
  .trim()
  .regex(/^0x[a-fA-F0-9]{40}$/, "Not a wallet address")
  .transform((w) => w.toLowerCase());
/** A participant id as stored: wallet addresses lower-case, anything else
 *  (account ids) exactly as given. */
export function pid(id: string): string {
  const t = id.trim();
  return /^0x[0-9a-fA-F]{40}$/.test(t) ? t.toLowerCase() : t;
}
export const isWallet = (s: string | null | undefined): s is string =>
  !!s && /^0x[0-9a-f]{40}$/.test(s);
const participant = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_:.-]{3,80}$/, "Not a participant id or wallet")
  .transform(pid);
const httpUrl = z
  .string()
  .trim()
  .max(300)
  .url()
  .refine((u) => /^https?:\/\//i.test(u), "Use an http(s) link");
const optionalUrl = z.union([httpUrl, z.literal("")]).optional();
const text = (max: number) => z.string().trim().max(max);
const chain = z.union([z.literal(1983), z.literal(1990)]);

// --- amounts -------------------------------------------------------------------
//
// Prize amounts are decimal strings ("500", "0.25"), never floats: a float
// cannot hold every amount a token can, and rounding a prize is not ours to do.

const AMOUNT = /^(0|[1-9]\d{0,12})(\.\d{1,18})?$/;

/** A decimal string from what a person or an older record holds. */
export function normaliseAmount(raw: string | number): string | null {
  let s: string;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    s = raw.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 18 });
  } else {
    s = raw.trim().replace(/,/g, "");
  }
  if (!AMOUNT.test(s)) return null;
  // Drop trailing zeros after the point: "1.50" and "1.5" are one amount.
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  if (/^0(\.0*)?$/.test(s)) return null;
  return s;
}

export const amountSchema = z.union([z.string(), z.number()]).transform((v, ctx) => {
  const n = normaliseAmount(v);
  if (!n) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Use an amount above 0 with at most 18 decimals",
    });
    return z.NEVER;
  }
  return n;
});

/** The amount in a token's smallest unit; null when it has more decimals than
 *  the token can hold (paying it exactly is impossible). */
export function toUnits(amount: string, decimals: number): bigint | null {
  const [whole, frac = ""] = amount.split(".");
  if (frac.length > decimals) return null;
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
}

function fromUnits(units: bigint, decimals: number): string {
  const base = 10n ** BigInt(decimals);
  const whole = units / base;
  const frac = (units % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

/** Group the whole part for reading ("12,500.25"); never rounds. */
export function formatAmount(amount: string): string {
  const [whole, frac] = amount.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return frac ? `${grouped}.${frac}` : grouped;
}

// --- input ---------------------------------------------------------------------

const PRIZE_ID = /^[a-z0-9-]{1,40}$/;

export const prizeSchema = z
  .object({
    /** Stable id; assigned when missing. Winners point at it. */
    id: z.string().trim().regex(PRIZE_ID).optional(),
    label: text(80).min(1),
    amount: amountSchema,
    currency: z.enum(CURRENCIES),
    /** The network the prize is paid on. USDT is paid by QIE outside
     *  DevStation and has none. Defaults to Mainnet. */
    chainId: chain.optional(),
    /** The track it belongs to, if any. */
    track: text(60).optional(),
  })
  .transform((p) => ({
    ...p,
    chainId: p.currency === "USDT" ? undefined : (p.chainId ?? (1990 as QieChain)),
  }));
export type Prize = z.output<typeof prizeSchema>;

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
    /** Epoch ms (UTC). Submissions open at startsAt and close at deadline. */
    startsAt: z.number().int().positive(),
    deadline: z.number().int().positive(),
    /** Epoch ms (UTC): registration closes here. Absent: at the deadline.
     *  It must be after the event was created and on or before the deadline. */
    registrationEndsAt: z.number().int().positive().optional(),
    /** When winners are expected, for display. */
    resultsBy: z.number().int().positive().optional(),
    chains: z.array(chain).min(1).default([1983, 1990]),
    organisers: z.array(participant).max(10).default([]),
    judges: z.array(participant).max(30).default([]),
    published: z.boolean().default(false),
    /** Entries accepted before registration closes. */
    maxEntries: z.number().int().min(1).max(MAX_ENTRIES_LIMIT).default(DEFAULT_MAX_ENTRIES),
    /** Bounty: more than one accepted claim may be paid. */
    multipleWinners: z.boolean().default(false),
    /** Every entry must give a deployed contract address (the default, and
     *  what events made before this setting had). Off: an entry may leave it
     *  out, but then must link its live app or repository (see submit). */
    requireContract: z.boolean().default(true),
    /** Run on another platform: listed here, entered there. */
    external: z
      .object({
        organiser: text(80).min(1),
        officialUrl: httpUrl,
        registrationUrl: httpUrl.optional(),
        /** Where winners can be read from, when the platform publishes them. */
        winnersApi: httpUrl.optional(),
      })
      .optional(),
  })
  .refine((e) => e.deadline > e.startsAt, {
    message: "The deadline must be after the start",
    path: ["deadline"],
  })
  .refine((e) => e.registrationEndsAt === undefined || e.registrationEndsAt <= e.deadline, {
    message: "Registration must close on or before the submission deadline",
    path: ["registrationEndsAt"],
  })
  .refine((e) => new Set(e.tracks.map((t) => t.id)).size === e.tracks.length, {
    message: "Two tracks have the same id",
    path: ["tracks"],
  })
  .refine(
    (e) => {
      const ids = e.prizes.map((p) => p.id).filter(Boolean);
      return new Set(ids).size === ids.length;
    },
    { message: "Two prizes have the same id", path: ["prizes"] },
  );
export type EventInput = z.output<typeof eventInputSchema>;

/** Invitations are by participant id (or wallet); each invitee accepts while
 *  signed in. */
const inviteList = z
  .array(participant)
  .max(MAX_TEAM, `Invite at most ${MAX_TEAM} teammates`)
  .default([]);

/** Project ids (projects.ts): "p-" and a slug. */
export const PROJECT_ID = /^p-[a-z0-9-]{3,70}$/;

export const registrationInputSchema = z.object({
  /** Leave both out to keep the team as it is (changing only the fields
   *  below). An empty team with no invites is entering solo. */
  team: text(80).optional(),
  invite: inviteList.optional(),
  /** Looking for teammates, shown on the participants list. */
  seeking: z.boolean().optional(),
  /** A line about yourself for people looking for teammates. */
  pitch: text(280).optional(),
});
export type RegistrationInput = z.output<typeof registrationInputSchema>;

export const submissionInputSchema = z.object({
  title: text(120).min(3),
  tagline: text(200).default(""),
  description: text(20_000).min(20, "Say what it does in at least a sentence or two"),
  track: text(60).default(""),
  chainId: chain,
  /** Empty only where the event does not require a contract (submit). */
  contract: z.union([wallet, z.literal("")]).default(""),
  appUrl: optionalUrl,
  repoUrl: optionalUrl,
  videoUrl: optionalUrl,
  /** Team name and teammates to invite, saved with the entry. */
  team: text(80).default(""),
  members: inviteList,
  /** The builder's project this entry was made from (projects.ts), if any. */
  projectId: z.union([z.string().regex(PROJECT_ID), z.literal("")]).default(""),
  /** Feedback for the organisers: they, the judges and the team see it. */
  feedback: text(3000).default(""),
});
export type SubmissionInput = z.output<typeof submissionInputSchema>;

// --- what the forms send -------------------------------------------------------
//
// People are typed into the forms as emails, account ids or wallets; the
// server turns them into account ids (people.server.ts, resolveBody in
// api/hackathons) before the schemas above see them. So a form checks people
// with personRefSchema, and everything else with the server's own schema.

const EMAIL_REF = /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/;
/** Someone named in a form: an email, an account id or a wallet. */
export const personRefSchema = z
  .string()
  .trim()
  .max(254)
  .refine(
    (v) => EMAIL_REF.test(v) || /^[A-Za-z0-9_:.-]{3,80}$/.test(v),
    "Enter an email, account id or wallet",
  );

export type FormCheck<T> = { ok: true; data: T } | { ok: false; error: string };

function firstIssue(e: z.ZodError, prefix = ""): string {
  const i = e.issues[0];
  const path = [prefix, ...(i?.path ?? []).map(String)].filter(Boolean).join(".");
  return `${path || "form"}: ${i?.message ?? "Check the form"}`;
}

/** The people lists of a form, as typed (emails welcome). */
function checkPeople<K extends string>(
  raw: Record<K, unknown>,
  limits: Record<K, number>,
): FormCheck<Record<K, string[]>> {
  const out = {} as Record<K, string[]>;
  for (const k of Object.keys(limits) as K[]) {
    const r = z
      .array(personRefSchema)
      .max(limits[k], `At most ${limits[k]} ${k === "members" ? "teammates" : k}`)
      .default([])
      .safeParse(raw[k]);
    if (!r.success) return { ok: false, error: firstIssue(r.error, k) };
    out[k] = [...new Set(r.data)];
  }
  return { ok: true, data: out };
}

/** The event form's check: eventInputSchema's, with organisers and judges as
 *  typed (emails, account ids or wallets) for the server to resolve. */
export function checkEventForm(
  raw: Record<string, unknown>,
): FormCheck<
  Omit<EventInput, "organisers" | "judges"> & { organisers: string[]; judges: string[] }
> {
  const people = checkPeople(raw as Record<"organisers" | "judges", unknown>, {
    organisers: 10,
    judges: 30,
  });
  if (!people.ok) return people;
  const rest = eventInputSchema.safeParse({ ...raw, organisers: [], judges: [] });
  if (!rest.success) return { ok: false, error: firstIssue(rest.error) };
  return { ok: true, data: { ...rest.data, ...people.data } };
}

/** The submit form's check: submissionInputSchema's, with teammates as typed. */
export function checkSubmissionForm(
  raw: Record<string, unknown>,
): FormCheck<Omit<SubmissionInput, "members"> & { members: string[] }> {
  const people = checkPeople(raw as Record<"members", unknown>, { members: MAX_TEAM });
  if (!people.ok) return people;
  const rest = submissionInputSchema.safeParse({ ...raw, members: [] });
  if (!rest.success) return { ok: false, error: firstIssue(rest.error) };
  return { ok: true, data: { ...rest.data, ...people.data } };
}

export const scoreInputSchema = z.object({
  submissionId: z.string().min(1).max(80),
  score: z.number().int().min(0).max(10),
  note: text(1000).default(""),
});

export const reviewInputSchema = z.object({
  submissionId: z.string().min(1).max(80),
  status: z.enum(["accepted", "rejected"]),
  note: text(1000).default(""),
});

export const winnersInputSchema = z.object({
  winners: z
    .array(
      z.object({
        submissionId: z.string().min(1).max(80),
        /** Amounts, currency and network come from this prize, never from
         *  the request. */
        prizeId: z.string().regex(PRIZE_ID),
      }),
    )
    .max(60),
});

// --- stored shapes -------------------------------------------------------------

export interface Team {
  name: string;
  /** Wallets the entrant invited. */
  invited: string[];
  /** Invitees who accepted while signed in: the only teammates that count. */
  accepted: string[];
}

export interface Submission {
  id: string;
  title: string;
  tagline: string;
  description: string;
  track: string;
  chainId: QieChain;
  contract: string;
  appUrl?: string;
  repoUrl?: string;
  videoUrl?: string;
  /** The project page it was submitted from, if any. */
  projectId?: string;
  /** Feedback for the organisers (private to them, judges and the team). */
  feedback?: string;
  /** The participant who entered. */
  entrant: string;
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

/** One participant's part in an event. */
export interface Entry {
  /** The participant (opaque id). */
  id: string;
  /** Linked wallet for payouts and on-chain proofs; null until linked. */
  wallet: string | null;
  registeredAt: number;
  team: Team;
  /** The entrant whose team this participant joined, if any. */
  memberOf: string | null;
  submission: Submission | null;
  /** Judges' scores for the current submission; cleared when it changes. */
  scores: Score[];
  /** Looking for teammates, and a line about themselves. */
  seeking?: boolean;
  pitch?: string;
}

export type Entries = Record<string, Entry>;

export interface ClaimReview {
  status: "accepted" | "rejected";
  note: string;
  by: string;
  at: number;
  /** The submission's updatedAt that was reviewed: an edit after the review
   *  makes the claim pending again. */
  version: number;
}

// --- build status -----------------------------------------------------------------
//
// Every build (a submitted entry) has a status: SUBMITTED when it comes in,
// SHORTLISTED when the organisers shortlist it, and WINNER when it is among
// the published winners. WINNER comes from `winners` and `winnersPublishedAt`
// (picked with a prize on the judging page), never from a stored status.

export const BUILD_STATUSES = ["submitted", "shortlisted", "winner"] as const;
export type BuildStatus = (typeof BUILD_STATUSES)[number];

export interface StatusReview {
  status: "shortlisted";
  by: string;
  at: number;
}

export const statusInputSchema = z.object({
  submissionId: z.string().min(1).max(80),
  status: z.enum(BUILD_STATUSES),
});

export interface Payout {
  txHash: string;
  chainId: number;
  /** Checked on chain when recorded (payout.server.ts). */
  verified: true;
  /** Block time of the transfer, epoch ms. */
  blockTime: number;
  at: number;
}

export interface Winner {
  /** `${submissionId}:${prizeId}`: payouts attach to this, not a position. */
  id: string;
  submissionId: string;
  prizeId: string;
  prize: string;
  amount: string;
  currency: Currency;
  chainId: number | null;
  payout?: Payout;
}

export interface HackEvent extends EventInput {
  id: string;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  /** The creator's retry key: creating twice with it returns the first. */
  createKey?: string;
  prizes: Array<Prize & { id: string }>;
  winners: Winner[];
  winnersPublishedAt?: number;
  /** Organisers' announcements, newest first. */
  updates?: EventUpdate[];
  /** Bounty claim reviews by submission id. */
  claims: Record<string, ClaimReview>;
  /** Organisers' shortlist by submission id (see buildStatus). */
  statuses?: Record<string, StatusReview>;
  /** The organisers made every entry public (missing means private). */
  entriesPublic?: boolean;
  /** When entries were first made public; kept if they go private again. */
  entriesPublicAt?: number;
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

/** When registration closes: `registrationEndsAt`, or the deadline. */
export function registrationClosesAt(
  e: Pick<HackEvent, "deadline" | "registrationEndsAt">,
): number {
  return e.registrationEndsAt ?? e.deadline;
}

/** Whether new people may register (or join a team) now: from publication
 *  until registration closes, and never once winners are published. */
export function registrationIsOpen(
  e: Pick<HackEvent, "published" | "deadline" | "registrationEndsAt" | "winnersPublishedAt">,
  now = Date.now(),
): boolean {
  return e.published && !e.winnersPublishedAt && now < registrationClosesAt(e);
}

/** A moment as the server words it in messages: "Jan 15, 2027, 08:00 UTC".
 *  Always UTC, so the words do not depend on where the server runs. */
export function dateText(ms: number): string {
  const d = new Date(ms);
  const month = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ][d.getUTCMonth()];
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${month} ${d.getUTCDate()}, ${d.getUTCFullYear()}, ${hh}:${mm} UTC`;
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
export const CREATE_KEY = /^[a-zA-Z0-9_-]{8,64}$/;

/** The event id a create with this retry key gets: the same key from the
 *  same organiser always lands on the same id, so a retried create cannot
 *  make a second event. */
export async function idForCreate(title: string, by: string, key: string): Promise<string> {
  const data = new TextEncoder().encode(`${pid(by)}:${key}`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  const suffix = Array.from(digest.slice(0, 4), (b) => b.toString(16).padStart(2, "0")).join("");
  return `${slugify(title)}-${suffix}`;
}

export const winnerId = (submissionId: string, prizeId: string) => `${submissionId}:${prizeId}`;

/** Give every prize a stable id, keeping the ones it has. */
export function withPrizeIds(prizes: Prize[]): Array<Prize & { id: string }> {
  const used = new Set(prizes.map((p) => p.id).filter((x): x is string => !!x));
  return prizes.map((p, i) => {
    if (p.id) return { ...p, id: p.id };
    const base = (slugify(p.label).slice(0, 32) || "prize").replace(/-+$/, "");
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`.slice(0, 40);
    used.add(id);
    return { ...p, id: id || `prize-${i + 1}` };
  });
}

// --- roles -------------------------------------------------------------------

export function isOrganiser(
  e: Pick<HackEvent, "organisers" | "createdBy">,
  who: string | null,
): boolean {
  if (!who) return false;
  const w = pid(who);
  return e.createdBy === w || e.organisers.includes(w);
}

export function isJudge(
  e: Pick<HackEvent, "judges" | "organisers" | "createdBy">,
  who: string | null,
): boolean {
  if (!who) return false;
  return isOrganiser(e, who) || e.judges.includes(pid(who));
}

/** Organisers and judges run the event, so they cannot enter it (register,
 *  join a team or submit): they would be judging their own work. */
export function notStaff(e: Pick<HackEvent, "judges" | "organisers" | "createdBy">, who: string) {
  if (isOrganiser(e, who))
    throw new RuleError(403, "You organise this event, so you can't enter it.");
  if (isJudge(e, who)) throw new RuleError(403, "You judge this event, so you can't enter it.");
}

/** Whether a participant is on the server's organiser list (may create events). */
export function mayCreate(who: string | null, allowList: string[]): boolean {
  return !!who && allowList.map(pid).includes(pid(who));
}

export function parseAllowList(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map(pid)
    .filter((w) => /^[A-Za-z0-9_:.-]{3,80}$/.test(w));
}

// --- reading entries -----------------------------------------------------------

export interface EntryStats {
  registrations: number;
  submissions: number;
  chainsUsed: Set<number>;
  tracksUsed: Set<string>;
}

export function entryStats(entries: Entries): EntryStats {
  const list = Object.values(entries);
  const subs = list.map((e) => e.submission).filter((s): s is Submission => !!s);
  return {
    registrations: list.length,
    submissions: subs.length,
    chainsUsed: new Set(subs.map((s) => s.chainId)),
    tracksUsed: new Set(subs.map((s) => s.track).filter(Boolean)),
  };
}

/** The teammates that count for an entry: the entrant and those who accepted. */
export function teamOf(entry: Entry): string[] {
  return [entry.id, ...entry.team.accepted];
}

/** The linked wallets of an entry's team (entrant and accepted teammates):
 *  what "deployed by the team" is checked against. */
export function teamWallets(entries: Entries, entry: Entry): string[] {
  return [entry.wallet, ...entry.team.accepted.map((m) => entries[m]?.wallet ?? null)].filter(
    isWallet,
  );
}

/** Set the entry's payout wallet when the participant has one. */
export function linkWallet(entry: Entry, wallet: string | null): Entry {
  const w = wallet ? pid(wallet) : null;
  return isWallet(w) && entry.wallet !== w ? { ...entry, wallet: w } : entry;
}

/** Whether `who` is an accepted member of another entrant's team. An entry's
 *  own `memberOf` counts only when that captain's team still lists them as
 *  accepted: one left behind (the captain took them off, or a join was only
 *  half written) is stale, and reads as being on no team. */
export function memberOfAnother(entries: Entries, who: string): string | null {
  const w = pid(who);
  const captain = entries[w]?.memberOf;
  if (captain && entries[captain]?.team.accepted.includes(w)) return captain;
  return null;
}

/** The entry with a stale `memberOf` (see memberOfAnother) cleared, given
 *  whose team the entrant is really on (`lead`, from memberOfAnother). */
export function withLiveTeam<E extends Entry | null>(entry: E, lead: string | null): E {
  return entry && entry.memberOf && entry.memberOf !== lead
    ? ({ ...entry, memberOf: null } as E)
    : entry;
}

/** The current review of a bounty claim, or null when it is pending (never
 *  reviewed, or edited since). */
export function claimStatus(e: HackEvent, s: Submission): ClaimReview | null {
  const r = e.claims[s.id];
  return r && r.version === s.updatedAt ? r : null;
}

export function submissionById(entries: Entries, id: string): Submission | null {
  for (const e of Object.values(entries)) if (e.submission?.id === id) return e.submission;
  return null;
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

export function createEvent(
  input: EventInput,
  by: string,
  now: number,
  id: string,
  createKey?: string,
): HackEvent {
  const creator = pid(by);
  if (input.registrationEndsAt !== undefined && input.registrationEndsAt <= now)
    throw new RuleError(400, "Registration must close after the event is created.");
  return {
    ...input,
    prizes: withPrizeIds(input.prizes),
    organisers: [...new Set([creator, ...input.organisers])],
    id,
    createdBy: creator,
    createdAt: now,
    updatedAt: now,
    ...(createKey ? { createKey } : {}),
    winners: [],
    claims: {},
  };
}

/** Bring winners in line with the prizes: a winner whose prize was removed
 *  goes, and one whose prize changed takes the new terms and loses any payout
 *  recorded against the old ones. */
export function alignWinners(winners: Winner[], prizes: HackEvent["prizes"]): Winner[] {
  const out: Winner[] = [];
  for (const w of winners) {
    const p = prizes.find((x) => x.id === w.prizeId);
    if (!p) continue;
    const terms = {
      prize: p.label,
      amount: p.amount,
      currency: p.currency,
      chainId: p.chainId ?? null,
    };
    const same =
      w.amount === terms.amount && w.currency === terms.currency && w.chainId === terms.chainId;
    const next: Winner = { ...w, ...terms };
    if (!same) delete next.payout;
    out.push(next);
  }
  return out;
}

export function editEvent(
  e: HackEvent,
  input: EventInput,
  by: string,
  now: number,
  stats: EntryStats,
): HackEvent {
  if (!isOrganiser(e, by)) throw new RuleError(403, "Only this event's organisers can edit it.");
  if (e.winnersPublishedAt) throw new RuleError(409, "Winners are published; the event is closed.");
  if (stats.registrations > 0 && input.external && !e.external)
    throw new RuleError(409, "This event has registrations here, so it cannot move elsewhere.");
  if (stats.submissions > 0) {
    if (e.published && !input.published)
      throw new RuleError(409, "This event has entries, so it cannot go back to a draft.");
    if (input.kind !== e.kind)
      throw new RuleError(409, "This event has entries, so it cannot change between kinds.");
    const droppedChain = [...stats.chainsUsed].find((c) => !(input.chains as number[]).includes(c));
    if (droppedChain)
      throw new RuleError(
        409,
        `Entries use ${droppedChain === 1990 ? "QIE Mainnet" : "QIE Testnet"}, so it stays allowed.`,
      );
    const droppedTrack = [...stats.tracksUsed].find((t) => !input.tracks.some((x) => x.id === t));
    if (droppedTrack)
      throw new RuleError(409, `Entries are in the track "${droppedTrack}", so it stays.`);
    if (input.startsAt !== e.startsAt && input.startsAt > now)
      throw new RuleError(409, "This event has entries, so submissions cannot open later.");
  }
  // Once entries have been made public, closed submissions stay closed:
  // reopening would let late builders copy them.
  const shown = e.entriesPublic === true || !!e.entriesPublicAt;
  if (shown && now >= e.deadline && input.deadline !== e.deadline && input.deadline > now) {
    throw new RuleError(409, "Entries have been made public, so submissions cannot reopen.");
  }
  if (input.registrationEndsAt !== undefined && input.registrationEndsAt <= e.createdAt)
    throw new RuleError(400, "Registration must close after the event was created.");
  const prizes = withPrizeIds(input.prizes);
  return {
    ...e,
    ...input,
    // Cleared on the form: registration closes at the deadline again.
    registrationEndsAt: input.registrationEndsAt,
    prizes,
    // The creator stays an organiser whatever the list says.
    organisers: [...new Set([e.createdBy, ...input.organisers])],
    winners: alignWinners(e.winners, prizes),
    updatedAt: now,
  };
}

function blankEntry(w: string, now: number): Entry {
  return {
    id: w,
    wallet: null,
    registeredAt: now,
    team: { name: "", invited: [], accepted: [] },
    memberOf: null,
    submission: null,
    scores: [],
  };
}

function withInvites(team: Team, name: string, invite: string[], self: string): Team {
  const invited = [...new Set(invite.filter((m) => m !== self))];
  return {
    name,
    invited,
    // Removing an invitation removes the teammate.
    accepted: team.accepted.filter((m) => invited.includes(m)),
  };
}

function notExternal(e: HackEvent) {
  if (e.external)
    throw new RuleError(
      409,
      `This event runs on ${e.external.organiser}. Register and submit at ${e.external.registrationUrl ?? e.external.officialUrl}.`,
    );
}

/** Refuses registering, and joining a team, outside the registration window
 *  (see the top of this file). */
function registrationOpen(e: HackEvent, now: number) {
  notExternal(e);
  if (!e.published) throw new RuleError(409, "This event is not published.");
  if (e.winnersPublishedAt) throw new RuleError(409, "Registration is closed.");
  const closes = registrationClosesAt(e);
  if (now >= closes) throw new RuleError(409, `Registration closed on ${dateText(closes)}.`);
}

function roomFor(e: HackEvent, current: Entry | null, stats: EntryStats) {
  if (!current && stats.registrations >= e.maxEntries) {
    throw new RuleError(409, "This event is full.");
  }
}

/** `lead` is whose team the entrant is on (memberOfAnother): a `memberOf`
 *  their captain no longer backs is cleared, not held against them. */
export function register(
  e: HackEvent,
  entry: Entry | null,
  by: string,
  input: RegistrationInput,
  now: number,
  stats: EntryStats,
  lead: string | null = entry?.memberOf ?? null,
): Entry {
  registrationOpen(e, now);
  notStaff(e, by);
  const current = withLiveTeam(entry, lead);
  roomFor(e, current, stats);
  const w = pid(by);
  if (current?.memberOf && input.invite?.length)
    throw new RuleError(409, "You are on another entrant's team. Leave it to start your own.");
  const base = current ?? blankEntry(w, now);
  const keepTeam = input.team === undefined && input.invite === undefined;
  return {
    ...base,
    team: keepTeam
      ? base.team
      : withInvites(base.team, input.team ?? base.team.name, input.invite ?? [], w),
    ...(input.seeking !== undefined ? { seeking: input.seeking } : {}),
    ...(input.pitch !== undefined ? { pitch: input.pitch } : {}),
  };
}

/** Changing only "looking for teammates" and the pitch: allowed while the
 *  event takes registrations, for anyone registered. */
export function setSeeking(
  e: HackEvent,
  current: Entry | null,
  seeking: boolean,
  pitch: string | undefined,
  now: number,
): Entry {
  registrationOpen(e, now);
  if (!current) throw new RuleError(404, "Register for this event first.");
  return { ...current, seeking, ...(pitch !== undefined ? { pitch } : {}) };
}

/** Organisers show every entry to everyone, or keep them private (each
 *  builder still sees their own). */
export function setEntriesVisibility(
  e: HackEvent,
  by: string,
  makePublic: boolean,
  now: number,
): HackEvent {
  if (!isOrganiser(e, by))
    throw new RuleError(403, "Only this event's organisers choose who sees the builds.");
  notExternal(e);
  if ((e.entriesPublic === true) === makePublic) return e;
  return {
    ...e,
    entriesPublic: makePublic,
    ...(makePublic && !e.entriesPublicAt ? { entriesPublicAt: now } : {}),
    updatedAt: now,
  };
}

/** A build's status now: WINNER when it is a published winner, SHORTLISTED
 *  when the organisers shortlisted it, else SUBMITTED. */
export function buildStatus(e: HackEvent, s: Pick<Submission, "id">): BuildStatus {
  if (e.winnersPublishedAt && e.winners.some((w) => w.submissionId === s.id)) return "winner";
  return e.statuses?.[s.id]?.status ?? "submitted";
}

/** Organisers shortlist a build, or put it back to SUBMITTED. Winners are
 *  picked with their prize on the judging page. */
export function setBuildStatus(
  e: HackEvent,
  entries: Entries,
  by: string,
  input: z.infer<typeof statusInputSchema>,
  now: number,
): HackEvent {
  if (!isOrganiser(e, by)) throw new RuleError(403, "Only this event's organisers review builds.");
  notExternal(e);
  const sub = submissionById(entries, input.submissionId);
  if (!sub) throw new RuleError(404, "No such build.");
  if (input.status === "winner")
    throw new RuleError(400, "Pick winners and their prizes on the judging page.");
  if (buildStatus(e, sub) === "winner")
    throw new RuleError(409, "This build is a published winner; its status stays Winner.");
  const statuses = { ...(e.statuses ?? {}) };
  if (input.status === "shortlisted")
    statuses[sub.id] = { status: "shortlisted", by: pid(by), at: now };
  else delete statuses[sub.id];
  return { ...e, statuses, updatedAt: now };
}

// --- updates: organisers' announcements ------------------------------------------

export const UPDATES_MAX = 50;
export const updateInputSchema = z.object({
  title: text(120).min(3, "Give the update a title"),
  body: text(4000).min(1, "Write the update"),
});
export type UpdateInput = z.output<typeof updateInputSchema>;

export interface EventUpdate {
  id: string;
  title: string;
  body: string;
  by: string;
  at: number;
}

export function postUpdate(
  e: HackEvent,
  by: string,
  input: UpdateInput,
  id: string,
  now: number,
): HackEvent {
  if (!isOrganiser(e, by)) throw new RuleError(403, "Only this event's organisers post updates.");
  const updates = [{ id, ...input, by: pid(by), at: now }, ...(e.updates ?? [])];
  if (updates.length > UPDATES_MAX)
    throw new RuleError(409, `An event keeps at most ${UPDATES_MAX} updates. Delete an old one.`);
  return { ...e, updates, updatedAt: now };
}

export function deleteUpdate(e: HackEvent, by: string, updateId: string, now: number): HackEvent {
  if (!isOrganiser(e, by)) throw new RuleError(403, "Only this event's organisers delete updates.");
  return { ...e, updates: (e.updates ?? []).filter((u) => u.id !== updateId), updatedAt: now };
}

/** Context the API reads from the other entries before a submission. */
export interface SubmitContext {
  stats: EntryStats;
  /** The entrant whose team `by` accepted, if any (memberOfAnother). */
  memberOf: string | null;
}

export function submit(
  e: HackEvent,
  current: Entry | null,
  by: string,
  input: SubmissionInput,
  now: number,
  newSubmissionId: () => string,
  ctx: SubmitContext,
): Entry {
  notExternal(e);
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
  notStaff(e, by);
  if (!(e.chains as number[]).includes(input.chainId)) {
    throw new RuleError(400, "This event does not accept contracts on that network.");
  }
  if (e.tracks.length && input.track && !e.tracks.some((t) => t.id === input.track)) {
    throw new RuleError(400, "Unknown track.");
  }
  if (!input.contract) {
    if (e.requireContract !== false)
      throw new RuleError(
        400,
        "Add the address of your deployed contract: this event asks for one.",
      );
    // Something judges can look at instead.
    if (!input.appUrl && !input.repoUrl)
      throw new RuleError(
        400,
        "Without a contract address, link your live app or your repository so judges can see what you built.",
      );
  }
  if (ctx.memberOf) {
    throw new RuleError(
      409,
      "You are on another entrant's team; they submit for the team. Leave that team to enter on your own.",
    );
  }
  if (e.kind === "bounty" && !e.multipleWinners && !current?.submission) {
    const taken = Object.values(e.claims).some((c) => c.status === "accepted");
    if (taken) throw new RuleError(409, "This bounty has been claimed.");
  }
  // Being signed in is not being registered: an entry of your own (accepted
  // teammates were refused above; their captain submits).
  if (!current) {
    throw new RuleError(
      409,
      registrationIsOpen(e, now)
        ? "Register for this hackathon first."
        : `Registration for this hackathon closed on ${dateText(registrationClosesAt(e))}, so you can't submit.`,
    );
  }
  const w = pid(by);
  const base = current;
  const prev = base.submission;
  const { team, members, ...fields } = input;
  // Nobody new can join once registration closes, so inviting them is refused
  // rather than sending invitations that cannot be accepted.
  if (!registrationIsOpen(e, now)) {
    const added = members.filter((m) => m !== w && !base.team.invited.includes(m));
    if (added.length)
      throw new RuleError(
        409,
        `Registration closed on ${dateText(registrationClosesAt(e))}, so new teammates can't be invited.`,
      );
  }
  const submission: Submission = {
    ...fields,
    id: prev?.id ?? newSubmissionId(),
    entrant: w,
    at: prev?.at ?? now,
    updatedAt: now,
  };
  const changed =
    !prev || (Object.keys(fields) as Array<keyof typeof fields>).some((k) => prev[k] !== fields[k]);
  return {
    ...base,
    team: withInvites(base.team, team, members, w),
    memberOf: null,
    submission: changed ? submission : { ...prev, updatedAt: prev.updatedAt },
    // Scores were for what the judges saw; a changed entry is judged afresh.
    scores: changed ? [] : base.scores,
  };
}

export function withdraw(e: HackEvent, current: Entry | null, now: number): Entry {
  if (phaseOf(e, now) !== "open")
    throw new RuleError(409, "Entries can only be withdrawn while submissions are open.");
  if (!current?.submission) throw new RuleError(404, "You have no entry here.");
  return { ...current, submission: null, scores: [] };
}

/** The event without anything that pointed at a withdrawn submission. */
export function forgetSubmission(e: HackEvent, submissionId: string, now: number): HackEvent {
  const claims = { ...e.claims };
  delete claims[submissionId];
  const statuses = { ...(e.statuses ?? {}) };
  delete statuses[submissionId];
  return {
    ...e,
    statuses,
    winners: e.winners.filter((w) => w.submissionId !== submissionId || w.payout),
    claims,
    updatedAt: now,
  };
}

/** Accepting an invitation: returns the invitee's and the inviter's entries.
 *  `leads` says whose team each of them is really on (memberOfAnother), so a
 *  `memberOf` left behind when a captain took someone off their team does not
 *  keep them out of every other team. */
export function acceptInvite(
  e: HackEvent,
  myEntry: Entry | null,
  theirs: Entry | null,
  by: string,
  now: number,
  stats: EntryStats,
  leads: { mine: string | null; captain: string | null } = {
    mine: myEntry?.memberOf ?? null,
    captain: theirs?.memberOf ?? null,
  },
): { mine: Entry; captain: Entry } {
  registrationOpen(e, now);
  notStaff(e, by);
  const mine = withLiveTeam(myEntry, leads.mine);
  const captainEntry = withLiveTeam(theirs, leads.captain);
  const w = pid(by);
  if (!captainEntry || !captainEntry.team.invited.includes(w))
    throw new RuleError(404, "There is no invitation for you.");
  if (captainEntry.id === w) throw new RuleError(400, "That is your own entry.");
  // Teams do not nest: an entrant who joined someone else's team leads none.
  if (captainEntry.memberOf)
    throw new RuleError(409, "That entrant has joined another team, so theirs is closed.");
  if (mine?.submission)
    throw new RuleError(409, "You have your own entry here. Withdraw it before joining a team.");
  if (mine?.memberOf && mine.memberOf !== captainEntry.id)
    throw new RuleError(409, "You are already on another team here. Leave it first.");
  if (mine?.team.accepted.length)
    throw new RuleError(409, "Teammates have joined you; you cannot join another team.");
  roomFor(e, mine, stats);
  const me = { ...(mine ?? blankEntry(w, now)), memberOf: captainEntry.id };
  const captain = {
    ...captainEntry,
    team: {
      ...captainEntry.team,
      accepted: [...new Set([...captainEntry.team.accepted, w])],
    },
  };
  return { mine: me, captain };
}

/** Leaving a team (or declining an invitation): the invitee's and inviter's
 *  entries, the inviter's null when there was none. */
export function leaveTeam(
  mine: Entry | null,
  captainEntry: Entry | null,
  by: string,
): { mine: Entry | null; captain: Entry | null } {
  const w = pid(by);
  const captain = captainEntry
    ? {
        ...captainEntry,
        team: {
          ...captainEntry.team,
          invited: captainEntry.team.invited.filter((m) => m !== w),
          accepted: captainEntry.team.accepted.filter((m) => m !== w),
        },
      }
    : null;
  return { mine: mine ? { ...mine, memberOf: null } : null, captain };
}

export function score(
  e: HackEvent,
  entry: Entry | null,
  by: string,
  input: z.infer<typeof scoreInputSchema>,
  now: number,
): Entry {
  if (!isJudge(e, by)) throw new RuleError(403, "Only this event's judges can score.");
  if (e.winnersPublishedAt) throw new RuleError(409, "Winners are published; scoring is closed.");
  if (!entry?.submission || entry.submission.id !== input.submissionId)
    throw new RuleError(404, "No such entry.");
  const j = pid(by);
  if (teamOf(entry).includes(j)) throw new RuleError(403, "You can't score an entry you're on.");
  const others = entry.scores.filter((s) => s.judge !== j);
  return { ...entry, scores: [...others, { ...input, judge: j, at: now }] };
}

/**
 * Review a bounty claim. The first valid claim wins: claims are reviewed in
 * the order they were first submitted, so a later claim cannot be accepted
 * while an earlier one waits, and (unless the bounty pays several) once one
 * is accepted the rest cannot be.
 */
export function reviewClaim(
  e: HackEvent,
  entries: Entries,
  by: string,
  input: z.infer<typeof reviewInputSchema>,
  now: number,
): HackEvent {
  if (!isOrganiser(e, by)) throw new RuleError(403, "Only this event's organisers review claims.");
  if (e.kind !== "bounty") throw new RuleError(400, "Only bounties have claims to review.");
  if (e.winnersPublishedAt) throw new RuleError(409, "Winners are published; reviews are closed.");
  const sub = submissionById(entries, input.submissionId);
  if (!sub) throw new RuleError(404, "No such claim.");
  if (input.status === "accepted") {
    const all = Object.values(entries)
      .map((x) => x.submission)
      .filter((s): s is Submission => !!s);
    if (!e.multipleWinners) {
      const other = all.find((s) => s.id !== sub.id && claimStatus(e, s)?.status === "accepted");
      if (other) throw new RuleError(409, "Another claim is already accepted for this bounty.");
    }
    const earlier = all.find((s) => s.at < sub.at && !claimStatus(e, s));
    if (earlier)
      throw new RuleError(
        409,
        `Review the earlier claim "${earlier.title}" first: the first valid claim wins.`,
      );
  }
  const review: ClaimReview = {
    status: input.status,
    note: input.note,
    by: pid(by),
    at: now,
    version: sub.updatedAt,
  };
  // A rejected claim cannot stay a winner.
  const winners =
    input.status === "rejected" ? e.winners.filter((w) => w.submissionId !== sub.id) : e.winners;
  return { ...e, claims: { ...e.claims, [sub.id]: review }, winners, updatedAt: now };
}

export function setWinners(
  e: HackEvent,
  entries: Entries,
  by: string,
  input: z.infer<typeof winnersInputSchema>,
  publish: boolean,
  now: number,
): HackEvent {
  if (!isOrganiser(e, by))
    throw new RuleError(403, "Only this event's organisers can pick winners.");
  if (e.winnersPublishedAt) throw new RuleError(409, "Winners are already published.");
  const phase = phaseOf(e, now);
  // A hackathon is decided after it closes; a bounty is decided as soon as a
  // claim is accepted.
  if (publish && phase !== "judging" && !(e.kind === "bounty" && phase === "open")) {
    throw new RuleError(409, "Winners can be published once submissions have closed.");
  }
  const seen = new Set<string>();
  const winners: Winner[] = input.winners.map((w) => {
    const sub = submissionById(entries, w.submissionId);
    if (!sub) throw new RuleError(404, "A winner is not an entry here.");
    const prize = e.prizes.find((p) => p.id === w.prizeId);
    if (!prize) throw new RuleError(404, "A winner's prize is not one of this event's prizes.");
    if (e.kind === "bounty" && claimStatus(e, sub)?.status !== "accepted")
      throw new RuleError(409, `Accept the claim "${sub.title}" before naming it a winner.`);
    const id = winnerId(sub.id, prize.id);
    if (seen.has(id)) throw new RuleError(400, "The same entry has the same prize twice.");
    seen.add(id);
    const prev = e.winners.find((p) => p.id === id);
    return {
      id,
      submissionId: sub.id,
      prizeId: prize.id,
      prize: prize.label,
      amount: prize.amount,
      currency: prize.currency,
      chainId: prize.chainId ?? null,
      ...(prev?.payout ? { payout: prev.payout } : {}),
    };
  });
  if (publish && !winners.length) throw new RuleError(400, "Pick at least one winner to publish.");
  return {
    ...e,
    winners: alignWinners(winners, e.prizes),
    winnersPublishedAt: publish ? now : undefined,
    updatedAt: now,
  };
}

export function recordPayout(e: HackEvent, by: string, id: string, payout: Payout): HackEvent {
  if (!isOrganiser(e, by))
    throw new RuleError(403, "Only this event's organisers can record payouts.");
  if (!e.winnersPublishedAt)
    throw new RuleError(409, "Publish the winners before recording payouts.");
  const winner = e.winners.find((w) => w.id === id);
  if (!winner) throw new RuleError(404, "No such winner.");
  if (winner.currency === "USDT")
    throw new RuleError(
      422,
      "USDT prizes are paid by QIE outside DevStation; nothing to record here.",
    );
  if (winner.payout) throw new RuleError(409, "This prize is already recorded as paid.");
  if (winner.chainId !== payout.chainId)
    throw new RuleError(422, "That payment is on a different network from the prize.");
  if (e.winners.some((w) => w.payout?.txHash.toLowerCase() === payout.txHash.toLowerCase())) {
    throw new RuleError(409, "That transaction is already recorded for a winner.");
  }
  const winners = e.winners.map((w) => (w.id === id ? { ...w, payout } : w));
  return { ...e, winners, updatedAt: payout.at };
}

// --- what each viewer sees -----------------------------------------------------

export interface ScoreSummary {
  average: number | null;
  count: number;
}

export function scoreSummary(scores: Score[]): ScoreSummary {
  if (!scores.length) return { average: null, count: 0 };
  return {
    average: Math.round((scores.reduce((a, b) => a + b.score, 0) / scores.length) * 10) / 10,
    count: scores.length,
  };
}

export interface PoolLine {
  currency: Currency;
  amount: string;
}

export function prizePool(prizes: Array<Pick<Prize, "amount" | "currency">>): PoolLine[] {
  const by = new Map<Currency, bigint>();
  for (const p of prizes) {
    const units = toUnits(p.amount, 18) ?? 0n;
    by.set(p.currency, (by.get(p.currency) ?? 0n) + units);
  }
  return [...by].map(([currency, units]) => ({ currency, amount: fromUnits(units, 18) }));
}

/** What the list of events needs, kept in the index so listing does not read
 *  every event. Counts are refreshed when an event is read. */
export interface EventSummary {
  id: string;
  kind: EventKind;
  title: string;
  tagline: string;
  host: string;
  published: boolean;
  startsAt: number;
  deadline: number;
  /** When registration closes, if before the deadline. */
  registrationEndsAt?: number;
  winnersPublishedAt?: number;
  prizePool: PoolLine[];
  participants: number;
  entries: number;
  organisers: string[];
  createdBy: string;
  /** Networks it accepts (absent on summaries written before this). */
  chains?: number[];
  createdAt?: number;
  /** The organisers made the entries public. */
  entriesPublic?: boolean;
}

export function summarise(
  e: HackEvent,
  counts: { participants: number; entries: number },
): EventSummary {
  return {
    id: e.id,
    kind: e.kind,
    title: e.title,
    tagline: e.tagline,
    host: e.host,
    published: e.published,
    startsAt: e.startsAt,
    deadline: e.deadline,
    ...(e.registrationEndsAt ? { registrationEndsAt: e.registrationEndsAt } : {}),
    ...(e.winnersPublishedAt ? { winnersPublishedAt: e.winnersPublishedAt } : {}),
    prizePool: prizePool(e.prizes),
    participants: counts.participants,
    entries: counts.entries,
    organisers: e.organisers,
    createdBy: e.createdBy,
    chains: [...e.chains],
    createdAt: e.createdAt,
    ...(e.entriesPublic ? { entriesPublic: true } : {}),
  };
}

/** A summary as the list shows it. */
export function listItem(s: EventSummary, now = Date.now()) {
  return {
    id: s.id,
    kind: s.kind,
    title: s.title,
    tagline: s.tagline,
    host: s.host,
    phase: phaseOf(s, now),
    startsAt: s.startsAt,
    deadline: s.deadline,
    /** Set when registration closes before the deadline. */
    registrationEndsAt: s.registrationEndsAt ?? null,
    registrationOpen: registrationIsOpen(s, now),
    prizePool: s.prizePool,
    participants: s.participants,
    /** Null while builds are private (see viewFor's entryCount). */
    entries: s.entriesPublic || s.winnersPublishedAt ? s.entries : null,
    chains: s.chains ?? [],
    createdAt: s.createdAt ?? s.startsAt,
  };
}
export type ListItem = ReturnType<typeof listItem>;

export interface SubmissionView extends Submission {
  /** The entrant's linked payout wallet, if any. */
  wallet: string | null;
  team: string;
  /** Teammates who accepted. */
  members: string[];
  /** Invitations not accepted yet: the entrant, organisers and judges see them. */
  invited?: string[];
  /** Bounty claim status as of now. */
  claim?: { status: "pending" | "accepted" | "rejected"; note: string };
  /** Where the build stands (see buildStatus). */
  status: BuildStatus;
  /** The first screenshot of the project it was submitted from (the API
   *  fills it in; "" when there is none). */
  image?: string;
}

function viewSubmission(e: HackEvent, entry: Entry, full: boolean): SubmissionView {
  const s = entry.submission!;
  const review = e.kind === "bounty" ? claimStatus(e, s) : null;
  return {
    ...s,
    feedback: full ? (s.feedback ?? "") : undefined,
    wallet: entry.wallet,
    team: entry.team.name,
    members: entry.team.accepted,
    status: buildStatus(e, s),
    ...(full
      ? { invited: entry.team.invited.filter((m) => !entry.team.accepted.includes(m)) }
      : {}),
    ...(e.kind === "bounty"
      ? {
          claim: review
            ? { status: review.status, note: full ? review.note : "" }
            : { status: "pending" as const, note: "" },
        }
      : {}),
  };
}

/**
 * The event as `viewer` may see it:
 *   - drafts: organisers only (null for anyone else)
 *   - entries: organisers and judges see all. Everyone else sees their own or
 *     their team's, published winners, and, once the organisers make builds
 *     public, the shortlisted ones: a build that is only submitted is never
 *     shown to the public.
 *   - scores: organisers and judges only
 *   - winners: once published (organisers see their working list)
 *   - invitations: the invitee sees who invited them
 */
export function viewFor(e: HackEvent, entries: Entries, viewer: string | null, now = Date.now()) {
  const phase = phaseOf(e, now);
  const organiser = isOrganiser(e, viewer);
  const judge = isJudge(e, viewer);
  if (phase === "draft" && !organiser) return null;
  const me = viewer ? pid(viewer) : null;
  const showAll = judge || organiser || e.entriesPublic === true;
  const list = Object.values(entries);
  const withSubs = list.filter((x) => x.submission);
  const myEntry = me ? (entries[me] ?? null) : null;
  const memberOf = me ? memberOfAnother(entries, me) : null;
  const won = new Set(e.winnersPublishedAt ? e.winners.map((w) => w.submissionId) : []);
  const staff = judge || organiser;
  const visible = withSubs.filter(
    (x) =>
      staff ||
      x.id === me ||
      x.id === memberOf ||
      won.has(x.submission!.id) ||
      (showAll && buildStatus(e, x.submission!) !== "submitted"),
  );
  const live = new Set(withSubs.map((x) => x.submission!.id));
  const winners = (e.winnersPublishedAt || organiser ? e.winners : []).filter(
    (w) => live.has(w.submissionId) || w.payout,
  );
  return {
    ...e,
    // Retry keys and raw review records stay on the server.
    createKey: undefined,
    claims: undefined,
    statuses: undefined,
    phase,
    entriesPublic: e.entriesPublic === true,
    role: organiser ? ("organiser" as const) : judge ? ("judge" as const) : ("builder" as const),
    registered: !!myEntry || !!memberOf,
    registrationOpen: registrationIsOpen(e, now),
    registrationClosesAt: registrationClosesAt(e),
    mine: myEntry?.submission ? viewSubmission(e, myEntry, true) : null,
    myTeam: myEntry ? { ...myEntry.team } : null,
    memberOf,
    invites: me
      ? list
          .filter((x) => x.team.invited.includes(me) && !x.team.accepted.includes(me))
          .map((x) => ({ from: x.id, team: x.team.name, title: x.submission?.title ?? "" }))
      : [],
    submissions: visible.map((x) =>
      viewSubmission(e, x, judge || x.id === me || x.id === memberOf),
    ),
    /** How many have submitted: null for anyone but organisers and judges
     *  while builds are private (how many are in is the organisers' to share). */
    entryCount: staff || e.entriesPublic === true || e.winnersPublishedAt ? withSubs.length : null,
    registrations: organiser
      ? list.map((x) => ({
          id: x.id,
          wallet: x.wallet,
          team: x.team.name,
          members: x.team.accepted,
          at: x.registeredAt,
        }))
      : [],
    participantCount: list.length,
    /** Who is taking part, for finding teammates: no wallets or emails. */
    participants: list
      .filter((x) => !memberOfAnother(entries, x.id))
      .map((x) => ({
        id: x.id,
        team: x.team.name,
        teamSize: 1 + x.team.accepted.length,
        members: x.team.accepted,
        seeking: !!x.seeking,
        pitch: x.pitch ?? "",
        submitted: !!x.submission,
        at: x.registeredAt,
      }))
      .sort((a, b) => Number(b.seeking) - Number(a.seeking) || b.at - a.at)
      .slice(0, 500),
    mySeeking: myEntry ? { seeking: !!myEntry.seeking, pitch: myEntry.pitch ?? "" } : null,
    scores: judge ? withSubs.flatMap((x) => x.scores) : [],
    summaries: judge
      ? Object.fromEntries(withSubs.map((x) => [x.submission!.id, scoreSummary(x.scores)]))
      : {},
    winners,
  };
}
export type EventView = NonNullable<ReturnType<typeof viewFor>>;

/** An event record from storage, with defaults for fields added later. */
export function normaliseEvent(raw: HackEvent): HackEvent {
  const prizes = withPrizeIds(
    (raw.prizes ?? []).map((p) => ({
      ...p,
      amount: normaliseAmount(p.amount as string | number) ?? "0",
      chainId: p.currency === "USDT" ? undefined : (p.chainId ?? 1990),
    })),
  );
  return {
    ...raw,
    prizes,
    maxEntries: raw.maxEntries ?? DEFAULT_MAX_ENTRIES,
    multipleWinners: raw.multipleWinners ?? false,
    // Events made before the setting always required a contract.
    requireContract: raw.requireContract ?? true,
    winners: (raw.winners ?? []).filter((w) => typeof w.id === "string"),
    claims: raw.claims ?? {},
    updates: raw.updates ?? [],
  };
}
