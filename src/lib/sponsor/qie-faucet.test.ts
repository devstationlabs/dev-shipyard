import { describe, expect, it } from "bun:test";
import { parseEther } from "viem";
import { QIE_FAUCET_API, claimFromQieFaucet, qieFaucetReady } from "./qie-faucet";

const HASH = `0x${"ab".repeat(32)}` as `0x${string}`;
function fake(status: number, body: unknown, seen?: Array<{ url: string; init?: RequestInit }>) {
  return (async (url: string, init?: RequestInit) => {
    seen?.push({ url, init });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
}

describe("QIE's faucet", () => {
  it("claims for an address, with the bot-trap field left empty", async () => {
    const seen: Array<{ url: string; init?: RequestInit }> = [];
    const r = await claimFromQieFaucet(
      "0x258D9c4c3D15c6404fD9181129e0fB5E0302EC4e",
      fake(200, { ok: true, hash: HASH, amount: "2" }, seen),
    );
    expect(r).toEqual({ ok: true, hash: HASH, amountWei: parseEther("2") });
    expect(seen[0].url).toBe(QIE_FAUCET_API);
    expect(seen[0].init?.method).toBe("POST");
    expect(JSON.parse(String(seen[0].init?.body))).toEqual({
      address: "0x258D9c4c3D15c6404fD9181129e0fB5E0302EC4e",
      website: "",
    });
  });

  it("passes on QIE's reason, and marks a once-a-day refusal as a limit", async () => {
    const r = await claimFromQieFaucet(
      "0x1",
      fake(429, { ok: false, error: "One claim per wallet every 24 hours." }),
    );
    expect(r).toMatchObject({ ok: false, limited: true });
    expect((r as { message: string }).message).toContain("24 hours");
  });

  it("never reports success without a transaction hash", async () => {
    expect((await claimFromQieFaucet("0x1", fake(200, { ok: true }))).ok).toBe(false);
    expect((await claimFromQieFaucet("0x1", fake(502, "<html>bad gateway</html>"))).ok).toBe(false);
  });

  it("says when it cannot be reached", async () => {
    const down = (async () => {
      throw new Error("ECONNRESET");
    }) as unknown as typeof fetch;
    expect(await claimFromQieFaucet("0x1", down)).toMatchObject({ ok: false, limited: false });
    expect(await qieFaucetReady(down)).toBeNull();
  });

  it("reads whether it is ready", async () => {
    expect(await qieFaucetReady(fake(200, { ok: true, status: "ready", amount: "2" }))).toBe(true);
    expect(await qieFaucetReady(fake(200, { ok: true, status: "empty" }))).toBe(false);
  });
});
