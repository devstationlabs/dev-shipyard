import { afterAll, beforeAll, beforeEach, describe, expect, it, mock } from "bun:test";
import { TimeoutError, parseEther } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { CLAIM_COOKIE, sealClaims, withOwner } from "@/lib/agent-access/claims.server";
import { qieMainnet } from "@/lib/chains";
import { topupMessage } from "@/lib/sponsor/request-auth";
import { boundedDeployGas, paddedTopupCost } from "@/lib/sponsor/pricing";
import { ONCHAIN_WRITE_GAS } from "@/lib/contracts";
import { newUserId, userStore } from "@/lib/users/store.server";
import { emptyProfile } from "@/lib/users/model";

// The mainnet gas sponsor against its real handler, with the chain replaced:
// who is funded, how much, how often, and what stops it.

const SPONSOR = "0x00000000000000000000000000000000005b0a50";
let GAS_PRICE = 1_000_000_000n;
let estimate = 200_000n;
let budgetQie = 5;
let sendFails: false | "refused" | "dropped" = false;
let receipt: "success" | "reverted" | "timeout" = "success";
// The wallet's history. Most tests use a wallet that has sent a mainnet
// transaction, which makes it eligible (sponsor/eligibility.server.ts).
let mainnetNonce = 1;
let testnetNonce: number | "down" = 0;
const sent: Array<{ to: string; value: bigint }> = [];
// Signed transactions by their serialized form, so a send can be traced back.
const signed = new Map<string, { to: string; value: bigint }>();

mock.module("@/lib/sponsor/wallet.server", () => ({
  sponsorConfig: () => ({ privateKey: `0x${"2".repeat(64)}`, dailyBudgetNative: budgetQie }),
  isSponsorConfigured: () => true,
  sponsorClients: () => ({
    address: SPONSOR,
    chain: qieMainnet,
    publicClient: {
      estimateGas: async () => estimate,
      getGasPrice: async () => GAS_PRICE,
      getBalance: async () => 0n,
      getTransactionCount: async () => mainnetNonce,
      waitForTransactionReceipt: async () => {
        if (receipt === "timeout") throw new Error("Timed out while waiting for transaction");
        return { status: receipt };
      },
      getTransaction: async () => {
        throw new Error("not found");
      },
    },
    walletClient: {
      account: { address: SPONSOR },
      prepareTransactionRequest: async (r: { to: string; value: bigint }) => r,
      signTransaction: async ({ to, value }: { to: string; value: bigint }) => {
        const serialized = `0x${(signed.size + 1).toString(16).padStart(8, "0")}`;
        signed.set(serialized, { to, value });
        return serialized;
      },
      sendRawTransaction: async ({ serializedTransaction }: { serializedTransaction: string }) => {
        if (sendFails === "refused") {
          const err = new Error("internal rpc https://secret-node.example/ refused") as Error & {
            code: number;
          };
          err.code = -32000;
          throw err;
        }
        // The node took it, then the connection dropped before it answered.
        if (sendFails === "dropped") {
          sent.push(signed.get(serializedTransaction)!);
          throw new TimeoutError({ body: {}, url: "https://secret-node.example/" });
        }
        sent.push(signed.get(serializedTransaction)!);
        return `0x${"a".repeat(64)}`;
      },
    },
  }),
}));

// The explorer is a second reading; here it answers with an empty history.
// QIE Testnet's RPC answers the eligibility check's nonce read.
const realFetch = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? init.body : "";
    if (body.includes('"eth_getTransactionCount"')) {
      if (testnetNonce === "down") return new Response("bad gateway", { status: 502 });
      const { id } = JSON.parse(body) as { id: number };
      return Response.json({ jsonrpc: "2.0", id, result: `0x${testnetNonce.toString(16)}` });
    }
    return Response.json({
      status: "0",
      message: "No transactions found",
      result: [],
    });
  }) as unknown as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = realFetch;
});

