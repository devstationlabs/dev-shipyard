import { createServerFn } from "@tanstack/react-start";
import { featuredById, featuredWinners, type FeaturedWinner } from "./featured";

// The organiser's published winners, read on the server (their API does not
// answer other sites' browsers) and cached for a few minutes.

const TTL_MS = 5 * 60_000;
const cache = new Map<string, { at: number; winners: FeaturedWinner[] }>();

export const getFeaturedWinners = createServerFn({ method: "GET" })
  .inputValidator((id: string) => {
    if (typeof id !== "string" || !/^[a-z0-9-]{1,60}$/.test(id)) throw new Error("Bad id");
    return id;
  })
  .handler(async ({ data: id }): Promise<FeaturedWinner[]> => {
    const h = featuredById(id);
    if (!h) return [];
    const hit = cache.get(id);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.winners;
    const winners = await featuredWinners(h);
    cache.set(id, { at: Date.now(), winners });
    return winners;
  });
