// The paying wallets' explorer history, as the routes use it. The reading
// itself lives in explorer-spend.ts so tests can exercise it directly while
// route tests replace this module.
export {
  getSponsorActivityLast24h,
  getSponsorSpendLast24hWei,
  WindowNotCovered,
  MAX_PAGES,
  PAGE_SIZE,
} from "./explorer-spend";
