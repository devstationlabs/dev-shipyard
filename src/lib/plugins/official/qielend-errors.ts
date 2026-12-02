// How the QIELend panel tells whether QIELend accepted an action.
//
// QIELend is a Compound V2 fork: mint, redeemUnderlying, borrow and
// repayBorrow do not revert when QIELend refuses them. They return a non-zero
// error code, emit Failure(error, info, detail) and the transaction still
// succeeds, so a "success" receipt alone means nothing. enterMarkets returns
// one code per market and emits nothing. The panel therefore:
//   1. simulates the call from the user's account first and sends it only if
//      every code is 0;
//   2. after the receipt, looks for a Failure log from the contract it called.
//
// This is plain JavaScript because it runs inside the panel's sandboxed
// frame; the same source is evaluated by qielend-errors.test.ts.

/** keccak256("Failure(uint256,uint256,uint256)") */
export const FAILURE_TOPIC = "0x45b96fe442630264581b197e84bbada861235052c5a1aadfff9ea4e40a969aa0";

export const LEND_ERRORS_JS = String.raw`
var FAILURE_TOPIC = "${FAILURE_TOPIC}";
// type(uint256).max: repayBorrow(MAX_UINT) repays the whole debt, interest included.
var MAX_UINT = ((1n << 256n) - 1n).toString();
// Compound V2 TokenErrorReporter.Error
var TOKEN_ERRORS = {
  1: "not authorised",
  2: "bad input",
  3: "QIELend's risk checks refused it",
  4: "QIELend could not work out your borrowing limit",
  5: "the market's interest rate model failed",
  6: "invalid account pair",
  7: "that repay amount is not allowed",
  8: "invalid collateral factor",
  9: "a calculation overflowed: the amount is too large",
  10: "the market's interest is not up to date: try again",
  11: "the market is not listed",
  12: "the allowance is too low: approve the amount first",
  13: "your balance is too low",
  14: "the market does not hold enough cash to pay that out",
  15: "the token transfer into QIELend failed",
  16: "the token transfer out of QIELend failed"
};
// Compound V2 ComptrollerErrorReporter.Error
var COMPTROLLER_ERRORS = {
  1: "not authorised",
  2: "comptroller mismatch",
  3: "your account is not short of collateral",
  4: "not enough collateral: enable a market as collateral, or use a smaller amount",
  5: "invalid close factor",
  6: "invalid collateral factor",
  7: "invalid liquidation incentive",
  8: "this market is not enabled as your collateral",
  9: "the market is not listed",
  10: "the market is already listed",
  11: "a calculation overflowed",
  12: "you still owe on this market",
  13: "the price oracle has no price for this asset",
  14: "the comptroller refused it (the action may be paused)",
  15: "your account could not be read",
  16: "you are in too many markets",
  17: "that repays more than allowed"
};
// When a market returns 3 (the comptroller refused) the simulation does not
// say why; the receipt's Failure log does (its detail field).
var REFUSED_HINT = {
  borrow: "not enough collateral for this borrow: enable a market as collateral, or borrow less",
  withdraw: "withdrawing this much would leave what you borrowed under-collateralised",
  supply: "the market is not accepting this supply",
  repay: "the market refused the repayment"
};
function lendErrorText(code, detail, fromComptroller) {
  code = Number(code); detail = Number(detail || 0);
  if (fromComptroller) return COMPTROLLER_ERRORS[code] || "comptroller error " + code;
  if (code === 3 && detail && COMPTROLLER_ERRORS[detail]) return COMPTROLLER_ERRORS[detail];
  return TOKEN_ERRORS[code] || "error code " + code;
}
// The value a simulated call returned: a code, or a list of codes for
// enterMarkets. Returns null when QIELend accepted it, else why not.
function lendResultProblem(result, action) {
  var list = Array.isArray(result) ? result : [result];
  if (!list.length) return "QIELend returned nothing.";
  for (var k = 0; k < list.length; k++) {
    var s = String(list[k]);
    if (!/^\d+$/.test(s)) return "QIELend returned " + s + " instead of an error code.";
    if (s === "0") continue;
    var code = Number(s), fromComptroller = action === "collateral";
    var why = !fromComptroller && code === 3 && REFUSED_HINT[action] ? REFUSED_HINT[action] : lendErrorText(code, 0, fromComptroller);
    return "QIELend refused it: " + why + " (code " + code + ").";
  }
  return null;
}
function word(data, n) { var hex = String(data || "").replace(/^0x/, "").slice(n * 64, n * 64 + 64); return hex.length === 64 ? BigInt("0x" + hex).toString() : "0"; }
// A Failure log, from one of these addresses, in a receipt's logs.
function lendFailureInLogs(logs, addresses, fromComptroller) {
  var want = (addresses || []).map(function (a) { return String(a).toLowerCase(); });
  var list = logs || [];
  for (var k = 0; k < list.length; k++) {
    var l = list[k];
    if (!l || !l.topics || String(l.topics[0]).toLowerCase() !== FAILURE_TOPIC) continue;
    if (want.indexOf(String(l.address).toLowerCase()) < 0) continue;
    var code = word(l.data, 0), detail = word(l.data, 2);
    return lendErrorText(code, detail, fromComptroller) + " (code " + code + (detail !== "0" ? ", detail " + detail : "") + ")";
  }
  return null;
}
// Yearly rate: per-block rate times the interest rate model's blocksPerYear.
function aprOf(perBlock, blocksPerYear) { var bps = BigInt(perBlock) * BigInt(blocksPerYear) / 10n ** 14n; return (Number(bps) / 100).toFixed(2) + "%"; }
// What the panel shows: the yearly rate compounded daily, as a fraction.
function apyOf(perBlock, blocksPerYear) { var r = Number(BigInt(perBlock) * BigInt(blocksPerYear) / 10n ** 12n) / 1e6; return Math.pow(1 + r / 365, 365) - 1; }
`;
