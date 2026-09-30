/** A plain-language lead message; preserve the original text under details. */
export function friendlyError(error: string): string {
  if (/user rejected|user denied|rejected the request|cancelled the request/i.test(error)) return "The wallet request was cancelled. Nothing was sent.";
  if (/insufficient funds|not enough funds|exceeds balance/i.test(error)) return "This wallet does not have enough network funds to complete the transaction.";
  if (/CALL_EXCEPTION|execution reverted|transaction reverted|revert reason/i.test(error)) return "The contract rejected the transaction. DevStation can inspect the reason.";
  if (/timeout|network error|fetch failed|ECONNREFUSED|RPC/i.test(error)) return "The network did not respond. Check the connection or try again.";
  if (/compile|parser error|type error|syntax error/i.test(error)) return "The contract did not compile. Ask DevStation to fix the source.";
  if (/sandbox|runner|workspace/i.test(error)) return "The development workspace could not finish this task. Try again shortly.";
  return error.length <= 180 ? error : "This task stopped before it finished. DevStation can investigate.";
}
