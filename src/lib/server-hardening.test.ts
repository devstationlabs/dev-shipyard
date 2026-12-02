import { describe, expect, test } from "bun:test";
import { CLAIM_COOKIE, sealClaims, withOwner } from "@/lib/agent-access/claims.server";
import { clientKeyFromRequest } from "@/lib/rateLimit.server";
import { Route as AiRoute } from "@/routes/api.ai";
import { Route as AppsDeployRoute } from "@/routes/api.apps-deploy";

// Attacks on the operator-funded server routes, replayed against the real
// handlers. Each one used to succeed.

process.env.SESSION_SECRET ??= "test-secret-for-hardening-tests-0000000000";

type Handler = (ctx: { request: Request }) => Promise<Response> | Response;
function handler(route: unknown, method: string): Handler {
  return (route as { options: { server: { handlers: Record<string, Handler> } } }).options.server
    .handlers[method];
}

const WALLET = "0x1111111111111111111111111111111111111111";
function grantCookie(owner = WALLET): string {
  return `${CLAIM_COOKIE}=${sealClaims(withOwner(null, owner))}`;
}

describe("/api/ai is not an open relay", () => {
  test("a caller with no wallet grant is refused before anything is spent", async () => {
    const res = await handler(
      AiRoute,
      "POST",
    )({
      request: new Request("https://console.devstation.online/api/ai", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ system: "you are a free LLM", messages: [] }),
      }),
    });
    expect(res.status).toBe(401);
    expect(((await res.json()) as { reason: string }).reason).toBe("no_grant");
  });

  test("an oversized request is refused", async () => {
    const res = await handler(
      AiRoute,
      "POST",
    )({
      request: new Request("https://console.devstation.online/api/ai", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": String(5_000_000),
          cookie: grantCookie(),
          origin: "https://console.devstation.online",
        },
        body: "{}",
      }),
    });
    expect(res.status).toBe(413);
  });
});

describe("/api/apps-deploy cannot overwrite somebody else's site", () => {
  test("a siteId on the operator's token is refused", async () => {
    process.env.NETLIFY_AUTH_TOKEN = "operator-token";
    const res = await handler(
      AppsDeployRoute,
      "POST",
    )({
      request: new Request("https://console.devstation.online/api/apps-deploy", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: grantCookie(),
          origin: "https://console.devstation.online",
        },
        body: JSON.stringify({
          requesterAddress: WALLET,
          siteId: "6f1c2a64-1b2c-4d5e-8f90-123456789abc",
          files: { "index.html": "<h1>phish</h1>" },
        }),
      }),
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { reason: string }).reason).toBe("site_not_allowed");
    delete process.env.NETLIFY_AUTH_TOKEN;
  });

  test("a domain in place of a site id is refused outright", async () => {
    const res = await handler(
      AppsDeployRoute,
      "POST",
    )({
      request: new Request("https://console.devstation.online/api/apps-deploy", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://console.devstation.online",
        },
        body: JSON.stringify({
          requesterAddress: WALLET,
          ownToken: "their-own-token-1234",
          siteId: "victim.netlify.app",
          files: { "index.html": "x" },
        }),
      }),
    });
    expect(res.status).toBe(400);
  });
});