type Handler = (ctx: { request: Request }) => Promise<Response>;
let POST: Handler;
beforeAll(async () => {
  const { Route } = await import("@/routes/api.sponsor-topup");
  POST = (Route as unknown as { options: { server: { handlers: Record<string, Handler> } } })
    .options.server.handlers.POST;
});

beforeEach(() => {
  estimate = 200_000n;
  budgetQie = 5;
  GAS_PRICE = 1_000_000_000n;
  sendFails = false;
  receipt = "success";
  mainnetNonce = 1;
  testnetNonce = 0;
  sent.length = 0;
});

const ABI = [{ type: "constructor", inputs: [], stateMutability: "nonpayable" }];
const BYTECODE = `0x${"60".repeat(200)}`;

let ip = 0;
async function ask(
  opts: {
    account?: ReturnType<typeof privateKeyToAccount>;
    session?: string | null;
    bytecode?: string;
  } = {},
) {
  const account = opts.account ?? privateKeyToAccount(generatePrivateKey());
  const issuedAt = Date.now();
  const signature = await account.signMessage({
    message: topupMessage({ address: account.address, chainId: qieMainnet.id, issuedAt }),
  });
  const session = opts.session === undefined ? account.address : opts.session;
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-forwarded-for": `10.9.0.${++ip}`,
  };
  if (session) headers.cookie = `${CLAIM_COOKIE}=${sealClaims(withOwner(null, session))}`;
  const res = await POST({
    request: new Request("https://console.devstation.online/api/sponsor-topup", {
      method: "POST",
      headers,
      body: JSON.stringify({
        chainId: qieMainnet.id,
        requesterAddress: account.address,
        abi: ABI,
        bytecode: opts.bytecode ?? BYTECODE,
        args: [],
        signature,
        issuedAt,
      }),
    }),
  });
  return { res, body: (await res.json()) as Record<string, unknown>, account };
}

describe("gas sponsor", () => {
  it("needs a signed-in session for the same wallet", async () => {
    const none = await ask({ session: null });
    expect(none.res.status).toBe(401);
    expect(none.body.reason).toBe("no_grant");
    const other = await ask({ session: privateKeyToAccount(generatePrivateKey()).address });
    expect(other.res.status).toBe(403);
    expect(other.body.reason).toBe("wrong_wallet");
    expect(sent).toHaveLength(0);
  });

  it("tops up a signed-in wallet once per day", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const first = await ask({ account });
    expect(first.res.status).toBe(200);
    expect(first.body.toppedUp).toBe(true);
    const again = await ask({ account });
    expect(again.res.status).toBe(429);
    expect(sent).toHaveLength(1);
  });

  it("sizes the payout from the code's size, not from a gas-burning constructor", async () => {
    estimate = 5_900_000n;
    const { body } = await ask();
    const initcodeBytes = (BYTECODE.length - 2) / 2;
    const expected = paddedTopupCost(
      boundedDeployGas(initcodeBytes),
      GAS_PRICE,
      2n * ONCHAIN_WRITE_GAS,
    );
    expect(BigInt(String(body.amountWei))).toBe(expected);
  });

  it("refuses creation code larger than EVM limits allow", async () => {
    const { res } = await ask({ bytecode: `0x${"60".repeat(49_153)}` });
    expect(res.status).toBe(400);
  });

  it("concurrent requests cannot spend past the budget together", async () => {
    // Price gas so each top-up costs 0.04 QIE: a 1 QIE budget (0.9 usable)
    // fits 22 of them, so 25 at once must see some refused.
    estimate = 200_000n;
    budgetQie = 1;
    GAS_PRICE = parseEther("0.04") / (((10n * estimate + 2n * ONCHAIN_WRITE_GAS) * 3n) / 2n);
    const results = await Promise.all(Array.from({ length: 25 }, () => ask()));
    const paid = results.filter((r) => r.body.toppedUp === true);
    const total = sent.reduce((a, t) => a + t.value, 0n);
    expect(total).toBeLessThanOrEqual(parseEther("0.9"));
    expect(paid.length).toBeGreaterThan(15);
    expect(paid.length).toBe(sent.length);
    expect(results.some((r) => r.body.reason === "budget_exhausted")).toBe(true);
  });

  it("a failed send is given back and its error stays on the server", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    sendFails = "refused";
    const failed = await ask({ account });
    expect(failed.res.status).toBe(502);
    expect(String(failed.body.message)).not.toContain("secret-node");
    sendFails = false;
    const retry = await ask({ account });
    expect(retry.body.toppedUp).toBe(true);
  });

  it("a send that may have gone out keeps its reservation and answers pending", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    sendFails = "dropped";
    receipt = "timeout";
    const first = await ask({ account });
    expect(first.res.status).toBe(200);
    expect(first.body.toppedUp).toBe(false);
    expect(first.body.pending).toBe(true);
    expect(String(first.body.txHash)).toMatch(/^0x[0-9a-f]{64}$/);
    expect(sent).toHaveLength(1);
    // Not given back: asking again cannot pay this wallet twice.
    sendFails = false;
    receipt = "success";
    const again = await ask({ account });
    expect(again.res.status).toBe(429);
    expect(sent).toHaveLength(1);
  });

  it("a top-up without a receipt is pending, not done", async () => {
    receipt = "timeout";
    const { res, body } = await ask();
    expect(res.status).toBe(200);
    expect(body.toppedUp).toBe(false);
    expect(body.pending).toBe(true);
  });

  it("a top-up that failed on chain is not reported as done", async () => {
    receipt = "reverted";
    const { res, body } = await ask();
    expect(res.status).toBe(502);
    expect(body.ok).toBe(false);
    expect(body.reason).toBe("topup_failed");
  });
});

