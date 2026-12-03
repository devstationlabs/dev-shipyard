import { createPublicClient } from "viem";
import { qieTestnet, rpcTransport } from "@/lib/chains";

// Who may have their mainnet deploy gas sponsored at all.
//
// Fresh wallets cost nothing, so a signature, a session and per-wallet limits
// alone let one person mint wallets and drain the sponsor a top-up at a time.
// A wallet now has to show it is more than a minute old in one of two ways:
//
//   - it is linked to a verified account: a hackathon account whose email was
//     proved, or a console account with a verified email; or
//   - it has sent at least one transaction (nonce > 0) on QIE Mainnet or QIE
//     Testnet.
//
// Onboarding. The instant wallet's first funds come from the TESTNET drip
// (api.testnet-drip.ts, "Get test QIE"), a separate endpoint this rule does
// not touch, so a brand-new wallet still gets test QIE and deploys on testnet
// with no history at all. That first testnet deploy (or any testnet
// transaction) is what makes it eligible here. The trade-off: a wallet whose
// very first action is a sponsored MAINNET deploy is now refused until it
// has done one testnet transaction or linked a verified account; it can
// still deploy on mainnet with its own gas.

export interface EligibilityChecks {
  /** Transactions the wallet has sent on QIE Mainnet. */
  mainnetNonce: (wallet: `0x${string}`) => Promise<number>;
  /** The same on QIE Testnet. */
  testnetNonce: (wallet: `0x${string}`) => Promise<number>;
  /** Linked to a hackathon or console account with a verified email. */
  verifiedAccount: (wallet: `0x${string}`) => Promise<boolean>;
}

export type Eligibility =
  | { ok: true; via: "mainnet_history" | "testnet_history" | "verified_account" }
  | { ok: false; reason: "no_history" | "unavailable" };

export const NOT_ELIGIBLE_MESSAGE =
  "Gas sponsorship is for wallets that have been used before. Send one transaction or deploy once on QIE Testnet (Get test QIE is free), or link this wallet to a verified hackathon account, then try again. You can also deploy with your own gas.";

/**
 * Whether `wallet` may be sponsored. Cheapest check first, and the first one
 * that says yes decides. A check that fails (an RPC or the store down) counts
 * as no; when nothing said yes and something failed, the answer is
 * "unavailable" (try again) rather than "no history".
 */
export async function sponsorEligibility(
  wallet: `0x${string}`,
  checks: EligibilityChecks,
): Promise<Eligibility> {
  let failed = false;
  const attempt = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      failed = true;
      console.warn("[devstation] sponsor eligibility check failed:", err);
      return fallback;
    }
  };
  if ((await attempt(() => checks.mainnetNonce(wallet), 0)) > 0) {
    return { ok: true, via: "mainnet_history" };
  }
  if (await attempt(() => checks.verifiedAccount(wallet), false)) {
    return { ok: true, via: "verified_account" };
  }
  if ((await attempt(() => checks.testnetNonce(wallet), 0)) > 0) {
    return { ok: true, via: "testnet_history" };
  }
  return { ok: false, reason: failed ? "unavailable" : "no_history" };
}

let testnetClient: ReturnType<typeof createPublicClient> | null = null;

/** The checks against the real chains and stores. `mainnet` is the sponsor's
 *  own mainnet client, already set up by the route. */
export function liveEligibilityChecks(mainnet: {
  getTransactionCount: (args: { address: `0x${string}` }) => Promise<number>;
}): EligibilityChecks {
  return {
    mainnetNonce: (address) => mainnet.getTransactionCount({ address }),
    testnetNonce: (address) => {
      testnetClient ??= createPublicClient({
        chain: qieTestnet,
        transport: rpcTransport(qieTestnet),
      });
      return testnetClient.getTransactionCount({ address });
    },
    verifiedAccount: async (address) => {
      const [{ userStore }, { accountOf }] = await Promise.all([
        import("@/lib/users/store.server"),
        import("@/lib/accounts.server"),
      ]);
      const store = await userStore();
      const user = store ? await store.byWallet(address) : null;
      if (user?.emailVerified) return true;
      const account = await accountOf(address);
      return !!account?.email?.verifiedAt;
    },
  };
}
