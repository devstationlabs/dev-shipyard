import { afterEach, beforeAll, describe, expect, it, mock } from "bun:test";
import { parseEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { dripMessage } from "@/lib/sponsor/drip";

// The testnet drip against its real handler, with the chain and explorer
// replaced: who gets test QIE, how often, and what stops it.

const FAUCET = "0x000000000000000000000000000000000000fa11";
let configured = true;
let balances = new Map<string, bigint>();
let history: { spentWei: bigint; recipients: Set<string> } = {
  spentWei: 0n,
  recipients: new Set(),
};
let explorerDown = false;
let rpcDown = false;
let slowBlock = false;
const sent: Array<{ to: string; value: bigint }> = [];

const reader = {
  getBalance: async ({ address }: { address: string }) => {
    if (rpcDown) throw new Error("rpc down");
    return balances.get(address.toLowerCase()) ?? 0n;
  },
  waitForTransactionReceipt: async () => {
    if (slowBlock) throw new Error("Timed out while waiting for transaction");
    return { status: "success" };
  },
};
mock.module("@/lib/sponsor/faucet.server", () => ({
  testnetReader: () => reader,
  faucetConfig: () => ({
    privateKey: configured ? `0x${"1".repeat(64)}` : null,
    dripWei: parseEther("1"),
    dailyBudgetWei: parseEther("10"),
  }),
  faucetClients: () =>
    configured
      ? {
          address: FAUCET,
          publicClient: {
            getBalance: async ({ address }: { address: string }) =>
              balances.get(address.toLowerCase()) ?? 0n,
            waitForTransactionReceipt: async () => ({ status: "success" }),
          },
          walletClient: {
            account: { address: FAUCET },
            sendTransaction: async ({ to, value }: { to: string; value: bigint }) => {
              sent.push({ to, value });
              return "0xhash";
            },
          },
        }
      : null,
}));
// QIE's own faucet, which the drip falls back to. Never the real one here.
let qieClaim:
  | { ok: true; hash: string; amountWei: bigint }
  | { ok: false; message: string; limited: boolean } = {
  ok: true,
  hash: `0x${"9".repeat(64)}`,
  amountWei: parseEther("2"),
};
const qieAsked: string[] = [];
mock.module("@/lib/sponsor/qie-faucet.server", () => ({
  claimFromQieFaucet: async (address: string) => {
    qieAsked.push(address);
    return qieClaim;
  },
  qieFaucetReady: async () => true,
}));
mock.module("@/lib/sponsor/spend.server", () => ({
  getSponsorActivityLast24h: async () => {
    if (explorerDown) throw new Error("explorer 502");
    return history;
  },
}));

type Handler = (ctx: { request: Request }) => Promise<Response>;
let POST: Handler;
let GET: Handler;
beforeAll(async () => {
  const { Route } = await import("@/routes/api.testnet-drip");
  const h = (Route as unknown as { options: { server: { handlers: Record<string, Handler> } } })
    .options.server.handlers;
  POST = h.POST;
  GET = h.GET;
});

let ip = 0;
async function ask(
  opts: { account?: ReturnType<typeof privateKeyToAccount>; tamper?: boolean } = {},
) {
  const account = opts.account ?? privateKeyToAccount(generatePrivateKey());
  const issuedAt = Date.now();
  const signature = await account.signMessage({
    message: dripMessage({
      address: account.address,
      issuedAt: opts.tamper ? issuedAt - 1 : issuedAt,
    }),
  });
  const res = await POST({
    request: new Request("https://console.devstation.online/api/testnet-drip", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": `10.1.0.${++ip}` },
      body: JSON.stringify({ address: account.address, signature, issuedAt }),
    }),
  });
  return { res, body: (await res.json()) as Record<string, unknown>, account };
}

const FUNDED_FAUCET = () => new Map([[FAUCET.toLowerCase(), parseEther("100")]]);

afterEach(() => {
  configured = true;
  balances = FUNDED_FAUCET();
  qieClaim = { ok: true, hash: `0x${"9".repeat(64)}`, amountWei: parseEther("2") };
  qieAsked.length = 0;
  history = { spentWei: 0n, recipients: new Set() };
  explorerDown = false;
  rpcDown = false;
  slowBlock = false;
  sent.length = 0;
});

balances = FUNDED_FAUCET();