describe("only wallets with history or a verified account are sponsored", () => {
  it("a wallet made a moment ago is refused, and nothing is sent", async () => {
    mainnetNonce = 0;
    testnetNonce = 0;
    const { res, body } = await ask();
    expect(res.status).toBe(403);
    expect(body.reason).toBe("not_eligible");
    expect(String(body.message)).toContain("QIE Testnet");
    expect(sent).toHaveLength(0);
  });

  it("one transaction on QIE Testnet is enough: the instant wallet's own path", async () => {
    mainnetNonce = 0;
    testnetNonce = 1;
    const { body } = await ask();
    expect(body.toppedUp).toBe(true);
  });

  it("a wallet linked to a verified hackathon account is sponsored with no history", async () => {
    mainnetNonce = 0;
    testnetNonce = 0;
    const account = privateKeyToAccount(generatePrivateKey());
    const store = (await userStore())!;
    const now = Date.now();
    const user = await store.create({
      id: newUserId(),
      email: `sponsor.${now}@example.com`,
      emailVerified: true,
      name: "Builder",
      passwordHash: "scrypt$unused",
      createdAt: now,
      updatedAt: now,
      profile: emptyProfile(),
      sessionEpoch: 1,
    });
    await store.linkWallet(user.id, account.address, now);
    const { body } = await ask({ account });
    expect(body.toppedUp).toBe(true);
  });

  it("an account whose email was never verified does not count", async () => {
    mainnetNonce = 0;
    const account = privateKeyToAccount(generatePrivateKey());
    const store = (await userStore())!;
    const now = Date.now();
    const user = await store.create({
      id: newUserId(),
      email: `unverified.${now}@example.com`,
      emailVerified: false,
      name: "Builder",
      passwordHash: "scrypt$unused",
      createdAt: now,
      updatedAt: now,
      profile: emptyProfile(),
      sessionEpoch: 1,
    });
    await store.linkWallet(user.id, account.address, now);
    const { res } = await ask({ account });
    expect(res.status).toBe(403);
  });

  it("when the history cannot be read, it says try again rather than no", async () => {
    mainnetNonce = 0;
    testnetNonce = "down";
    const { res, body } = await ask();
    expect(res.status).toBe(503);
    expect(body.reason).toBe("unavailable");
    expect(sent).toHaveLength(0);
  });
});
