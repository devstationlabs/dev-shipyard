import { useCallback } from "react";
import { trackTx, watchTx } from "@/lib/tx-tracker";
import { useQueries, useQuery } from "@tanstack/react-query";
import { decodeEventLog, erc20Abi, type PublicClient } from "viem";
import { useAccount, useConfig, usePublicClient, useSwitchChain, useWriteContract } from "wagmi";
import { getAccount, getPublicClient } from "wagmi/actions";
import { devStationMarketplaceAbi } from "@/lib/abis/devStationMarketplace";
import {
  isContractConfigured,
  isDefaultMarketplace,
  marketplaceAddress,
  qusdcAddress,
} from "@/lib/contracts";
import { chainCapabilities } from "@/lib/onchain/capabilities";
import { useNetworkPref } from "@/lib/active-chain";
import { ensureGrant, fetchWithGrant } from "@/lib/agent-access/grant";
import { bundleHash, bundleProblem, publishProblem, type Bundle } from "@/lib/marketplace/bundle";
import {
  clearPendingUpload,
  loadPendingUpload,
  savePendingUpload,
  sendUpload,
  UploadPendingError,
  UploadRefused,
} from "@/lib/marketplace/pending-uploads";
import {
  currencyCode,
  currencyFromCode,
  kindCode,
  kindFromCode,
  modelCode,
  listingId,
  modelFromCode,
  parseMetadata,
  serializeMetadata,
  type Currency,
  type ListingKind,
  type ListingMetadata,
  type PricingModel,
} from "@/lib/marketplace/listing";
import {
  allowanceToApprove,
  hasMaxPriceVariants,
  networkMismatchProblem,
  payCall,
} from "@/lib/marketplace/pay-call";
import { readPurchased } from "@/lib/marketplace/library";
import {
  MARKET_CHAIN_IDS,
  marketIdSet,
  mergeByChain,
  needsNetworkSwitch,
} from "@/lib/marketplace/networks";

// DevStationMarketplace from the browser: reads, the payment flows, and the
// file upload and download that go with them.
//
// The marketplace is deployed once per network. useMarketplace() works with
// one of them: the network the user has selected, or the one a caller names
// (a listing's page names its listing's network, so buying a Mainnet listing
// pays on Mainnet whatever network the console is showing). The catalog reads
// all of them at once through useAllMarketSummaries().
//
// Every write waits for its receipt before returning. The pages refetch right
// after, and reading before the transaction is mined would show a purchase as
// not yet made, which is exactly when someone clicks Buy a second time.

export interface MarketSummary {
  id: number;
  /** The network this listing lives on: where it is bought, tipped and paid. */
  chainId: number;
  creator: string;
  price: bigint;
  createdAt: number;
  featuredUntil: number;
  sales: number;
  deploys: number;
  kind: ListingKind;
  currency: Currency;
  model: PricingModel;
  active: boolean;
  hidden: boolean;
  name: string;
}

export interface MarketListing extends MarketSummary {
  description: string;
  metadata: ListingMetadata;
  contentHash: `0x${string}`;
}

/** QIE's gas estimate is unreliable for storage-heavy writes (see
 *  ONCHAIN_WRITE_GAS), so every write carries an explicit, generous limit.
 *  Unused gas is refunded; too little loses the transaction. */
function publishGas(textBytes: number): bigint {
  return 900_000n + BigInt(Math.ceil(textBytes / 32)) * 25_000n;
}
const PAY_GAS = 350_000n;
const APPROVE_GAS = 120_000n;

interface RawListing {
  creator: string;
  price: bigint;
  createdAt: bigint;
  featuredUntil: bigint;
  sales: bigint;
  deploys: bigint;
  kind: number;
  currency: number;
  model: number;
  active: boolean;
  hidden: boolean;
  contentHash: `0x${string}`;
  name: string;
  description: string;
  metadataJson: string;
}

