// Accounts for DevStation Hackathons: people register with a name, an email
// and a password, prove the email with a six-digit code, and may link a
// wallet later (for prize payouts and deploy proofs). Pure: rules and shapes
// only, no storage, so it is unit-tested directly.

import { z } from "zod";

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 200;
export const CODE_TTL_MS = 10 * 60_000;
export const CODE_RESEND_MS = 60_000;
export const CODE_MAX_ATTEMPTS = 5;
export const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;
export const LOGIN_MAX_FAILURES = 8;
export const LOGIN_LOCK_MS = 15 * 60_000;

// Deliberately loose: an address is proved by a code arriving, not a regex.
const EMAIL = /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/;

export function normaliseEmail(raw: string): string {
  return raw.trim().toLowerCase().slice(0, 254);
}

export function validEmail(raw: string): boolean {
  return EMAIL.test(normaliseEmail(raw));
}

const COMMON = new Set([
  "password12",
  "password123",
  "1234567890",
  "qwertyuiop",
  "letmein123",
  "iloveyou12",
  "0123456789",
  "1qaz2wsx3edc",
  "passw0rd123",
  "administrator",
]);

/** Why a password is refused, or null when it is acceptable. */
export function passwordProblem(password: string, email = ""): string | null {
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (password.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`;
  const lower = password.toLowerCase();
  if (COMMON.has(lower)) return "That password is too common.";
  if (new Set(password).size < 5) return "Use a less repetitive password.";
  const local = normaliseEmail(email).split("@")[0];
  if (local && local.length >= 4 && lower.includes(local)) {
    return "Don't use your email address in your password.";
  }
  return null;
}

const text = (max: number) => z.string().trim().max(max);
const url = z
  .string()
  .trim()
  .max(300)
  .refine((v) => v === "" || /^https?:\/\/[^\s]+$/i.test(v), "Use an http(s) link.");

export const registerSchema = z.object({
  name: z.string().trim().min(2, "Enter your name.").max(80),
  email: z.string().trim().max(254),
  password: z.string().max(PASSWORD_MAX),
  acceptTerms: z.boolean().refine((v) => v, "Accept the terms to continue."),
});

export const profileSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  headline: text(120).optional(),
  bio: text(1500).optional(),
  location: text(80).optional(),
  skills: z.array(z.string().trim().min(1).max(32)).max(20).optional(),
  github: z
    .string()
    .trim()
    .max(39)
    .regex(/^$|^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,38})$/, "Enter a GitHub username.")
    .optional(),
  website: url.optional(),
  student: z.boolean().optional(),
});

export type ProfileInput = z.infer<typeof profileSchema>;

export interface Profile {
  headline: string;
  bio: string;
  location: string;
  skills: string[];
  github: string;
  website: string;
  student: boolean;
}

export interface User {
  id: string;
  email: string;
  emailVerified: boolean;
  name: string;
  /** scrypt$N$r$p$salt$hash, see password.server.ts. */
  passwordHash: string;
  createdAt: number;
  updatedAt: number;
  profile: Profile;
  /** A wallet the person proved they hold, for payouts and deploy proofs. */
  wallet?: { address: string; linkedAt: number };
  /** Failed sign-ins in a row, and until when sign-in is paused after many. */
  failures?: number;
  lockedUntil?: number;
  /** Bumped on password change: sessions issued before it stop working. */
  sessionEpoch: number;
}

/** What the person themselves is shown. */
export interface SelfView {
  id: string;
  email: string;
  emailVerified: boolean;
  name: string;
  createdAt: number;
  profile: Profile;
  wallet: { address: string; linkedAt: number } | null;
}

/** What anyone may see of a person: no email. */
export interface PublicView {
  id: string;
  name: string;
  profile: Profile;
  wallet: string | null;
}

export const emptyProfile = (): Profile => ({
  headline: "",
  bio: "",
  location: "",
  skills: [],
  github: "",
  website: "",
  student: false,
});

export function selfView(u: User): SelfView {
  return {
    id: u.id,
    email: u.email,
    emailVerified: u.emailVerified,
    name: u.name,
    createdAt: u.createdAt,
    profile: u.profile,
    wallet: u.wallet ?? null,
  };
}

export function publicView(u: User): PublicView {
  return { id: u.id, name: u.name, profile: u.profile, wallet: u.wallet?.address ?? null };
}

export function applyProfile(u: User, input: ProfileInput, now: number): User {
  const skills = input.skills
    ? [...new Set(input.skills.map((s) => s.trim()).filter(Boolean))].slice(0, 20)
    : u.profile.skills;
  return {
    ...u,
    name: input.name ?? u.name,
    updatedAt: now,
    profile: {
      headline: input.headline ?? u.profile.headline,
      bio: input.bio ?? u.profile.bio,
      location: input.location ?? u.profile.location,
      skills,
      github: input.github ?? u.profile.github,
      website: input.website ?? u.profile.website,
      student: input.student ?? u.profile.student,
    },
  };
}

/** Sign-in is paused for a while after too many wrong passwords in a row. */
export function isLocked(u: User, now: number): boolean {
  return !!u.lockedUntil && u.lockedUntil > now;
}

export function afterFailedLogin(u: User, now: number): User {
  const failures = (u.failures ?? 0) + 1;
  return {
    ...u,
    failures: failures >= LOGIN_MAX_FAILURES ? 0 : failures,
    lockedUntil: failures >= LOGIN_MAX_FAILURES ? now + LOGIN_LOCK_MS : u.lockedUntil,
  };
}

export function afterGoodLogin(u: User): User {
  return { ...u, failures: 0, lockedUntil: undefined };
}

export type CodePurpose = "verify" | "reset";

export interface CodeChallenge {
  purpose: CodePurpose;
  codeHash: string;
  expiresAt: number;
  sentAt: number;
  attempts: number;
  /** Per address, per UTC day, across every code sent that day: codes sent
   *  and wrong guesses. A new code does not reset them. */
  day?: string;
  dayIssued?: number;
  dayWrong?: number;
}

/** Codes one address can be sent per day, and wrong guesses it can take. */
export const CODES_PER_DAY = 10;
export const WRONG_PER_DAY = 20;

export type CodeCheck = "ok" | "none" | "expired" | "too_many" | "wrong";

export const utcDay = (now: number) => new Date(now).toISOString().slice(0, 10);

/** Compare a code against a challenge (the caller compares the hashes). */
export function checkCode(
  c: CodeChallenge | null,
  purpose: CodePurpose,
  matches: boolean,
  now: number,
): CodeCheck {
  if (!c || c.purpose !== purpose) return "none";
  if (c.expiresAt <= now) return "expired";
  if (c.attempts >= CODE_MAX_ATTEMPTS) return "too_many";
  if (c.day === utcDay(now) && (c.dayWrong ?? 0) >= WRONG_PER_DAY) return "too_many";
  return matches ? "ok" : "wrong";
}
