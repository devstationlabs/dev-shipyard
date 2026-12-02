// The hackathon session cookie: an opaque random token, HttpOnly so no script
// can read it, __Host- in production so no sibling subdomain (published apps
// live on *.devstation.online) can set or overwrite it.

import type { User } from "./model";
import { userStore } from "./store.server";
import { deployed } from "../deployed.server";

const PROD = deployed();
export const SESSION_COOKIE = `${PROD ? "__Host-" : ""}dsh_session`;

export function readSessionToken(request: Request): string | null {
  const raw = request.headers.get("cookie") ?? "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === SESSION_COOKIE)
      return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

export function sessionCookie(token: string, maxAgeSeconds: number): string {
  return [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
    ...(PROD ? ["Secure"] : []),
  ].join("; ");
}

export function clearSessionCookie(): string {
  return sessionCookie("", 0);
}

/** The signed-in account behind a request, or null. */
export async function currentUser(request: Request, now = Date.now()): Promise<User | null> {
  const token = readSessionToken(request);
  if (!token) return null;
  const store = await userStore();
  return store ? store.userForToken(token, now) : null;
}
