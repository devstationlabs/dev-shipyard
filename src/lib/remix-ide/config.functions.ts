import { createServerFn } from "@tanstack/react-start";
import { remixIdeConfig } from "./config";

/** Where the console loads Remix from, or null when this deployment has no
 *  Remix host (the page then embeds Remix's public site, without the wallet). */
export const getRemixIdeOrigin = createServerFn({ method: "GET" }).handler(
  (): { origin: string | null } => ({ origin: remixIdeConfig()?.origin ?? null }),
);