function toSummary(
  chainId: number,
  id: number,
  raw: Omit<RawListing, "contentHash" | "description" | "metadataJson">,
): MarketSummary {
  return {
    id,
    chainId,
    creator: raw.creator,
    price: raw.price,
    createdAt: Number(raw.createdAt) * 1000,
    featuredUntil: Number(raw.featuredUntil) * 1000,
    sales: Number(raw.sales),
    deploys: Number(raw.deploys),
    kind: kindFromCode(Number(raw.kind)),
    currency: currencyFromCode(Number(raw.currency)),
    model: modelFromCode(Number(raw.model)),
    active: raw.active,
    hidden: raw.hidden,
    name: raw.name,
  };
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  return ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
}

// The reads below are shared by the one-network hook and the all-network
// ones, under the same query keys, so a listing read for the catalog is the
// same cached answer its own page reads (and a refetch after a purchase
// updates both).

const summariesKey = (chainId: number) => ["marketplace", "summaries", chainId] as const;
const purchasesKey = (chainId: number, address: string | undefined) =>
  ["marketplace", "purchases", chainId, address] as const;

/** Every listing on one network's marketplace, tagged with that network. */
async function readSummaries(
  client: PublicClient,
  contract: `0x${string}`,
  chainId: number,
): Promise<MarketSummary[]> {
  const page = (await client.readContract({
    address: contract,
    abi: devStationMarketplaceAbi,
    functionName: "listSummaries",
    args: [0n, 500n],
  })) as ReadonlyArray<
    { id: bigint } & Omit<RawListing, "contentHash" | "description" | "metadataJson">
  >;
  return page.map((row) => toSummary(chainId, Number(row.id), row));
}

/** One listing in full. Throws when it cannot be read, whatever the reason. */
async function readListingOrThrow(
  client: PublicClient,
  contract: `0x${string}`,
  chainId: number,
  id: number,
): Promise<MarketListing> {
  const raw = (await client.readContract({
    address: contract,
    abi: devStationMarketplaceAbi,
    functionName: "getListing",
    args: [BigInt(id)],
  })) as RawListing;
  return {
    ...toSummary(chainId, id, raw),
    description: raw.description,
    metadata: parseMetadata(raw.metadataJson),
    contentHash: raw.contentHash,
  };
}

/** One listing in full, or null when it does not exist on that network. */
async function readListing(
  client: PublicClient,
  contract: `0x${string}`,
  chainId: number,
  id: number,
): Promise<MarketListing | null> {
  try {
    return await readListingOrThrow(client, contract, chainId, id);
  } catch {
    return null;
  }
}

async function readIdList(
  client: PublicClient,
  contract: `0x${string}`,
  functionName: "purchasesOf" | "listingsByCreator",
  address: `0x${string}`,
): Promise<number[]> {
  return (
    (await client.readContract({
      address: contract,
      abi: devStationMarketplaceAbi,
      functionName,
      args: [address],
    })) as readonly bigint[]
  ).map(Number);
}

/** A network's public client, or null when DevStation has no marketplace there. */
function marketClient(
  config: ReturnType<typeof useConfig>,
  chainId: number,
): { client: PublicClient; contract: `0x${string}` } | null {
  const contract = marketplaceAddress(chainId);
  if (!isContractConfigured(contract)) return null;
  const client = getPublicClient(config, { chainId }) as PublicClient | undefined;
  return client ? { client, contract } : null;
}

/** Every network's listings in one list, each tagged with its network. A
 *  network that fails to answer leaves the others showing. */
export function useAllMarketSummaries() {
  const config = useConfig();
  const results = useQueries({
    queries: MARKET_CHAIN_IDS.map((chainId) => {
      const market = marketClient(config, chainId);
      return {
        queryKey: summariesKey(chainId),
        enabled: !!market,
        staleTime: 30_000,
        queryFn: () => readSummaries(market!.client, market!.contract, chainId),
      };
    }),
  });
  const summaries = mergeByChain(
    MARKET_CHAIN_IDS.map((chainId, i) => ({ chainId, rows: results[i]?.data })),
  );
  return {
    summaries,
    loading: results.some((r) => r.isLoading),
    configured: MARKET_CHAIN_IDS.some((chainId) => !!marketClient(config, chainId)),
  };
}

/** What the connected wallet has bought, on every network, as catalog ids
 *  (m-<n>, m-<chain>-<n>). */