describe("testnet drip", () => {
  it("says whether it is set up, how much it gives, and where to top it up", async () => {
    balances.set(FAUCET.toLowerCase(), parseEther("12.5"));
    const body = (await (
      await GET({ request: new Request("https://x/api/testnet-drip") })
    ).json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      configured: true,
      amountQie: 1,
      faucetAddress: FAUCET,
      balanceQie: 12.5,
    });
  });

  it("sends test QIE to a new wallet that signed for it", async () => {
    const { res, body, account } = await ask();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ ok: true, funded: true, confirmed: true, txHash: "0xhash" });
    expect(sent).toEqual([{ to: account.address, value: parseEther("1") }]);
  });

  it("a drip whose block is slow is reported as sent, not as arrived", async () => {
    slowBlock = true;
    const { body } = await ask();
    expect(body).toMatchObject({ ok: true, funded: true, confirmed: false, txHash: "0xhash" });
  });

  it("reports the amount QIE's faucet says it sent", async () => {
    configured = false;
    qieClaim = { ok: true, hash: `0x${"9".repeat(64)}`, amountWei: parseEther("3") };
    const { body } = await ask();
    expect(body).toMatchObject({
      funded: true,
      source: "qie",
      amountWei: parseEther("3").toString(),
    });
  });

  it("refuses a signature that does not match the request", async () => {
    const { res, body } = await ask({ tamper: true });
    expect(res.status).toBe(401);
    expect(body.reason).toBe("unauthorized");
    expect(sent).toHaveLength(0);
  });

  it("sends nothing to a wallet that already has test QIE", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    balances.set(account.address.toLowerCase(), parseEther("5"));
    const { body } = await ask({ account });
    expect(body).toMatchObject({ ok: true, funded: false });
    expect(sent).toHaveLength(0);
  });

  it("funds a wallet once a day, by the faucet's own on-chain history", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    history = { spentWei: 0n, recipients: new Set([account.address.toLowerCase()]) };
    const { res, body } = await ask({ account });
    expect(res.status).toBe(429);
    expect(body.reason).toBe("rate_limited");
  });

  it("past 90% of the daily budget, sends from QIE's faucet instead", async () => {
    history = { spentWei: parseEther("8.5"), recipients: new Set() };
    const { res, body, account } = await ask();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ ok: true, funded: true, source: "qie" });
    expect(sent).toHaveLength(0);
    expect(qieAsked).toEqual([account.address]);
  });

  it("with DevStation's faucet wallet too low to pay, sends from QIE's faucet", async () => {
    balances = new Map([[FAUCET.toLowerCase(), parseEther("1")]]); // the drip, but not its gas
    const { body } = await ask();
    expect(body).toMatchObject({
      ok: true,
      funded: true,
      source: "qie",
      amountWei: parseEther("2").toString(),
    });
    expect(sent).toHaveLength(0);
  });

  it("says why, and where else to go, when QIE's faucet refuses too", async () => {
    configured = false;
    qieClaim = {
      ok: false,
      message: "QIE's faucet: one claim per wallet every 24 hours",
      limited: true,
    };
    const { res, body } = await ask();
    expect(res.status).toBe(429);
    expect(String(body.message)).toContain("24 hours");
    expect(String(body.message)).toContain("qie.digital/faucet");
  });

  it("QIE's faucet is asked only after the signature and limits", async () => {
    configured = false;
    await ask({ tamper: true });
    expect(qieAsked).toHaveLength(0);
  });

  it("an outage on DevStation's side does not use up the wallet's daily allowance", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    rpcDown = true;
    for (let i = 0; i < 3; i++) {
      const { res } = await ask({ account });
      expect(res.status).toBe(502);
    }
    rpcDown = false;
    const { res, body } = await ask({ account });
    expect(res.status).toBe(200);
    expect(body.funded).toBe(true);
  });

  it("the send ledger, not the explorer, decides: an explorer outage still pays once, never twice", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    explorerDown = true;
    const first = await ask({ account });
    expect(first.res.status).toBe(200);
    expect(first.body.funded).toBe(true);
    // The explorer still shows nothing, as on another instance moments later.
    const second = await ask({ account });
    expect(second.res.status).toBe(429);
    expect(sent).toHaveLength(1);
  });

  it("concurrent requests for one wallet get one drip between them", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const results = await Promise.all([ask({ account }), ask({ account }), ask({ account })]);
    expect(results.filter((r) => r.body.funded === true)).toHaveLength(1);
    expect(sent.filter((t) => t.to.toLowerCase() === account.address.toLowerCase())).toHaveLength(
      1,
    );
  });

  it("asks QIE's faucet at most once per wallet per day", async () => {
    configured = false;
    const account = privateKeyToAccount(generatePrivateKey());
    const first = await ask({ account });
    expect(first.body).toMatchObject({ ok: true, source: "qie" });
    const again = await ask({ account });
    expect(again.res.status).toBe(429);
    expect(qieAsked).toHaveLength(1);
  });

  it("with no faucet wallet configured, sends from QIE's faucet", async () => {
    configured = false;
    const { res, body } = await ask();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ ok: true, funded: true, source: "qie" });
  });
});