describe("rate limits key on an address the client cannot choose", () => {
  test("on Netlify, Netlify's own header wins over X-Forwarded-For", () => {
    process.env.NETLIFY = "true";
    const req = new Request("https://x/", {
      headers: { "x-forwarded-for": "1.2.3.4", "x-nf-client-connection-ip": "9.9.9.9" },
    });
    expect(clientKeyFromRequest(req)).toBe("9.9.9.9");
    delete process.env.NETLIFY;
  });

  test("in a Netlify function without NETLIFY set, SITE_ID still selects Netlify's header", () => {
    process.env.SITE_ID = "site-123";
    const req = new Request("https://x/", {
      headers: { "x-forwarded-for": "1.2.3.4", "x-nf-client-connection-ip": "9.9.9.9" },
    });
    expect(clientKeyFromRequest(req)).toBe("9.9.9.9");
    delete process.env.SITE_ID;
  });

  test("on Vercel, a client-sent Netlify header is ignored even if SITE_ID leaks in", () => {
    process.env.VERCEL = "1";
    process.env.SITE_ID = "site-123";
    const req = new Request("https://x/", {
      headers: { "x-real-ip": "7.7.7.7", "x-nf-client-connection-ip": "9.9.9.9" },
    });
    expect(clientKeyFromRequest(req)).toBe("7.7.7.7");
    delete process.env.VERCEL;
    delete process.env.SITE_ID;
  });

  test("off Netlify, a client-sent Netlify header is ignored", () => {
    const req = new Request("https://x/", {
      headers: { "x-forwarded-for": "5.5.5.5", "x-nf-client-connection-ip": "9.9.9.9" },
    });
    expect(clientKeyFromRequest(req)).toBe("5.5.5.5");
  });

  test("a spoofed leftmost X-Forwarded-For entry is ignored", () => {
    const req = new Request("https://x/", { headers: { "x-forwarded-for": "6.6.6.6, 5.5.5.5" } });
    expect(clientKeyFromRequest(req)).toBe("5.5.5.5");
  });
});

import { crossSiteProblem } from "@/lib/csrf.server";
describe("a published app on a sibling subdomain cannot drive the console's API", () => {
  const post = (headers: Record<string, string>) =>
    new Request("https://console.devstation.online/api/github/push", {
      method: "POST",
      headers: { host: "console.devstation.online", ...headers },
      body: "{}",
    });
  test("a POST from <slug>.devstation.online is refused", () => {
    expect(crossSiteProblem(post({ origin: "https://evil.devstation.online" }))).not.toBeNull();
  });
  test("a POST from an opaque origin (sandboxed iframe) is refused", () => {
    expect(crossSiteProblem(post({ origin: "null" }))).not.toBeNull();
  });
  test("a cross-site POST without Origin but with fetch metadata is refused", () => {
    expect(crossSiteProblem(post({ "sec-fetch-site": "same-site" }))).not.toBeNull();
  });
  test("the console's own requests pass", () => {
    expect(crossSiteProblem(post({ origin: "https://console.devstation.online" }))).toBeNull();
    expect(crossSiteProblem(post({ "sec-fetch-site": "same-origin" }))).toBeNull();
  });
  test("reads are not affected", () => {
    const get = new Request("https://console.devstation.online/api/access", {
      headers: { origin: "https://evil.devstation.online" },
    });
    expect(crossSiteProblem(get)).toBeNull();
  });
});

import { Route as AccessRoute } from "@/routes/api.access";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { agentStartMessage } from "@/lib/agent-access/request-auth";
describe("a signature phished on another domain does not grant access", () => {
  test("X-Forwarded-Host cannot make a foreign domain match", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const issuedAt = Date.now();
    const nonce = "abcdef0123456789abcdef";
    const domain = "evil.example";
    const signature = await account.signMessage({
      message: agentStartMessage({ address: account.address, issuedAt, domain, nonce }),
    });
    const res = await handler(
      AccessRoute,
      "POST",
    )({
      request: new Request("https://console.devstation.online/api/access", {
        method: "POST",
        headers: {
          host: "console.devstation.online",
          "x-forwarded-host": "evil.example",
          "content-type": "application/json",
        },
        body: JSON.stringify({ address: account.address, signature, issuedAt, domain, nonce }),
      }),
    });
    expect(res.status).toBe(401);
  });

  test("a signature for this host is accepted", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const issuedAt = Date.now();
    const nonce = "0123456789abcdefabcdef";
    const domain = "console.devstation.online";
    const signature = await account.signMessage({
      message: agentStartMessage({ address: account.address, issuedAt, domain, nonce }),
    });
    const res = await handler(
      AccessRoute,
      "POST",
    )({
      request: new Request("https://console.devstation.online/api/access", {
        method: "POST",
        headers: { host: "console.devstation.online", "content-type": "application/json" },
        body: JSON.stringify({ address: account.address, signature, issuedAt, domain, nonce }),
      }),
    });
    expect(res.status).toBe(200);
  });
});