export function useAllMarketPurchases() {
  const config = useConfig();
  const { address } = useAccount();
  const results = useQueries({
    queries: MARKET_CHAIN_IDS.map((chainId) => {
      const market = marketClient(config, chainId);
      return {
        queryKey: purchasesKey(chainId, address),
        enabled: !!market && !!address,
        staleTime: 30_000,
        queryFn: () => readIdList(market!.client, market!.contract, "purchasesOf", address!),
      };
    }),
  });
  return {
    address,
    ids: marketIdSet(MARKET_CHAIN_IDS.map((chainId, i) => ({ chainId, ids: results[i]?.data }))),
    loading: results.some((r) => r.isLoading),
    /** The first network that could not be read: its purchases are missing. */
    error: results.find((r) => r.error)?.error ?? null,
    refetch: () => Promise.all(results.map((r) => r.refetch())),
  };
}

/** Everything the connected wallet bought, on every network, read from its
 *  purchase record (purchasesOf, then getListing for each) so a listing that
 *  was since deactivated or hidden still shows: its files stay the buyer's.
 *  See lib/marketplace/library.ts. */
export function useLibrary() {
  const config = useConfig();
  const { address } = useAccount();
  const results = useQueries({
    queries: MARKET_CHAIN_IDS.map((chainId) => {
      const market = marketClient(config, chainId);
      return {
        queryKey: [...purchasesKey(chainId, address), "listings"] as const,
        enabled: !!market && !!address,
        staleTime: 10_000,
        retry: 1,
        queryFn: async () =>
          readPurchased(
            await readIdList(market!.client, market!.contract, "purchasesOf", address!),
            (id) => readListingOrThrow(market!.client, market!.contract, chainId, id),
          ),
      };
    }),
  });
  const failed = MARKET_CHAIN_IDS.filter((_, i) => !!results[i]?.error);
  return {
    address,
    listings: results.flatMap((r) => r.data ?? []),
    loading: results.some((r) => r.isLoading),
    /** Networks whose purchases could not be read (the list is incomplete). */
    failed,
    refetch: () => Promise.all(results.map((r) => r.refetch())),
  };
}

/** A market listing's description, read on demand from its own network: the
 *  summaries leave the long strings out. */
export function useMarketDescription(chainId: number, id: number, enabled: boolean) {
  const config = useConfig();
  const market = marketClient(config, chainId);
  return useQuery({
    queryKey: ["marketplace", "description", chainId, id],
    enabled: enabled && !!market,
    staleTime: 5 * 60_000,
    queryFn: async () =>
      (await readListing(market!.client, market!.contract, chainId, id))?.description ?? "",
  });
}

