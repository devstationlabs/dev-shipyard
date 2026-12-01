// Server entry for QIE's faucet (the drip and /status call it from here). The
// code lives in ./qie-faucet so its tests are unaffected by suites that
// replace this module.
export {
  QIE_FAUCET_API,
  claimFromQieFaucet,
  qieFaucetReady,
  type QieFaucetClaim,
} from "./qie-faucet";
