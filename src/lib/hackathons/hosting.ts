// Hosting hackathons on DevStation: anyone signed in can apply; DevStation's
// admins (HACKATHON_ORGANISERS) review applications, and an approved account
// can then create and run hackathons and bounties. Reviewed first because an
// event publishes a prize pool under DevStation's name. Pure rules and shapes;
// storage is in hosting.server.ts.

import { z } from "zod";

const text = (max: number) => z.string().trim().max(max);
const url = z
  .string()
  .trim()
  .max(300)
  .refine((v) => v === "" || /^https?:\/\/[^\s]+$/i.test(v), "Use an http(s) link.");

export const hostApplicationSchema = z.object({
  organisation: text(120).min(2, "Name the organisation or community hosting it."),
  website: url,
  role: text(80).default(""),
  eventName: text(120).min(3, "Give the hackathon a working name."),
  kind: z.enum(["hackathon", "bounty"]).default("hackathon"),
  startsOn: text(40).default(""),
  endsOn: text(40).default(""),
  prizePool: text(120).min(1, "Say what the prizes are (amount and currency)."),
  description: text(3000).min(30, "Describe the event in a few sentences."),
  contactEmail: z.string().trim().max(254).default(""),
});
export type HostApplication = z.output<typeof hostApplicationSchema>;

export type HostRequestStatus = "pending" | "approved" | "declined";

export interface HostRequest {
  id: string;
  userId: string;
  /** The applicant's account email, for the reviewer (never shown publicly). */
  email: string;
  name: string;
  application: HostApplication;
  status: HostRequestStatus;
  createdAt: number;
  decidedAt?: number;
  decidedBy?: string;
  note?: string;
}

export interface ApprovedHost {
  userId: string;
  organisation: string;
  approvedAt: number;
  approvedBy: string;
}

/** HACKATHON_ORGANISERS: DevStation's hackathon admins, by account id,
 *  email or linked wallet. They create events and review host applications. */
export function adminList(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
}

export function isAdmin(
  user: { id: string; email: string; wallet?: { address: string } } | null,
  admins: string[],
): boolean {
  if (!user) return false;
  return (
    admins.includes(user.id) ||
    admins.includes(user.email.toLowerCase()) ||
    (!!user.wallet && admins.includes(user.wallet.address.toLowerCase()))
  );
}

/** The emails among the admins, for notifying them of new applications. */
export function adminEmails(admins: string[]): string[] {
  return admins.filter((a) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a));
}
