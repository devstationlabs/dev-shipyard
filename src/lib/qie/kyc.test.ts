import { describe, expect, it } from "bun:test";
import { checkKycQieId, normaliseQieId, QIE_ID_VERIFIED_API } from "./kyc";

const WALLET = "0x172083F7f31f82e4B57bA8aCf9822C72BB35b174";

function api(status: number, body: unknown, seen: string[] = []): typeof fetch {
  return (async (url: string | URL) => {
    seen.push(String(url));
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
}
const answer = (data: Record<string, unknown>) => ({
  status: "SUCCESS",
  message: "Verification status retrieved successfully",
  data: { identifier: "ana.qie", mode: "production", ...data },
});
const onChain = (address: string | null) => async () => (address ? { address } : null);

describe("QIE ID KYC check", () => {
  it("accepts only QIE IDs", async () => {
    expect(normaliseQieId(" Ana.QIE ")).toBe("ana.qie");
    expect(normaliseQieId(WALLET)).toBe(null);
    expect(normaliseQieId("ana.eth")).toBe(null);
    const r = await checkKycQieId(WALLET, { fetcher: api(200, {}), forward: onChain(WALLET) });
    expect(r.ok).toBe(false);
  });

  it("passes a KYC-verified name that resolves to QIE's wallet", async () => {
    const seen: string[] = [];
    const r = await checkKycQieId("Ana.qie", {
      fetcher: api(200, answer({ walletAddress: WALLET, verified: true }), seen),
      forward: onChain(WALLET.toLowerCase()),
    });
    expect(r).toEqual({ ok: true, qieId: "ana.qie", address: WALLET.toLowerCase() });
    expect(seen).toEqual([`${QIE_ID_VERIFIED_API}ana.qie`]);
  });

  it("refuses a name without KYC", async () => {
    const r = await checkKycQieId("ana.qie", {
      fetcher: api(200, answer({ walletAddress: WALLET, verified: false })),
      forward: onChain(WALLET),
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain("KYC");
  });

  it("refuses an unregistered name", async () => {
    const r = await checkKycQieId("nobody.qie", {
      fetcher: api(200, answer({ walletAddress: null, verified: false })),
      forward: onChain(null),
    });
    expect(r.ok).toBe(false);
  });

  it("refuses when the chain points somewhere else, or nowhere", async () => {
    const other = "0x0000000000000000000000000000000000000001";
    for (const forward of [onChain(other), onChain(null)]) {
      const r = await checkKycQieId("ana.qie", {
        fetcher: api(200, answer({ walletAddress: WALLET, verified: true })),
        forward,
      });
      expect(r.ok).toBe(false);
    }
  });

  it("fails closed on outages, rate limits and unreadable answers", async () => {
    const cases: Array<typeof fetch> = [
      api(429, {}),
      api(500, {}),
      api(200, { status: "FAIL" }),
      api(200, "not json at all"),
      (async () => {
        throw new Error("network down");
      }) as unknown as typeof fetch,
    ];
    for (const fetcher of cases) {
      const r = await checkKycQieId("ana.qie", { fetcher, forward: onChain(WALLET) });
      expect(r.ok).toBe(false);
    }
    const chainDown = await checkKycQieId("ana.qie", {
      fetcher: api(200, answer({ walletAddress: WALLET, verified: true })),
      forward: async () => {
        throw new Error("rpc down");
      },
    });
    expect(chainDown.ok).toBe(false);
  });
});
