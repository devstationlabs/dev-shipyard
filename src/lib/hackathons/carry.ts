// What a deploy screen hands to "Submit to a hackathon": the contract and
// whatever else it knows (live app, repository, name, description). The list
// of hackathons carries it to the chosen event's submit form, which fills
// itself in. Everything is optional and only pre-fills fields the builder
// still reviews and sends; the server validates the submission as usual.

import { z } from "zod";

export const carrySearch = z.object({
  chainId: z.coerce.number().optional(),
  contract: z
    .string()
    .regex(/^0x[a-fA-F0-9]{40}$/)
    .optional()
    .catch(undefined),
  app: z.string().max(300).optional().catch(undefined),
  repo: z.string().max(300).optional().catch(undefined),
  title: z.string().max(120).optional().catch(undefined),
  description: z.string().max(2000).optional().catch(undefined),
});
export type Carry = z.infer<typeof carrySearch>;

/** Only the fields that are set, for a link's search params. */
export function carryParams(c: Carry): Carry {
  return Object.fromEntries(
    Object.entries(c).filter(([, v]) => v !== undefined && v !== "" && v !== null),
  ) as Carry;
}

/** A query string for a link that leaves the console's router (the Remix
 *  plugin opens the console in a new tab). */
export function carryQuery(c: Carry): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(carryParams(c))) q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** A short description from source code comments or a template's blurb. */
export function clip(text: string | undefined, max: number): string | undefined {
  const t = text?.trim();
  if (!t) return undefined;
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}
