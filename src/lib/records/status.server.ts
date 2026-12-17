// How DevStation's shared services are doing, for the status page and for an
// uptime monitor (GET /api/status?strict=1 answers 503 when anything is off).
//
// Only public facts: whether each service is set up, today's use against its
// cap, the faucet's and sponsor's balances (public on chain anyway) and the
// chains' latest blocks. No keys, wallets of users or addresses.

import { withDeadline } from "@/lib/deadline";
import { formatEther } from "viem";
import { qieMainnet, qieTestnet, rpcTransport } from "@/lib/chains";
import { usageToday, type Service, type ServiceUsage } from "./usage.server";
import { aiConfigured } from "@/lib/ai-provider.server";

export type Health = "ok" | "low" | "exhausted" | "down" | "off";

export interface ServiceStatus {
  health: Health;
  /** One short line, shown as is. */
  note: string;
  used?: number;
  cap?: number;
  balance?: string;
}

export interface StatusReport {
  ok: boolean;
  checkedAt: number;
  services: Record<
    "ai" | "drip" | "sponsor" | "publish" | "testnet" | "mainnet" | "records",
    ServiceStatus
  >;
}

export interface StatusInput {
  aiConfigured: boolean;
  faucet: { configured: boolean; balanceWei: bigint | null; dripWei: bigint };
  /** QIE's own faucet, which the drip falls back to; null when not asked. */
  qieFaucetReady?: boolean | null;
  sponsor: { configured: boolean; balanceWei: bigint | null };
  hostingConfigured: boolean;
  usage: Partial<Record<Service, ServiceUsage>> | null;
  blocks: { testnet: bigint | null; mainnet: bigint | null };
}

const LOW_SHARE = 0.9;

function capped(
  u: ServiceUsage | undefined,
): Pick<ServiceStatus, "used" | "cap"> & { health: Health | null } {
  if (!u) return { health: null };
  const health: Health | null =
    u.used >= u.cap ? "exhausted" : u.used >= u.cap * LOW_SHARE ? "low" : null;
  return { health, used: u.used, cap: u.cap };
}

const qie = (wei: bigint) => `${Number(formatEther(wei)).toFixed(2)} QIE`;

/** Pure: the report from what was gathered. */
export function assessStatus(input: StatusInput, now = Date.now()): StatusReport {
  const u = input.usage;
  const ai = capped(u?.ai);
  const drip = capped(u?.drip);
  const sponsor = capped(u?.sponsor);
  const publish = capped(u?.publish);

  const services: StatusReport["services"] = {
    ai: input.aiConfigured
      ? {
          health: ai.health ?? "ok",
          note: ai.health ? "Near today's capacity" : "Answering",
          used: ai.used,
          cap: ai.cap,
        }
      : { health: "off", note: "Not configured" },
    drip: (() => {
      // DevStation's faucet wallet cannot pay, but QIE's faucet can: test QIE
      // is still available, through QIE.
      const ownCannotPay =
        !input.faucet.configured ||
        (input.faucet.balanceWei !== null && input.faucet.balanceWei < input.faucet.dripWei);
      if (ownCannotPay && input.qieFaucetReady) {
        return {
          health: drip.health ?? ("ok" as Health),
          note: "Sending via QIE's faucet",
          used: drip.used,
          cap: drip.cap,
        };
      }
      if (!input.faucet.configured) return { health: "off" as Health, note: "Not configured" };
      const bal = input.faucet.balanceWei;
      if (bal === null)
        return {
          health: "down" as Health,
          note: "Testnet unreachable",
          used: drip.used,
          cap: drip.cap,
        };
      if (bal < input.faucet.dripWei) {
        return {
          health: "exhausted" as Health,
          note: "Faucet wallet is empty",
          balance: qie(bal),
          used: drip.used,
          cap: drip.cap,
        };
      }
      if (bal < input.faucet.dripWei * 10n) {
        return {
          health: "low" as Health,
          note: "Faucet wallet is low",
          balance: qie(bal),
          used: drip.used,
          cap: drip.cap,
        };
      }
      return {
        health: drip.health ?? "ok",
        note: drip.health ? "Near today's capacity" : "Sending",
        balance: qie(bal),
        used: drip.used,
        cap: drip.cap,
      };
    })(),
    sponsor: (() => {
      if (!input.sponsor.configured) return { health: "off" as Health, note: "Not configured" };
      const bal = input.sponsor.balanceWei;
      if (bal === null)
        return {
          health: "down" as Health,
          note: "Mainnet unreachable",
          used: sponsor.used,
          cap: sponsor.cap,
        };
      const low = bal < 500_000_000_000_000_000n; // 0.5 QIE
      return {
        health: low ? "low" : (sponsor.health ?? "ok"),
        note: low
          ? "Sponsor wallet is low"
          : sponsor.health
            ? "Near today's capacity"
            : "Covering gas",
        balance: qie(bal),
        used: sponsor.used,
        cap: sponsor.cap,
      };
    })(),
    publish: input.hostingConfigured
      ? {
          health: publish.health ?? "ok",
          note: publish.health ? "Near today's capacity" : "Publishing",
          used: publish.used,
          cap: publish.cap,
        }
      : { health: "off", note: "Not configured" },
    testnet:
      input.blocks.testnet === null
        ? { health: "down", note: "No answer from any RPC" }
        : { health: "ok", note: `Block ${input.blocks.testnet.toLocaleString("en-US")}` },
    mainnet:
      input.blocks.mainnet === null
        ? { health: "down", note: "No answer from any RPC" }
        : { health: "ok", note: `Block ${input.blocks.mainnet.toLocaleString("en-US")}` },
    records: u
      ? { health: "ok", note: "Counting" }
      : { health: "down", note: "No shared store: daily caps not enforced" },
  };
  // "off" is a choice (not set up), not a failure.
  const ok = Object.values(services).every((s) => s.health === "ok" || s.health === "off");
  return { ok, checkedAt: now, services };
}

