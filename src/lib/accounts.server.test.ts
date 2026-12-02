import { describe, expect, it } from "bun:test";
import { accountOf, githubLinkOf, linkGithub, unlinkGithub } from "./accounts.server";

// Connecting GitHub works from the console's own store, with no runner: one
// GitHub account per wallet and one wallet per GitHub account.

const T = Date.now() % 1_000_000;
const A = `0x${"a1".repeat(19)}${T.toString(16).padStart(2, "0").slice(-2)}`;
const B = `0x${"b2".repeat(19)}${T.toString(16).padStart(2, "0").slice(-2)}`;
const GH = 9_000_000 + T;

describe("GitHub links without the runner", () => {
  it("links, and reads back through accountOf", async () => {
    delete process.env.RUNNER_URL;
    const r = await linkGithub(A, { id: GH, login: "ana" });
    expect(r.ok).toBe(true);
    expect((await githubLinkOf(A))?.login).toBe("ana");
    const view = await accountOf(A, "test");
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
