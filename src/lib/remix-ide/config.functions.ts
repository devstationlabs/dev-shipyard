import { createServerFn } from "@tanstack/react-start";
import { REMIX_HEALTH_PATH, remixIdeConfig } from "./config";

const HEALTH_TTL_MS = 5 * 60_000;
let health: { origin: string; at: number; up: boolean } | null = null;

/** Whether the Remix host answers as DevStation's (cached for a few minutes).
 *  Before its hostname is set up it does not, and the console then embeds
 *  Remix's public site, without the wallet, instead of a frame that never
 *  loads. */
export async function remixHostUp(origin: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  const now = Date.now();
  if (health && health.origin === origin && now - health.at < HEALTH_TTL_MS) return health.up;
  let up = false;
  try {
    const res = await fetcher(`${origin}${REMIX_HEALTH_PATH}`, {
      signal: AbortSignal.timeout(3000),
      redirect: "manual",
    });
    up = res.ok && (await res.text()).trim() === "devstation-remix-host";
  } catch {
    up = false;
  }
  health = { origin, at: now, up };
  return up;
}

/** Where the console loads Remix from, or null when this deployment has no
 *  working Remix host (the page then embeds Remix's public site, without the
 *  wallet). */
export const getRemixIdeOrigin = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ origin: string | null }> => {
    const origin = remixIdeConfig()?.origin ?? null;
    if (!origin) return { origin: null };
    return { origin: (await remixHostUp(origin)) ? origin : null };
  },
);
