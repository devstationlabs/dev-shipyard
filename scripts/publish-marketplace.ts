// Publishes the paid listings in marketplace-content/paid to DevStationMarketplace
// on QIE Mainnet from DevStation's wallet, then stores their files with the
// console so buyers can download them.
//
// For each listing: hash the files, publish (unless a listing with the same
// files is already live under this wallet), upload the files through the
// console's /api/listings exactly as a creator's browser does (sign in once at
// /api/access, then PUT), then download them back and check the hash, so what
// buyers get is exactly what the chain lists. Run it again at any time: a
// listing that is already live is only re-uploaded, never published twice.
//
// Usage:
//   bun run scripts/publish-marketplace.ts --dry-run          show what would happen
//   bun run scripts/publish-marketplace.ts [slug ...]          publish all, or the named ones
//
// Reads PRIVATE_KEY from .env.local (or the environment) and never prints it.
// CONSOLE_URL picks the console (default https://console.devstation.online).

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  defineChain,
  formatUnits,
  http,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { agentStartMessage } from "../src/lib/agent-access/request-auth";
import { devStationMarketplaceAbi } from "../src/lib/abis/devStationMarketplace";
import {
  bundleHash,
  bundleProblem,
  publishProblem,
  type Bundle,
} from "../src/lib/marketplace/bundle";
import { sendUpload } from "../src/lib/marketplace/pending-uploads";
import {
  currencyCode,
  kindCode,
  modelCode,
  parsePrice,
  serializeMetadata,
  type Currency,
  type ListingKind,
} from "../src/lib/marketplace/listing";

const ROOT = resolve(import.meta.dirname, "..");
const PAID = join(ROOT, "marketplace-content", "paid");
/** DevStationMarketplace on QIE Mainnet (src/lib/contracts.ts). */
const MARKETPLACE = "0xeeae4de6198cbcc837240115e86554c6968ba51d" as const;

const qieMainnet = defineChain({
  id: 1990,
  name: "QIE Mainnet",
  nativeCurrency: { name: "QIE", symbol: "QIE", decimals: 18 },
  rpcUrls: {
    default: { http: ["https://rpc5mainnet.qie.digital/", "https://rpc1mainnet.qie.digital/"] },
  },
});

interface Manifest {
  kind: ListingKind;
  name: string;
  description: string;
  currency: Currency;
  price: string;
  category: string;
  tags: string[];
  version: string;
  readme: string;
}

function envFile(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match) out[match[1]] = match[2].trim().replace(/^["']|["']$/g, "");
  }
  return out;
}

function readBundle(dir: string): Bundle {
  const files: Bundle = {};
  const walk = (current: string) => {
    for (const name of readdirSync(current).sort()) {
      const full = join(current, name);
      if (statSync(full).isDirectory()) walk(full);
      else files[relative(dir, full).split(sep).join("/")] = readFileSync(full, "utf8");
    }
  };
  walk(dir);
  return files;
}

/** Same allowance as the site's publish (useMarketplace.publishGas). */
function publishGas(textBytes: number): bigint {
  return 900_000n + BigInt(Math.ceil(textBytes / 32)) * 25_000n;
}

/** Signs in to the console once, as a creator's browser does, and returns the
 *  session cookie that /api/listings accepts. */
