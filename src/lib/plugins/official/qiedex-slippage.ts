// QIEDEX panel: what the slippage field accepts, as plain JS the panel
// script embeds (and tests evaluate). 0.1% to 50%; anything else is refused
// rather than quietly replaced (an empty field or "0" used to become 1%), and
// more than 5% carries a warning.

export const SLIPPAGE_MIN = 0.1;
export const SLIPPAGE_MAX = 50;
export const SLIPPAGE_WARN = 5;

export const SLIPPAGE_JS = String.raw`
var SLIPPAGE_MIN = ${SLIPPAGE_MIN}, SLIPPAGE_MAX = ${SLIPPAGE_MAX}, SLIPPAGE_WARN = ${SLIPPAGE_WARN};
// { value, error, warning } for what is typed in the slippage field. value
// is null when it cannot be used.
function slippageOf(raw) {
  var text = String(raw == null ? "" : raw).trim().replace(",", ".");
  if (!text) return { value: null, error: "Enter a slippage between " + SLIPPAGE_MIN + "% and " + SLIPPAGE_MAX + "%.", warning: null };
  if (!/^\d*\.?\d+$|^\d+\.$/.test(text)) return { value: null, error: "Slippage is a number of percent, e.g. 0.5.", warning: null };
  var v = Number(text);
  if (!isFinite(v) || v < SLIPPAGE_MIN || v > SLIPPAGE_MAX)
    return { value: null, error: "Slippage must be between " + SLIPPAGE_MIN + "% and " + SLIPPAGE_MAX + "%.", warning: null };
  v = Math.round(v * 100) / 100;
  return {
    value: v,
    error: null,
    warning: v > SLIPPAGE_WARN ? "High slippage: the swap can fill up to " + v + "% below the quote, and bots can take the difference." : null
  };
}
// The least a swap of outWei may return at this slippage, in wei (a string).
function minOutWith(outWei, slip) {
  return (BigInt(outWei) * BigInt(Math.round((100 - slip) * 100)) / 10000n).toString();
}
`;
