import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { qieChainId } from "@/lib/api/chain-id";
import { TtlCache } from "@/lib/api/ttl-cache";
import {
  aggregateOverview,
  overviewTable,
  OVERVIEW_RANGES,
  type OverviewAggregate,
  type OverviewNet,
  type OverviewRange,
} from "@/lib/overview/aggregate";

// The Overview page, worked out on the server: the browser gets the figures
// and one page of the table, not every deployment ever recorded. The rows
// come from lib/api/deployment-feed.server.ts (cached a minute); the figures
// for a range and network are cached a minute too.

const scope = {
  range: z
    .number()
    .int()
    .refine((r): r is OverviewRange => (OVERVIEW_RANGES as readonly number[]).includes(r), {
      message: "Range is 7, 30, 90 or 180 days.",
    }),
  net: z.union([z.literal("all"), qieChainId]),
};

export type OverviewGap = { chainId: number; gap: "capped" | "indexing" | "unreadable" };

export interface OverviewAnswer extends OverviewAggregate {
  /** Networks whose rows are incomplete, and why. Empty when nothing is missing. */
  gaps: OverviewGap[];
  /** When the server computed this, epoch ms. */
  at: number;
}

const answers = new TtlCache<OverviewAnswer>(60_000, 16);

const relevant = (gaps: OverviewGap[], net: OverviewNet) =>
  net === "all" ? gaps : gaps.filter((g) => g.chainId === net);

export const getOverview = createServerFn({ method: "GET" })
  .inputValidator(z.object(scope))
  .handler(async ({ data }): Promise<OverviewAnswer> => {
    const range = data.range as OverviewRange;
    const net = data.net as OverviewNet;
    return answers.getOrLoad(`${range}:${net}`, async () => {
      const { deploymentFeed } = await import("@/lib/api/deployment-feed.server");
      const feed = await deploymentFeed();
      const now = Math.floor(Date.now() / 1000);
      return {
        ...aggregateOverview(feed.deployments, { range, net, now }),
        gaps: relevant(feed.gaps, net),
        at: Date.now(),
      };
    });
  });

export const getOverviewTable = createServerFn({ method: "GET" })
  .inputValidator(
    z.object({
      ...scope,
      view: z.enum(["all", "period", "mine"]),
      query: z.string().max(120),
      desc: z.boolean(),
      page: z.number().int().min(0).max(100_000),
      me: z
        .string()
        .regex(/^0x[a-fA-F0-9]{40}$/)
        .optional(),
      all: z.boolean().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { deploymentFeed } = await import("@/lib/api/deployment-feed.server");
    const feed = await deploymentFeed();
    const now = Math.floor(Date.now() / 1000);
    const { range, net, ...q } = data;
    return overviewTable(
      feed.deployments,
      { range: range as OverviewRange, net: net as OverviewNet, now },
      q,
    );
  });