export function useMarketplace(chainOverride?: number) {
  const config = useConfig();
  const { address, chainId: walletChainId } = useAccount();
  const preferredChainId = useNetworkPref((s) => s.preferredChainId);
  const chainId = chainOverride ?? preferredChainId;
  const contract = marketplaceAddress(chainId);
  const configured = isContractConfigured(contract);
  const qusdc = qusdcAddress(chainId);
  const client = usePublicClient({ chainId }) as PublicClient | undefined;
  const { writeContractAsync } = useWriteContract();
  const { switchChainAsync } = useSwitchChain();

  const summaries = useQuery({
    queryKey: summariesKey(chainId),
    enabled: configured && !!client,
    staleTime: 30_000,
    queryFn: () => readSummaries(client!, contract, chainId),
  });

  const fetchListing = useCallback(
    async (id: number): Promise<MarketListing | null> => {
      if (!configured || !client) return null;
      return readListing(client, contract, chainId, id);
    },
    [chainId, client, configured, contract],
  );

  const readIds = (functionName: "purchasesOf" | "listingsByCreator") => () =>
    readIdList(client!, contract, functionName, address!);

  const purchases = useQuery({
    queryKey: purchasesKey(chainId, address),
    enabled: configured && !!client && !!address,
    staleTime: 30_000,
    queryFn: readIds("purchasesOf"),
  });

  const mine = useQuery({
    queryKey: ["marketplace", "mine", chainId, address],
    enabled: configured && !!client && !!address,
    staleTime: 30_000,
    queryFn: readIds("listingsByCreator"),
  });

  const readPending = (token: `0x${string}`) =>
    client!.readContract({
      address: contract,
      abi: devStationMarketplaceAbi,
      functionName: "pending",
      args: [token, address!],
    }) as Promise<bigint>;

  const earnings = useQuery({
    queryKey: ["marketplace", "pending", chainId, address],
    enabled: configured && !!client && !!address,
    staleTime: 15_000,
    queryFn: async (): Promise<Record<Currency, bigint>> => ({
      QIE: await readPending("0x0000000000000000000000000000000000000000"),
      QUSDC: isContractConfigured(qusdc) ? await readPending(qusdc) : 0n,
    }),
  });

  const featuredPrices = useQuery({
    queryKey: ["marketplace", "featured-price", chainId],
    enabled: configured && !!client,
    staleTime: 60_000,
    queryFn: async (): Promise<Record<Currency, bigint>> => {
      const read = (code: number) =>
        client!.readContract({
          address: contract,
          abi: devStationMarketplaceAbi,
          functionName: "featuredPricePerDay",
          args: [code],
        }) as Promise<bigint>;
      return { QIE: await read(0), QUSDC: await read(1) };
    },
  });

  const hasAccess = useCallback(
    async (id: number): Promise<boolean> => {
      if (!configured || !client || !address) return false;
      const access = (await client.readContract({
        address: contract,
        abi: devStationMarketplaceAbi,
        functionName: "hasAccess",
        args: [BigInt(id), address],
      })) as boolean;
      if (access) return true;
      // The deployed contract answers false for a hidden listing even to a
      // buyer who paid; the purchase record survives, and so does their
      // access (the download route applies the same rule).
      const bought = (await client.readContract({
        address: contract,
        abi: devStationMarketplaceAbi,
        functionName: "purchasesOf",
        args: [address],
      })) as readonly bigint[];
      return bought.some((p) => p === BigInt(id));
    },
    [address, client, configured, contract],
  );

  const mined = useCallback(
    async (hash: `0x${string}`) => {
      const receipt = await client!.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("The transaction failed on-chain.");
      return receipt;
    },
    [client],
  );

  // Every write below names `chainId`: the listing's own network, or the one
  // the page shows. A wallet on another network is asked to switch first
  // (the button says so: "Switch to QIE Mainnet to buy"), and the network is
  // checked again afterwards from the wallet's live state, not from this
  // render's. A wallet that refuses, or ends up anywhere else, is stopped
  // with a plain message rather than left to sign for a chain where the
  // marketplace address holds nothing (or a different contract), which would
  // send the payment to the wrong place.
  const requireReady = useCallback(async () => {
    if (!configured || !client) throw new Error("The marketplace is not live on this network yet.");
    if (!address) throw new Error("Connect a wallet first.");
    if (needsNetworkSwitch(getAccount(config).chainId, chainId)) {
      await switchChainAsync({ chainId });
    }
    const mismatch = networkMismatchProblem(getAccount(config).chainId, chainId);
    if (mismatch) throw new Error(mismatch);
  }, [address, chainId, client, config, configured, switchChainAsync]);

  /** Whether this network's deployed marketplace has the `…WithMaxPrice`
   *  calls (see pay-call.ts). Read once per contract from its bytecode. */
  const maxPriceSupport = useQuery({
    queryKey: ["marketplace", "max-price", chainId, contract],
    enabled: configured && !!client,
    staleTime: Infinity,
    // The default deployments are known (lib/onchain/capabilities.ts, pinned
    // against their bytecode); one set by env is read from its code.
    queryFn: async () =>
      isDefaultMarketplace(chainId)
        ? chainCapabilities(chainId).marketplace.hasMaxPrice
        : hasMaxPriceVariants(await client!.getCode({ address: contract })),
  });
  const supportsMaxPrice = useCallback(async (): Promise<boolean> => {
    if (maxPriceSupport.data !== undefined) return maxPriceSupport.data;
    return (await maxPriceSupport.refetch()).data ?? false;
  }, [maxPriceSupport]);

  /** Makes sure the marketplace may pull `amount` QUSDC, asking once if not. */
  const ensureAllowance = useCallback(
    async (amount: bigint, maxPrice: boolean) => {
      if (amount === 0n) return;
      if (!isContractConfigured(qusdc)) throw new Error("QUSDC is not available on this network.");
      const current = (await client!.readContract({
        address: qusdc,
        abi: erc20Abi,
        functionName: "allowance",
        args: [address!, contract],
      })) as bigint;
      const approve = allowanceToApprove({ current, amount, maxPrice });
      if (approve === null) return;
      const balance = (await client!.readContract({
        address: qusdc,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [address!],
      })) as bigint;
      if (balance < amount) throw new Error("Not enough QUSDC in this wallet.");
      await mined(
        await writeContractAsync({
          chainId,
          address: qusdc,
          abi: erc20Abi,
          functionName: "approve",
          args: [contract, approve],
          gas: APPROVE_GAS,
        }),
      );
    },
    [address, chainId, client, contract, mined, qusdc, writeContractAsync],
  );

  /** Sends a payable call in the listing's currency: QIE as value, QUSDC after
   *  approval, capped at the quoted amount where the contract can cap it. */
  const pay = useCallback(
    async (
      functionName: "buy" | "recordDeploy" | "tip" | "feature",
      args: readonly bigint[],
      currency: Currency,
      amount: bigint,
    ) => {
      await requireReady();
      const maxPrice = await supportsMaxPrice();
      if (currency === "QUSDC") await ensureAllowance(amount, maxPrice);
      const call = payCall({ functionName, args, currency, amount, maxPrice });
      return mined(
        await writeContractAsync({
          chainId,
          address: contract,
          abi: devStationMarketplaceAbi,
          functionName: call.functionName,
          args: call.args as never,
          value: call.value,
          gas: PAY_GAS,
        }),
      );
    },
    [chainId, contract, ensureAllowance, mined, requireReady, supportsMaxPrice, writeContractAsync],
  );

  const uploadFiles = useCallback(
    async (id: number, files: Bundle) => {
      const send = () =>
        sendUpload(() =>
          fetchWithGrant("/api/listings", {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ chainId, id, files }),
          }),
        );
      try {
        await send();
      } catch (e) {
        // The sign-in cookie names the wallet that last signed, which is not
        // necessarily the one connected now (switching accounts keeps the
        // cookie). Sign once as the current wallet and try again before
        // believing "not the creator".
        if (!(e instanceof UploadRefused) || e.reason !== "not_creator") throw e;
        if (!(await ensureGrant())) throw e;
        await send();
      }
      await clearPendingUpload(chainId, await bundleHash(files));
    },
    [chainId],
  );

  /** A copy of a listing's files still waiting to upload from this browser. */
  const pendingFiles = useCallback(
    (listing: Pick<MarketListing, "contentHash">) =>
      loadPendingUpload(chainId, listing.contentHash),
    [chainId],
  );

  /** Uploads the files this browser kept for a listing whose upload failed. */
  const finishUpload = useCallback(
    async (listing: Pick<MarketListing, "id" | "contentHash">) => {
      const files = await loadPendingUpload(chainId, listing.contentHash);
      if (!files) throw new Error("This browser has no saved copy of the listing's files.");
      try {
        await uploadFiles(listing.id, files);
      } catch (e) {
        // A refusal no retry can change: stop offering the button.
        if (e instanceof UploadRefused && e.permanent) {
          await clearPendingUpload(chainId, listing.contentHash);
        }
        throw e;
      }
    },
    [chainId, uploadFiles],
  );

  /** A listing's files, checked against the hash recorded on-chain. */
  const contractOwner = useQuery({
    queryKey: ["marketplace", "owner", chainId],
    enabled: configured && !!client,
    staleTime: 5 * 60_000,
    queryFn: () =>
      client!.readContract({
        address: contract,
        abi: devStationMarketplaceAbi,
        functionName: "owner",
      }) as Promise<string>,
  });

  const downloadFiles = useCallback(
    async (listing: Pick<MarketListing, "id" | "contentHash">): Promise<Bundle> => {
      const url = `/api/listings?chainId=${chainId}&id=${listing.id}`;
      const res = await fetchWithGrant(url);
      const body = await readJson(res);
      if (!res.ok) throw new Error(String(body.message ?? "Downloading the files failed."));
      const files = body.files as Bundle;
      if (bundleProblem(files)) throw new Error("The files that came back are not valid.");
      if ((await bundleHash(files)).toLowerCase() !== listing.contentHash.toLowerCase()) {
        throw new Error("These files do not match what was listed. Nothing was opened.");
      }
      return files;
    },
    [chainId],
  );

  const publish = useCallback(
    async (input: {
      kind: ListingKind;
      currency: Currency;
      model: PricingModel;
      price: bigint;
      name: string;
      description: string;
      metadata: ListingMetadata;
      files: Bundle;
    }): Promise<{ id: number }> => {
      await requireReady();
      const problem = publishProblem(input.files);
      if (problem) throw new Error(problem);
      const contentHash = await bundleHash(input.files);
      // Kept until the server confirms it has the files: see pending-uploads.ts.
      // A copy already waiting for an earlier listing with these same files is
      // left alone if this attempt never reaches the chain.
      const hadCopy = (await loadPendingUpload(chainId, contentHash)) !== null;
      const saved = await savePendingUpload(chainId, contentHash, input.files);
      const metadataJson = serializeMetadata(input.metadata);
      const textBytes = new TextEncoder().encode(
        input.name + input.description + metadataJson,
      ).length;
      const forget = async () => {
        if (saved && !hadCopy) await clearPendingUpload(chainId, contentHash);
      };
      // The saved copy is dropped only when nothing can be on chain: the wallet
      // never sent the transaction, or its receipt says it reverted. A timeout
      // or a flaky RPC while waiting may still end in a mined listing, so the
      // copy stays for Finish upload.
      let hash: `0x${string}`;
      try {
        hash = await writeContractAsync({
          chainId,
          address: contract,
          abi: devStationMarketplaceAbi,
          functionName: "publish",
          args: [
            kindCode(input.kind),
            currencyCode(input.currency),
            modelCode(input.model),
            input.price,
            input.name,
            input.description,
            metadataJson,
            contentHash,
          ],
          gas: publishGas(textBytes),
        });
      } catch (e) {
        await forget();
        throw e;
      }
      // Followed outside this page too: after a reload the person still
      // hears the listing is on chain (its files wait for Finish upload).
      void trackTx({
        hash,
        chainId,
        kind: "listing",
        title: `Publish ${input.name} on the marketplace`,
        origin: "marketplace",
        from: address,
      });
      const unwatch = watchTx(hash);
      const receipt = await client!
        .waitForTransactionReceipt({ hash })
        .finally(() => setTimeout(unwatch, 1_000));
      if (receipt.status !== "success") {
        await forget();
        throw new Error("The transaction failed on-chain.");
      }
      let id: number | null = null;
      for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== contract.toLowerCase()) continue;
        try {
          const event = decodeEventLog({
            abi: devStationMarketplaceAbi,
            data: log.data,
            topics: log.topics,
          });
          if (event.eventName === "ListingPublished")
            id = Number((event.args as { id: bigint }).id);
        } catch {
          // Not one of ours.
        }
      }
      if (id === null)
        throw new Error("Published, but the listing id could not be read from the receipt.");
      try {
        await uploadFiles(id, input.files);
      } catch (e) {
        if (e instanceof UploadRefused && e.permanent) {
          // Retrying the same files cannot succeed, so no Finish upload button.
          await clearPendingUpload(chainId, contentHash);
          throw new Error(
            `Your listing is on chain as ${listingId("market", id, chainId)}, but its files were refused: ${e.message}.`,
          );
        }
        throw new UploadPendingError(
          id,
          (e instanceof Error ? e.message : "the server did not answer").replace(/\.$/, ""),
          saved || hadCopy,
        );
      }
      return { id };
    },
    [address, chainId, client, contract, requireReady, uploadFiles, writeContractAsync],
  );

  const update = useCallback(
    async (id: number, price: bigint, active: boolean, metadata: ListingMetadata) => {
      await requireReady();
      const metadataJson = serializeMetadata(metadata);
      return mined(
        await writeContractAsync({
          chainId,
          address: contract,
          abi: devStationMarketplaceAbi,
          functionName: "update",
          args: [BigInt(id), price, active, metadataJson],
          gas: publishGas(new TextEncoder().encode(metadataJson).length),
        }),
      );
    },
    [chainId, contract, mined, requireReady, writeContractAsync],
  );

  /** Owner only: the cost of one day of featured placement, per currency. */
  const setFeaturedPrice = useCallback(
    async (currency: Currency, perDay: bigint) => {
      await requireReady();
      return mined(
        await writeContractAsync({
          chainId,
          address: contract,
          abi: devStationMarketplaceAbi,
          functionName: "setFeaturedPrice",
          args: [currency === "QIE" ? 0 : 1, perDay],
          gas: 120_000n,
        }),
      );
    },
    [chainId, contract, mined, requireReady, writeContractAsync],
  );

  const withdraw = useCallback(
    async (currency: Currency) => {
      await requireReady();
      return mined(
        await writeContractAsync({
          chainId,
          address: contract,
          abi: devStationMarketplaceAbi,
          functionName: "withdraw",
          args: [currency === "QIE" ? "0x0000000000000000000000000000000000000000" : qusdc],
          gas: 200_000n,
        }),
      );
    },
    [chainId, contract, mined, qusdc, requireReady, writeContractAsync],
  );

  const buy = useCallback(
    (listing: MarketSummary) => pay("buy", [BigInt(listing.id)], listing.currency, listing.price),
    [pay],
  );
  const recordDeploy = useCallback(
    (listing: MarketSummary) =>
      pay(
        "recordDeploy",
        [BigInt(listing.id)],
        listing.currency,
        address?.toLowerCase() === listing.creator.toLowerCase() ? 0n : listing.price,
      ),
    [address, pay],
  );
  const tip = useCallback(
    (listing: MarketSummary, amount: bigint) =>
      pay("tip", [BigInt(listing.id), amount], listing.currency, amount),
    [pay],
  );
  const feature = useCallback(
    (listing: MarketSummary, days: number) => {
      const perDay = featuredPrices.data?.[listing.currency] ?? 0n;
      if (perDay === 0n) throw new Error("Featuring is not open yet for this currency.");
      return pay(
        "feature",
        [BigInt(listing.id), BigInt(days)],
        listing.currency,
        perDay * BigInt(days),
      );
    },
    [featuredPrices.data, pay],
  );

  return {
    chainId,
    address,
    configured,
    contract,
    qusdcAvailable: isContractConfigured(qusdc),
    /** Set while the wallet is on another network: every write asks it to
     *  switch first, and refuses if it does not. */
    networkProblem: address ? networkMismatchProblem(walletChainId, chainId) : null,
    /** The wallet must change network before paying here. */
    needsSwitch: !!address && needsNetworkSwitch(walletChainId, chainId),
    summaries: summaries.data ?? [],
    loading: summaries.isLoading,
    refetchSummaries: summaries.refetch,
    purchases: purchases.data ?? [],
    refetchPurchases: purchases.refetch,
    mine: mine.data ?? [],
    refetchMine: mine.refetch,
    earnings: earnings.data ?? { QIE: 0n, QUSDC: 0n },
    refetchEarnings: earnings.refetch,
    featuredPrices: featuredPrices.data ?? { QIE: 0n, QUSDC: 0n },
    refetchFeaturedPrices: featuredPrices.refetch,
    /** The marketplace contract's owner (sets featured prices). */
    contractOwner: contractOwner.data ?? null,
    fetchListing,
    hasAccess,
    publish,
    uploadFiles,
    pendingFiles,
    finishUpload,
    downloadFiles,
    update,
    setFeaturedPrice,
    withdraw,
    buy,
    recordDeploy,
    tip,
    feature,
  };
}
