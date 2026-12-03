// The paying wallets' explorer history, as the routes use it. The reading
// itself lives in explorer-spend.ts so tests can exercise it directly while
// route tests replace this module. These are wrappers, not re-exports: Bun
// replaces a re-exported binding in the module it came from too, so a route
// test's stand-in would otherwise reach the tests of explorer-spend itself.
import * as explorer from "./explorer-spend";

export const getSponsorActivityLast24h: typeof explorer.getSponsorActivityLast24h = (...args) =>
  explorer.getSponsorActivityLast24h(...args);
export const getSponsorSpendLast24hWei: typeof explorer.getSponsorSpendLast24hWei = (...args) =>
  explorer.getSponsorSpendLast24hWei(...args);