async function signIn(
  consoleUrl: string,
  account: ReturnType<typeof privateKeyToAccount>,
): Promise<string> {
  const domain = new URL(consoleUrl).host;
  const issuedAt = Date.now();
  const nonce = randomBytes(16).toString("hex");
  const signature = await account.signMessage({
    message: agentStartMessage({ address: account.address, issuedAt, domain, nonce }),
  });
  const res = await fetch(`${consoleUrl}/api/access`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ address: account.address, signature, issuedAt, domain, nonce }),
  });
  const cookie = res.headers.get("set-cookie")?.split(";")[0];
  if (!res.ok || !cookie) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(`Signing in to ${consoleUrl} failed: ${body.message ?? res.status}`);
  }
  return cookie;
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const only = args.filter((a) => !a.startsWith("--"));

  const local = envFile(join(ROOT, ".env.local"));
  const key = process.env.PRIVATE_KEY || local.PRIVATE_KEY;
  const consoleUrl = (process.env.CONSOLE_URL || "https://console.devstation.online").replace(
    /\/+$/,
    "",
  );
  if (!key) throw new Error("PRIVATE_KEY is not set in the environment or .env.local.");

  const account = privateKeyToAccount((key.startsWith("0x") ? key : `0x${key}`) as `0x${string}`);
  const publicClient = createPublicClient({ chain: qieMainnet, transport: http() });
  const wallet = createWalletClient({ account, chain: qieMainnet, transport: http() });
  const balance = await publicClient.getBalance({ address: account.address });
  console.log(`publisher ${account.address}, ${formatUnits(balance, 18)} QIE`);
  // Signed in before anything goes on chain, so a wrong CONSOLE_URL or a
  // console that will not accept this wallet stops the run before it spends
  // gas publishing a listing whose files then cannot be uploaded.
  const session = dryRun ? "" : await signIn(consoleUrl, account);

  // What this wallet already has listed, by content hash.
  const mine = (await publicClient.readContract({
    address: MARKETPLACE,
    abi: devStationMarketplaceAbi,
    functionName: "listingsByCreator",
    args: [account.address],
  })) as readonly bigint[];
  const existing = new Map<string, { id: number; active: boolean }>();
  for (const id of mine) {
    const listing = (await publicClient.readContract({
      address: MARKETPLACE,
      abi: devStationMarketplaceAbi,
      functionName: "getListing",
      args: [id],
    })) as { contentHash: string; active: boolean; hidden: boolean };
    if (!listing.hidden) {
      existing.set(listing.contentHash.toLowerCase(), { id: Number(id), active: listing.active });
    }
  }

  const slugs = readdirSync(PAID)
    .filter((name) => existsSync(join(PAID, name, "manifest.json")))
    .filter((name) => only.length === 0 || only.includes(name))
    .sort();
  const results: Record<string, unknown> = existsSync(join(PAID, "published.json"))
    ? (JSON.parse(readFileSync(join(PAID, "published.json"), "utf8")) as Record<string, unknown>)
    : {};

  for (const slug of slugs) {
    const manifest = JSON.parse(
      readFileSync(join(PAID, slug, "manifest.json"), "utf8"),
    ) as Manifest;
    const files = readBundle(join(PAID, slug, "files"));
    const problem = bundleProblem(files);
    if (problem) throw new Error(`${slug}: ${problem}`);
    const price = parsePrice(manifest.price, manifest.currency);
    if (price === null || price === 0n)
      throw new Error(`${slug}: price "${manifest.price}" is not a paid price.`);
    const contentHash = await bundleHash(files);
    const metadataJson = serializeMetadata({
      category: manifest.category,
      tags: manifest.tags,
      readme: manifest.readme,
      files: Object.keys(files).sort(),
      version: manifest.version,
    });
    const textBytes = new TextEncoder().encode(
      manifest.name + manifest.description + metadataJson,
    ).length;
    const already = existing.get(contentHash.toLowerCase());

    console.log(
      `\n${slug}: ${manifest.kind} "${manifest.name}", ${manifest.price} ${manifest.currency}, ${Object.keys(files).length} files, ${contentHash}`,
    );
    if (dryRun) {
      console.log(
        already
          ? `  already listed as m-${already.id}`
          : `  would publish with gas ${publishGas(textBytes)}`,
      );
      continue;
    }

    // The 4 MB ceiling is for publishing something new; a listing already on
    // chain is only having its files re-uploaded.
    const tooBigToPublish = already ? null : publishProblem(files);
    if (tooBigToPublish) throw new Error(`${slug}: ${tooBigToPublish}`);

    let id: number;
    let txHash: string | null = null;
    if (already) {
      id = already.id;
      console.log(`  already listed as m-${id}; not publishing again`);
    } else {
      txHash = await wallet.writeContract({
        address: MARKETPLACE,
        abi: devStationMarketplaceAbi,
        functionName: "publish",
        args: [
          kindCode(manifest.kind),
          currencyCode(manifest.currency),
          modelCode("one-time"),
          price,
          manifest.name,
          manifest.description,
          metadataJson,
          contentHash,
        ],
        gas: publishGas(textBytes),
      });
      const receipt = await publicClient.waitForTransactionReceipt({
        hash: txHash as `0x${string}`,
      });
      if (receipt.status !== "success") throw new Error(`${slug}: publish reverted (${txHash}).`);
      let found: number | null = null;
      for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== MARKETPLACE) continue;
        try {
          const event = decodeEventLog({
            abi: devStationMarketplaceAbi,
            data: log.data,
            topics: log.topics,
          });
          if (event.eventName === "ListingPublished")
            found = Number((event.args as { id: bigint }).id);
        } catch {
          // Not a marketplace event.
        }
      }
      if (found === null)
        throw new Error(`${slug}: published in ${txHash}, but no ListingPublished event.`);
      id = found;
      console.log(`  published as m-${id} in ${txHash}`);
    }

    const listingUrl = `${consoleUrl}/api/listings`;
    // Retried like the browser's upload: the console's RPC node may not have
    // seen the block the listing was published in a moment ago.
    await sendUpload(() =>
      fetch(listingUrl, {
        method: "PUT",
        headers: { cookie: session, "content-type": "application/json" },
        body: JSON.stringify({ chainId: qieMainnet.id, id, files }),
      }),
    ).catch((e: Error) => {
      throw new Error(`${slug}: upload refused: ${e.message}`);
    });

    const get = await fetch(`${listingUrl}?chainId=${qieMainnet.id}&id=${id}`, {
      headers: { cookie: session },
    });
    const got = (await get.json().catch(() => ({}))) as { files?: Bundle };
    if (!got.files || (await bundleHash(got.files)).toLowerCase() !== contentHash.toLowerCase()) {
      throw new Error(`${slug}: the stored files do not hash to the listing's content hash.`);
    }
    console.log(`  files stored on ${consoleUrl} and verified against the chain`);
    results[slug] = {
      id,
      listing: `m-${id}`,
      contentHash,
      txHash,
      price: manifest.price,
      currency: manifest.currency,
    };
  }

  if (!dryRun) writeFileSync(join(PAID, "published.json"), `${JSON.stringify(results, null, 2)}\n`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
