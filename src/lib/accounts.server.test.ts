import { describe, expect, it } from "bun:test";
import {
  accountOf,
  githubLinkOf,
  linkGithub,
  startEmail,
  unlinkEmail,
  unlinkGithub,
  verifyEmail,
} from "./accounts.server";

// Connecting GitHub works from the console's own store, with no runner: one
// GitHub account per wallet and one wallet per GitHub account.

const T = Date.now() % 1_000_000;
const A = `0x${"a1".repeat(19)}${T.toString(16).padStart(2, "0").slice(-2)}`;
const B = `0x${"b2".repeat(19)}${T.toString(16).padStart(2, "0").slice(-2)}`;
const GH = 9_000_000 + T;

describe("GitHub links without the runner", () => {
  it("links, and reads back through accountOf", async () => {
    const r = await linkGithub(A, { id: GH, login: "ana" });
    expect(r.ok).toBe(true);
    expect((await githubLinkOf(A))?.login).toBe("ana");
    const view = await accountOf(A);
    expect(view?.github?.id).toBe(GH);
    expect(view?.email).toBeNull();
  });

  it("keeps one GitHub account per wallet and one wallet per account", async () => {
    const other = await linkGithub(A, { id: GH + 1, login: "someone" });
    expect(other).toMatchObject({ ok: false, error: "wallet_linked" });
    const stolen = await linkGithub(B, { id: GH, login: "ana" });
    expect(stolen).toMatchObject({ ok: false, error: "github_linked" });
    // Linking the same account again is fine and keeps its first date.
    const first = (await githubLinkOf(A))!.linkedAt;
    const again = await linkGithub(A, { id: GH, login: "ana" }, first + 5000);
    expect(again.ok && again.github.linkedAt).toBe(first);
  });

  it("unlinking frees both sides", async () => {
    await unlinkGithub(A);
    expect(await githubLinkOf(A)).toBeNull();
    expect((await linkGithub(B, { id: GH, login: "ana" })).ok).toBe(true);
  });

  it("refuses what is not a wallet and an account", async () => {
    expect((await linkGithub("nope", { id: 1, login: "x" })).ok).toBe(false);
    expect((await linkGithub(A, { id: Number.NaN, login: "x" })).ok).toBe(false);
  });
});

describe("email links", () => {
  const C = `0x${"c3".repeat(19)}${T.toString(16).padStart(2, "0").slice(-2)}`;
  const D = `0x${"d4".repeat(19)}${T.toString(16).padStart(2, "0").slice(-2)}`;
  const inbox = `wallet-${T}@example.com`;
  let sent: string[] = [];
  const send = async (m: { to: string; text: string }) => {
    sent.push(m.text.match(/\b\d{6}\b/)![0]);
    return { ok: true };
  };
  const now = 1_900_000_000_000;

  it("sends a code, refuses a wrong one, and links with the right one", async () => {
    sent = [];
    const started = await startEmail(C, ` ${inbox.toUpperCase()} `, now, send);
    expect(started.ok && started.account.pendingEmail).toBe(inbox);
    // A second code inside the minute is refused.
    expect(await startEmail(C, inbox, now + 1000, send)).toMatchObject({ reason: "too_soon" });
    const wrong = sent[0] === "000000" ? "111111" : "000000";
    expect(await verifyEmail(C, wrong, now + 2000)).toMatchObject({ reason: "wrong" });
    const ok = await verifyEmail(C, sent[0], now + 3000);
    expect(ok.ok && ok.account.email?.address).toBe(inbox);
    expect((await accountOf(C))?.pendingEmail).toBeNull();
  });

  it("keeps an address to one wallet, until it is unlinked", async () => {
    expect(await startEmail(D, inbox, now, send)).toMatchObject({ reason: "email_linked" });
    await unlinkEmail(C);
    expect((await accountOf(C))?.email).toBeNull();
    sent = [];
    expect((await startEmail(D, inbox, now, send)).ok).toBe(true);
    expect((await verifyEmail(D, sent[0], now + 1000)).ok).toBe(true);
  });

  it("expires codes and stops guessing after five", async () => {
    const E = `0x${"e5".repeat(19)}${T.toString(16).padStart(2, "0").slice(-2)}`;
    sent = [];
    await startEmail(E, `other-${T}@example.com`, now, send);
    expect(await verifyEmail(E, sent[0], now + 11 * 60_000)).toMatchObject({ reason: "expired" });
    sent = [];
    await startEmail(E, `other-${T}@example.com`, now + 12 * 60_000, send);
    const wrong = sent[0] === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) await verifyEmail(E, wrong, now + 12 * 60_000 + i);
    expect(await verifyEmail(E, sent[0], now + 12 * 60_000 + 10)).toMatchObject({
      reason: "too_many",
    });
  });

  it("refuses what is not an email", async () => {
    expect(await startEmail(C, "nope", now, send)).toMatchObject({ reason: "invalid_email" });
  });
});