async function block(chain: typeof qieMainnet | typeof qieTestnet): Promise<bigint | null> {
  try {
    const { createPublicClient } = await import("viem");
    const client = createPublicClient({ chain, transport: rpcTransport(chain) });
    return await Promise.race([
      client.getBlockNumber(),
      new Promise<null>((r) => setTimeout(() => r(null), 8_000)),
    ]);
  } catch {
    return null;
  }
}

async function balanceOf(
  client: { getBalance: (a: { address: `0x${string}` }) => Promise<bigint> } | undefined,
  address: `0x${string}` | undefined,
): Promise<bigint | null> {
  if (!client || !address) return null;
  try {
    return await withDeadline(client.getBalance({ address }), 8_000, null);
  } catch {
    return null;
  }
}

/** Whether publishing works end to end: the site store is there, and on
 *  Netlify, the token can register app addresses (without it an app is
 *  stored but its address never opens). */
export async function hostingReady(): Promise<boolean> {
  const [{ siteStore }, hosts] = await Promise.all([
    import("@/lib/publish/sites.server"),
    import("@/lib/publish/app-host.server"),
  ]);
  if (!(await siteStore().catch(() => null))) return false;
  if (!hosts.onNetlify()) return true;
  return (await withDeadline(hosts.addressCheck(), 12_000, "no_access" as const)) === "ready";
}

/** Gather everything and assess it. */
export async function readStatus(): Promise<StatusReport> {
  const [{ faucetClients, faucetConfig }, { sponsorClients, isSponsorConfigured }] =
    await Promise.all([
      import("@/lib/sponsor/faucet.server"),
      import("@/lib/sponsor/wallet.server"),
    ]);
  const faucet = faucetClients();
  const sponsor = sponsorClients(qieMainnet.id);
  const [testnet, mainnet, faucetBal, sponsorBal, usage, qieFaucetReady, hosting] =
    await Promise.all([
      block(qieTestnet),
      block(qieMainnet),
      balanceOf(faucet?.publicClient, faucet?.address),
      balanceOf(sponsor?.publicClient, sponsor?.address),
      withDeadline(usageToday(), 8_000, null).catch(() => null),
      import("@/lib/sponsor/qie-faucet.server").then((m) => m.qieFaucetReady()),
      hostingReady().catch(() => false),
    ]);
  const env = process.env;
  return assessStatus({
    aiConfigured: aiConfigured(env),
    faucet: { configured: !!faucet, balanceWei: faucetBal, dripWei: faucetConfig().dripWei },
    qieFaucetReady,
    sponsor: { configured: isSponsorConfigured(qieMainnet.id), balanceWei: sponsorBal },
    hostingConfigured: hosting,
    usage,
    blocks: { testnet, mainnet },
  });
}
