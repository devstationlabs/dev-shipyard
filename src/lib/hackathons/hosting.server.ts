// Where host applications and approved hosts are kept: the hackathons store.
//
//   hosts/approved           { [userId]: ApprovedHost }
//   hosts/requests           { ids: string[] }  newest first
//   hosts/request/<id>       HostRequest
//   hosts/by-user/<userId>   { id }  the account's latest application

import { randomBytes } from "node:crypto";
import type { DocStore } from "@/lib/records/doc-store.server";
import type { ApprovedHost, HostApplication, HostRequest } from "./hosting";

export class HostingError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function approvedHosts(store: DocStore): Promise<Record<string, ApprovedHost>> {
  return (await store.get<Record<string, ApprovedHost>>("hosts/approved")) ?? {};
}

export async function isApprovedHost(store: DocStore, userId: string): Promise<boolean> {
  return !!(await approvedHosts(store))[userId];
}

export async function myRequest(store: DocStore, userId: string): Promise<HostRequest | null> {
  const ref = await store.get<{ id: string }>(`hosts/by-user/${userId}`);
  return ref ? store.get<HostRequest>(`hosts/request/${ref.id}`) : null;
}

export async function listRequests(store: DocStore, limit = 100): Promise<HostRequest[]> {
  const index = (await store.get<{ ids: string[] }>("hosts/requests")) ?? { ids: [] };
  const rows = await Promise.all(
    index.ids.slice(0, limit).map((id) => store.get<HostRequest>(`hosts/request/${id}`)),
  );
  return rows.filter((r): r is HostRequest => !!r && !isGone(r));
}

/** An application whose account was deleted: account deletion leaves only
 *  { id, userId, status, deletedAt } (account-deletion.server.ts). */
function isGone(r: HostRequest | null): boolean {
  return !r || !r.application || !!(r as HostRequest & { deletedAt?: number }).deletedAt;
}

const GONE = "This application is gone: the account that made it was deleted.";

/** File an application. One open application per account at a time. */
export async function submitRequest(
  store: DocStore,
  user: { id: string; email: string; name: string },
  application: HostApplication,
  now: number,
): Promise<HostRequest> {
  const existing = await myRequest(store, user.id);
  if (existing?.status === "pending") {
    throw new HostingError(409, "Your application is already with DevStation. We'll email you.");
  }
  const id = `h${now.toString(36)}${randomBytes(4).toString("hex")}`;
  const request: HostRequest = {
    id,
    userId: user.id,
    email: user.email,
    name: user.name,
    application,
    status: "pending",
    createdAt: now,
  };
  await store.update<HostRequest>(`hosts/request/${id}`, () => request);
  await store.update<{ ids: string[] }>("hosts/requests", (cur) => ({
    ids: [id, ...(cur?.ids ?? []).filter((x) => x !== id)].slice(0, 1000),
  }));
  await store.update<{ id: string }>(`hosts/by-user/${user.id}`, () => ({ id }));
  return request;
}

/** Approve or decline an application; approving makes the account a host.
 *  Refused (410) for an application whose account was deleted, whether
 *  account deletion already cleared it or `accountExists` says the account
 *  is gone: approving it would make a deleted account a host. */
export async function decideRequest(
  store: DocStore,
  id: string,
  approve: boolean,
  by: string,
  note: string,
  now: number,
  accountExists: (userId: string) => Promise<boolean> = async () => true,
): Promise<HostRequest> {
  if (!/^h[a-z0-9]{6,30}$/.test(id)) throw new HostingError(404, "No such application.");
  const current = await store.get<HostRequest>(`hosts/request/${id}`);
  if (!current) throw new HostingError(404, "No such application.");
  if (isGone(current) || !(await accountExists(current.userId))) throw new HostingError(410, GONE);
  const decided = await store.update<HostRequest>(`hosts/request/${id}`, (r) => {
    // Deleted meanwhile.
    if (r && isGone(r)) throw new HostingError(410, GONE);
    return {
      ...(r ?? current),
      status: approve ? "approved" : "declined",
      decidedAt: now,
      decidedBy: by,
      note,
    };
  });
  await store.update<Record<string, ApprovedHost>>("hosts/approved", (cur) => {
    const next = { ...(cur ?? {}) };
    if (approve) {
      next[current.userId] = {
        userId: current.userId,
        organisation: current.application.organisation,
        approvedAt: now,
        approvedBy: by,
      };
    } else if (current.status === "approved") {
      // Declining an application that had been approved withdraws hosting.
      delete next[current.userId];
    }
    return next;
  });
  return decided;
}
