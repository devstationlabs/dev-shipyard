import { afterEach, describe, expect, it } from "bun:test";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  hasSessionSecret,
  MissingSessionSecretError,
  sessionSecret,
} from "./session-secret.server";
import {
  CLAIM_COOKIE,
  grantOwner,
  openClaims,
  sealClaims,
  withOwner,
} from "./agent-access/claims.server";
import { agentStartMessage } from "./agent-access/request-auth";
import { hashCode } from "./users/store.server";
import { Route as AccessRoute } from "@/routes/api.access";

// A deployment without SESSION_SECRET refuses grants and codes, with a clear
// log line, instead of signing them with a key that only one function
// instance knows.

process.env.SESSION_SECRET ??= "test-secret-for-session-secret-tests-00000";
const saved = { secret: process.env.SESSION_SECRET, context: process.env.CONTEXT };
afterEach(() => {
  process.env.SESSION_SECRET = saved.secret;
  if (saved.context === undefined) delete process.env.CONTEXT;
  else process.env.CONTEXT = saved.context;
});

/** As a production deploy with the secret forgotten. */
function deployedWithoutSecret() {
  delete process.env.SESSION_SECRET;
  process.env.CONTEXT = "production";
}

describe("sessionSecret", () => {
  it("is the configured secret wherever it runs", () => {
    expect(sessionSecret({ SESSION_SECRET: "s", NETLIFY: "true" })).toBe("s");
  });

  it("locally, a per-process key that stays the same", () => {
    const a = sessionSecret({});
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(sessionSecret({})).toBe(a);
    expect(hasSessionSecret({})).toBe(true);
  });

  it("deployed without one, throws instead of inventing a key", () => {
    for (const env of [
      { NETLIFY: "true" },
      { CONTEXT: "production" },
      { NODE_ENV: "production" },
    ]) {
      expect(() => sessionSecret(env)).toThrow(MissingSessionSecretError);
      expect(hasSessionSecret(env)).toBe(false);
    }
  });
});

describe("deployed without SESSION_SECRET", () => {
  it("no grant verifies", async () => {
    const wallet = privateKeyToAccount(generatePrivateKey()).address.toLowerCase();
    const sealed = sealClaims(withOwner(null, wallet));
    deployedWithoutSecret();
    expect(openClaims(sealed)).toBeNull();
    expect(await grantOwner(`${CLAIM_COOKIE}=${sealed}`)).toBeNull();
    expect(() => sealClaims(withOwner(null, wallet))).toThrow(MissingSessionSecretError);
  });

  it("no grant is issued: /api/access answers 503 before anything is signed", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const issuedAt = Date.now();
    const domain = "console.devstation.online";
    const nonce = "feedfacefeedfacefeedface";
    const signature = await account.signMessage({
      message: agentStartMessage({ address: account.address, issuedAt, domain, nonce }),
    });
    deployedWithoutSecret();
    const post = (
      AccessRoute as unknown as {
        options: { server: { handlers: { POST: (c: { request: Request }) => Promise<Response> } } };
      }
    ).options.server.handlers.POST;
    const res = await post({
      request: new Request(`https://${domain}/api/access`, {
        method: "POST",
        headers: {
          host: domain,
          "content-type": "application/json",
          "x-forwarded-for": "10.55.0.1",
        },
        body: JSON.stringify({ address: account.address, signature, issuedAt, domain, nonce }),
      }),
    });
    expect(res.status).toBe(503);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("no sign-in code can be keyed", () => {
    deployedWithoutSecret();
    expect(() => hashCode("verify", "a@example.com", "123456")).toThrow(MissingSessionSecretError);
  });
});
