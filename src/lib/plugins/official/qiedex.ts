import type { PluginManifest } from "../manifest";
import { panelHtml } from "./shell";
import { SLIPPAGE_JS } from "./qiedex-slippage";

// QIEDEX, QIE's exchange: a Uniswap V2 router and factory on QIE Mainnet.
// Addresses from QIEDEX's documentation (qiedex.qie.digital, QIEDEX
// Contracts), checked on chain: router.WETH() is WQIE and router.factory() is
// the factory below.

export const QIEDEX = {
  router: "0x08cd2e72e156D8563B4351eb4065C262A9f553Ef",
  factory: "0x8E23128a5511223bE6c0d64106e2D4508C08398C",
  wqie: "0x0087904D95BEe9E5F24dc8852804b547981A9139",
  qusdc: "0x3F43DA82eC9A4f5285F10FaF1F26EcA7319E5DA5",
} as const;

const ROUTER_SOL = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// QIEDEX router on QIE Mainnet: 0x08cd2e72e156D8563B4351eb4065C262A9f553Ef
/// Factory: 0x8E23128a5511223bE6c0d64106e2D4508C08398C
/// WQIE (wrapped QIE, what the router calls WETH): 0x0087904D95BEe9E5F24dc8852804b547981A9139
/// The interface is Uniswap V2's: "ETH" in a function name means QIE.
interface IQiedexRouter {
    function factory() external view returns (address);
    function WETH() external view returns (address);

    function getAmountsOut(uint256 amountIn, address[] calldata path) external view returns (uint256[] memory amounts);
    function getAmountsIn(uint256 amountOut, address[] calldata path) external view returns (uint256[] memory amounts);

    function swapExactETHForTokens(uint256 amountOutMin, address[] calldata path, address to, uint256 deadline)
        external payable returns (uint256[] memory amounts);
    function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, address[] calldata path, address to, uint256 deadline)
        external returns (uint256[] memory amounts);
    function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] calldata path, address to, uint256 deadline)
        external returns (uint256[] memory amounts);

    function addLiquidityETH(address token, uint256 amountTokenDesired, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline)
        external payable returns (uint256 amountToken, uint256 amountETH, uint256 liquidity);
    function removeLiquidityETH(address token, uint256 liquidity, uint256 amountTokenMin, uint256 amountETHMin, address to, uint256 deadline)
        external returns (uint256 amountToken, uint256 amountETH);
}

interface IQiedexFactory {
    function getPair(address tokenA, address tokenB) external view returns (address pair);
    function allPairsLength() external view returns (uint256);
}
`;

const SWAPPER_SOL = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "./IQiedexRouter.sol";

/// @title QieToTokenSwapper
/// @notice Swaps the QIE sent to it for a token on QIEDEX, in one call, and
///         sends the token to the caller. An example of calling QIEDEX from
///         your own contract. QIE Mainnet only.
contract QieToTokenSwapper {
    IQiedexRouter public constant ROUTER = IQiedexRouter(0x08cd2e72e156D8563B4351eb4065C262A9f553Ef);
    address public constant WQIE = 0x0087904D95BEe9E5F24dc8852804b547981A9139;

    event Swapped(address indexed who, address indexed token, uint256 qieIn, uint256 tokenOut);

    /// @notice How much of token qieIn wei of QIE buys right now.
    function quote(address token, uint256 qieIn) external view returns (uint256) {
        uint256[] memory amounts = ROUTER.getAmountsOut(qieIn, _path(token));
        return amounts[amounts.length - 1];
    }

    /// @param minOut the least of token you accept: read quote() and allow
    ///        for slippage, or the swap can be front-run.
    function swap(address token, uint256 minOut) external payable returns (uint256 out) {
        require(msg.value > 0, "Send QIE to swap");
        uint256[] memory amounts =
            ROUTER.swapExactETHForTokens{value: msg.value}(minOut, _path(token), msg.sender, block.timestamp + 600);
        out = amounts[amounts.length - 1];
        emit Swapped(msg.sender, token, msg.value, out);
    }

    function _path(address token) private pure returns (address[] memory path) {
        path = new address[](2);
        path[0] = WQIE;
        path[1] = token;
    }
}
`;

const CSS = String.raw`
.wrap { max-width:520px; }
.swap { padding:10px; border-radius:24px; }
.swap-top { padding:4px 6px 10px 8px; }
.swap-title { font-weight:650; font-size:16px; letter-spacing:-.01em; }
.settings { margin:0 2px 10px; padding:12px; border-radius:16px; background:var(--surface-2); animation:rise .2s var(--ease); }
.settings .input-group { height:34px; width:110px; }
.unlisted { display:inline-flex; align-items:center; justify-content:center; width:16px; height:16px; margin-left:6px; border-radius:50%; font-size:11px; font-weight:700; color:var(--warn); background:var(--warn-soft); vertical-align:1px; cursor:help; }
.tp { background:var(--surface-2); border:1px solid transparent; border-radius:18px; padding:14px 14px 12px; transition:border-color .15s var(--ease), background .15s; }
.tp:focus-within { border-color:var(--border-strong); }
.tp.out { background:transparent; border-color:var(--border); }
.tp-label { font-size:13px; color:var(--muted); font-weight:550; }
.tp-main { display:flex; align-items:center; gap:10px; margin:6px 0 2px; min-height:46px; }
.amt { flex:1; min-width:0; font-size:34px; font-weight:600; letter-spacing:-.035em; background:transparent; border:0; outline:none;
  padding:0; color:var(--fg); line-height:1.2; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.amt.zero { color:var(--faint); }
.tok-select { display:inline-flex; align-items:center; gap:8px; height:40px; padding:0 10px 0 5px; border-radius:999px; flex-shrink:0;
  background:var(--surface); border:1px solid var(--border); font-weight:650; font-size:15px; cursor:pointer; box-shadow:var(--shadow-sm);
  transition:background .15s var(--ease), border-color .15s var(--ease), transform .12s; max-width:170px; }
.tok-select:hover { background:var(--surface-3); border-color:var(--border-strong); }
.tok-select:active { transform:scale(.98); }
.tok-select .sym { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.tok-select svg.i { color:var(--muted); }
.flip-wrap { position:relative; height:4px; z-index:2; display:flex; justify-content:center; }
.flip { position:absolute; top:-20px; width:42px; height:42px; border-radius:13px; display:grid; place-items:center; cursor:pointer;
  background:var(--surface-2); border:4px solid var(--surface); color:var(--fg); transition:transform .35s var(--ease), background .15s; }
.flip:hover { background:var(--surface-3); }
.flip.turn { transform:rotate(180deg); }
.custom { margin-top:10px; animation:rise .2s var(--ease); }
.custom input { font-family:var(--mono); font-size:12.5px; letter-spacing:0; }
.quote { margin:10px 0 12px; border:1px solid var(--border); border-radius:16px; overflow:hidden; }
.quote-head { width:100%; display:flex; align-items:center; justify-content:space-between; gap:8px; padding:11px 12px; background:transparent;
  border:0; cursor:pointer; font-size:13px; text-align:left; color:var(--fg); }
.quote-head:hover { background:var(--surface-2); }
.quote-head .chev { transition:transform .2s var(--ease); color:var(--muted); }
.quote.open .quote-head .chev { transform:rotate(180deg); }
.quote-details { padding:6px 12px 10px; border-top:1px solid var(--border); }
.quote.open .quote-details { animation:rise .2s var(--ease); }
.route { display:inline-flex; align-items:center; gap:4px; flex-wrap:wrap; justify-content:flex-end; }
.route .tok { box-shadow:0 0 0 2px var(--surface); }
.cdwrap { display:grid; place-items:center; } .cdwrap > * { grid-area:1 / 1; } .cdwrap svg.i { stroke-width:3; color:var(--muted); }
.cd { width:18px; height:18px; transform:rotate(-90deg); }
.cd circle { fill:none; stroke-width:2.5; }
.cd .t { stroke:var(--surface-3); }
.cd .f { stroke:var(--accent); stroke-dasharray:50.3; stroke-dashoffset:0; }
.cd.run .f { animation:countdown 20s linear forwards; }
@keyframes countdown { to { stroke-dashoffset:50.3; } }
.stats { display:grid; grid-template-columns:repeat(3, 1fr); gap:10px; }
.stat { padding:12px; border-radius:var(--r-lg); background:var(--surface); border:1px solid var(--border); min-width:0; }
.stat .k { font-size:11.5px; color:var(--muted); font-weight:550; }
.stat .v { font-size:15px; font-weight:650; margin-top:2px; }
@media (max-width:440px) { .stats { grid-template-columns:1fr 1fr; } .stats .stat:last-child { grid-column:span 2; } .amt { font-size:28px; } }
.pool-name { font-weight:650; font-size:14px; }
.pool-sub { font-size:12px; color:var(--muted); }
.pool-tvl { text-align:right; }
.pool-tvl .v { font-weight:650; font-size:14px; }
.pick-item { display:flex; align-items:center; gap:12px; width:100%; padding:10px 10px; border-radius:12px; border:0; background:transparent;
  text-align:left; cursor:pointer; transition:background .12s; }
.pick-item:hover, .pick-item:focus-visible { background:var(--surface-2); outline:none; }
.pick-item[aria-current="true"] { background:var(--accent-soft); }
.pick-item .nm { font-weight:650; } .pick-item .ab { font-size:12px; color:var(--muted); }
.common { display:flex; gap:8px; flex-wrap:wrap; margin:12px 0 8px; }
.common button { display:inline-flex; align-items:center; gap:6px; height:34px; padding:0 10px 0 4px; border-radius:999px; border:1px solid var(--border);
  background:var(--surface); font-weight:600; font-size:13px; cursor:pointer; }
.common button:hover { background:var(--surface-2); }
`;

const PANEL = panelHtml({
  title: "QIEDEX",
  plugin: "qiedex",
  network: 1990,
  css: CSS,
  body: String.raw`
<main class="wrap">
  <section class="card swap" aria-label="Swap">
    <div class="between swap-top">
      <span class="swap-title">Swap</span>
      <div class="row" style="gap:4px">
        <button id="refresh" class="btn btn-ghost btn-icon btn-sm" title="Refresh quote (updates every 20 s)" aria-label="Refresh quote">
          <span class="cdwrap"><svg id="cd" class="cd" viewBox="0 0 20 20" aria-hidden="true"><circle class="t" cx="10" cy="10" r="8"/><circle class="f" cx="10" cy="10" r="8"/></svg><i data-icon="refresh" data-size="9"></i></span>
        </button>
        <button id="settingsBtn" class="btn btn-ghost btn-sm" aria-expanded="false" title="Slippage"><i data-icon="gear" data-size="15"></i><span id="slipLabel" class="num">1%</span></button>
      </div>
    </div>
    <div id="settings" class="settings hidden">
      <div class="between"><div><div class="small" style="font-weight:600">Max slippage</div><div class="xs muted">The swap reverts if the price moves more.</div></div></div>
      <div class="row" style="margin-top:10px">
        <div id="slipSeg" class="seg sm"><button data-v="0.5">0.5%</button><button data-v="1" aria-selected="true">1%</button><button data-v="2">2%</button><button data-v="5">5%</button></div>
        <div class="input-group"><input id="slip" value="1" inputmode="decimal" class="num" aria-label="Custom slippage" aria-describedby="slipNote"><span class="affix">%</span></div>
      </div>
      <div id="slipNote" class="xs hidden" role="status" style="margin-top:8px"></div>
    </div>
    <div class="tp">
      <div class="between"><span class="tp-label">You pay</span><span class="row small muted num" style="gap:6px"><span id="bal"></span><button id="max" class="link small hidden" style="font-weight:650">Max</button></span></div>
      <div class="tp-main"><input id="amount" class="amt num" value="1" inputmode="decimal" autocomplete="off" placeholder="0" aria-label="Amount to pay"><button id="fromBtn" class="tok-select" aria-label="Token to pay"></button></div>
      <div class="small muted num" id="payUsd">&nbsp;</div>
    </div>
    <div class="flip-wrap"><button id="flip" class="flip" aria-label="Switch tokens" title="Switch tokens"><i data-icon="down" data-size="18"></i></button></div>
    <div class="tp out">
      <div class="between"><span class="tp-label">You receive</span><span class="small muted num" id="recvBal"></span></div>
      <div class="tp-main"><div id="out" class="amt num zero" aria-live="polite">0</div><button id="toBtn" class="tok-select" aria-label="Token to receive"></button></div>
      <div class="small muted num" id="recvUsd">&nbsp;</div>
    </div>
    <div id="customRow" class="custom hidden">
      <label class="field" for="custom">Token address</label>
      <div class="input-group"><i data-icon="search" data-size="15"></i><input id="custom" placeholder="Token address 0x…" spellcheck="false" autocomplete="off"></div>
    </div>
    <div id="quoteBox" class="quote">
      <button id="rateBtn" class="quote-head" aria-expanded="false">
        <span id="quote" class="num grow truncate">…</span>
        <span class="row" style="gap:6px;flex-wrap:nowrap"><span id="impactPill"></span><i data-icon="chevron" data-size="16"></i></span>
      </button>
      <div id="details" class="quote-details hidden">
        <div class="kv"><span>Inverse rate</span><span id="rateKv" class="num">–</span></div>
        <div class="kv"><span>Price impact</span><span id="impact" class="num">–</span></div>
        <div class="kv"><span>Minimum received</span><span id="minOut" class="num">–</span></div>
        <div class="kv"><span>Max slippage</span><span id="slipKv" class="num">1%</span></div>
        <div class="kv"><span>Route</span><span id="route" class="route"></span></div>
      </div>
    </div>
    <button id="swap" class="btn btn-primary btn-lg btn-block">Swap</button>
    <div id="status" class="status" role="status"></div>
  </section>

  <h2 class="section">Market <span class="sub">QIE Mainnet</span></h2>
  <div class="stats">
    <div class="stat"><div class="k">QIE price</div><div id="qiePrice" class="v num"><span class="sk" style="width:70px"></span></div></div>
    <div class="stat"><div class="k">Trading pairs</div><div id="pairCount" class="v num"><span class="sk" style="width:40px"></span></div></div>
    <div class="stat"><div class="k">Router</div><div class="v"><button id="routerCopy" class="link mono small" title="Copy the router address"></button></div></div>
  </div>

  <h2 class="section">Top pools <span class="sub">by liquidity</span></h2>
  <section id="pairs" class="list card" aria-label="QIEDEX pools"></section>

  <h2 class="section">Build with QIEDEX</h2>
  <div class="files">
    <button id="addIface" class="file"><span class="ficon"><i data-icon="file"></i></span><span class="grow"><span class="fname">IQiedexRouter.sol</span><br><span class="fabout">Router and factory interfaces, mainnet addresses</span></span></button>
    <button id="addExample" class="file"><span class="ficon"><i data-icon="code"></i></span><span class="grow"><span class="fname">QieToTokenSwapper.sol</span><br><span class="fabout">Swap QIE for a token from your contract</span></span></button>
  </div>
  <div id="fileStatus" class="status"></div>
</main>

<div id="picker" class="sheet-bg hidden" role="dialog" aria-modal="true" aria-label="Select a token">
  <div class="sheet">
    <div class="sheet-handle"></div>
    <div class="between"><b style="font-size:16px">Select a token</b><button id="pickClose" class="btn btn-ghost btn-icon btn-sm" aria-label="Close"><i data-icon="x" data-size="16"></i></button></div>
    <div class="input-group" style="margin-top:12px"><i data-icon="search" data-size="15"></i><input id="pickSearch" placeholder="Search a symbol or paste an address" spellcheck="false" autocomplete="off"></div>
    <div id="pickCommon" class="common"></div>
    <div class="divider"></div>
    <div id="pickList" class="list" style="max-height:320px;overflow:auto"></div>
  </div>
</div>
`,
  script: String.raw`
var MAINNET = 1990;
${SLIPPAGE_JS}
var ROUTER = "${QIEDEX.router}", FACTORY = "${QIEDEX.factory}", WQIE = "${QIEDEX.wqie}", QUSDC = "${QIEDEX.qusdc}";
var ERC20 = [
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  { type: "function", name: "symbol", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "allowance", stateMutability: "view", inputs: [{ type: "address" }, { type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "spender", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ type: "bool" }] }
];
var ROUTER_ABI = [
  { type: "function", name: "getAmountsOut", stateMutability: "view", inputs: [{ name: "amountIn", type: "uint256" }, { name: "path", type: "address[]" }], outputs: [{ type: "uint256[]" }] },
  { type: "function", name: "swapExactETHForTokens", stateMutability: "payable", inputs: [{ name: "amountOutMin", type: "uint256" }, { name: "path", type: "address[]" }, { name: "to", type: "address" }, { name: "deadline", type: "uint256" }], outputs: [{ type: "uint256[]" }] },
  { type: "function", name: "swapExactTokensForETH", stateMutability: "nonpayable", inputs: [{ name: "amountIn", type: "uint256" }, { name: "amountOutMin", type: "uint256" }, { name: "path", type: "address[]" }, { name: "to", type: "address" }, { name: "deadline", type: "uint256" }], outputs: [{ type: "uint256[]" }] },
  { type: "function", name: "swapExactTokensForTokens", stateMutability: "nonpayable", inputs: [{ name: "amountIn", type: "uint256" }, { name: "amountOutMin", type: "uint256" }, { name: "path", type: "address[]" }, { name: "to", type: "address" }, { name: "deadline", type: "uint256" }], outputs: [{ type: "uint256[]" }] }
];
var FACTORY_ABI = [
  { type: "function", name: "allPairsLength", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "allPairs", stateMutability: "view", inputs: [{ type: "uint256" }], outputs: [{ type: "address" }] }
];
var PAIR_ABI = [
  { type: "function", name: "token0", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "token1", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "getReserves", stateMutability: "view", inputs: [], outputs: [{ type: "uint112" }, { type: "uint112" }, { type: "uint32" }] }
];
var KNOWN = { QIE: { symbol: "QIE", address: null, decimals: 18 }, QUSDC: { symbol: "QUSDC", address: QUSDC, decimals: 6 }, WQIE: { symbol: "WQIE", address: WQIE, decimals: 18 } };
var ABOUT = { QIE: "QIE, the native coin", QUSDC: "QIE's dollar stablecoin", WQIE: "Wrapped QIE" };

function read(address, abi, fn, args) { return DevStation.read({ chainId: MAINNET, address: address, abi: abi, functionName: fn, args: args || [] }); }

var tokenCache = {};
async function token(key) {
  key = String(key || "").trim();
  var k = KNOWN[key.toUpperCase()];
  if (k) return k;
  if (!/^0x[0-9a-fA-F]{40}$/.test(key)) throw new Error("Unknown token " + key + ": use QIE, QUSDC, WQIE or a 0x address.");
  var lc = key.toLowerCase();
  if (tokenCache[lc]) return tokenCache[lc];
  var r = await Promise.all([read(key, ERC20, "decimals"), read(key, ERC20, "symbol").catch(function () { return short(key); })]);
  tokenCache[lc] = { symbol: r[1], address: key, decimals: Number(r[0]) };
  return tokenCache[lc];
}

function path(a, b) {
  if (!a.address && !b.address) throw new Error("QIE to QIE is not a swap.");
  var x = a.address || WQIE, y = b.address || WQIE;
  if (x.toLowerCase() === y.toLowerCase()) throw new Error("Wrapping QIE is not a swap: use WQIE's deposit() and withdraw().");
  if (x.toLowerCase() === WQIE.toLowerCase() || y.toLowerCase() === WQIE.toLowerCase()) return [x, y];
  return [x, WQIE, y];
}

async function quote(amount, from, to) {
  var a = await token(from), b = await token(to);
  var inWei = DevStation.parse(amount, a.decimals);
  var p = path(a, b);
  var out = await read(ROUTER, ROUTER_ABI, "getAmountsOut", [inWei, p]);
  return { a: a, b: b, inWei: inWei, outWei: out[out.length - 1], path: p };
}

// ── panel ──
var fromKey = "QIE", toKey = "QUSDC";
function key(side) { var k = side === "from" ? fromKey : toKey; return k === "Custom…" ? $("custom").value.trim() : k; }
function syncCustom() { $("customRow").classList.toggle("hidden", !(fromKey === "Custom…" || toKey === "Custom…")); }
function symbolOf(side) {
  var k = side === "from" ? fromKey : toKey;
  if (k !== "Custom…") return k;
  var c = tokenCache[$("custom").value.trim().toLowerCase()];
  return c ? c.symbol : "Select";
}
// The token's address for its logo: null for native QIE, undefined if not known.
function addressOf(side) {
  var k = side === "from" ? fromKey : toKey;
  if (k !== "Custom…") return KNOWN[k] ? KNOWN[k].address : undefined;
  var a = $("custom").value.trim();
  return /^0x[0-9a-fA-F]{40}$/.test(a) ? a : undefined;
}
// A mark for a token QIE's token list does not include: anyone can deploy a
// token with any name, so its symbol proves nothing.
function unlistedMark(t) {
  if (!t || !t.address || isListedToken(t.address)) return null;
  return h("span", { className: "unlisted", title: t.symbol + " (" + t.address + ") is not on QIE's token list. Anyone can deploy a token with any name: check the address before you trade it.", "aria-label": "Not on QIE's token list", text: "!" });
}
function renderTokens() {
  ["from", "to"].forEach(function (side) {
    var b = $(side + "Btn"), s = symbolOf(side); clear(b);
    b.appendChild(tokenBadge(s === "Select" ? "?" : s, 28, addressOf(side)));
    b.appendChild(h("span", { className: "sym", text: s }));
    b.appendChild(icon("chevron", 16));
  });
}

var qiePrice = null;
function usdOf(sym, n) {
  if (sym === "QUSDC") return n;
  if ((sym === "QIE" || sym === "WQIE") && qiePrice != null) return n * qiePrice;
  return null;
}
function setUsd(id, sym, n) { var v = usdOf(sym, n); $(id).textContent = v == null || !n ? " " : "≈ " + usd(v); }

// The slippage typed in settings, or null when it is not 0.1% to 50%.
function slippage() { return slippageOf($("slip").value).value; }
function amountEntered() { var v = $("amount").value.trim(); return /^\d*\.?\d*$/.test(v) && /[1-9]/.test(v); }

// lastQuote is what a swap uses (null while a new quote is on its way, so a
// swap then quotes afresh); shown is what the card displays meanwhile.
var lastQuote = null, shown = null, quoteSeq = 0, quoting = false, quoteError = null, swapping = false, payBal = null;

function rateText(q, inv) {
  var aDec = BigInt(q.a.decimals), bDec = BigInt(q.b.decimals);
  if (!inv) return "1 " + q.a.symbol + " = " + DevStation.format((BigInt(q.outWei) * 10n ** aDec / BigInt(q.inWei)).toString(), q.b.decimals, 6) + " " + q.b.symbol;
  if (BigInt(q.outWei) === 0n) return "–";
  return "1 " + q.b.symbol + " = " + DevStation.format((BigInt(q.inWei) * 10n ** bDec / BigInt(q.outWei)).toString(), q.a.decimals, 6) + " " + q.a.symbol;
}
function minOutOf(q) { var s = slippage(); return s == null ? null : minOutWith(q.outWei, s); }

// Price impact: this trade's rate against a trade a thousand times smaller.
async function impactOf(q) {
  var inW = BigInt(q.inWei), small = inW / 1000n;
  if (small === 0n) return null;
  var out = await read(ROUTER, ROUTER_ABI, "getAmountsOut", [small.toString(), q.path]);
  var smallOut = BigInt(out[out.length - 1]);
  if (smallOut === 0n) return null;
  var ratio = BigInt(q.outWei) * small * 1000000n / (smallOut * inW);
  return Math.max(0, (1 - Number(ratio) / 1e6) * 100);
}
function paintImpact(pct) {
  var pill = $("impactPill"); clear(pill);
  if (pct == null) { $("impact").textContent = "–"; return; }
  var cls = pct < 1 ? "ok" : pct < 3 ? "warn" : "bad", txt = pct < 0.01 ? "<0.01%" : pct.toFixed(2) + "%";
  $("impact").textContent = txt; $("impact").className = "num " + cls;
  if (pct >= 1) pill.appendChild(h("span", { className: "pill sm " + cls, text: txt + " impact" }));
}
function paintRoute(q) {
  var r = $("route"); clear(r);
  q.path.forEach(function (addr, i) {
    var sym = addr.toLowerCase() === WQIE.toLowerCase() ? (i === 0 && !q.a.address ? "QIE" : i === q.path.length - 1 && !q.b.address ? "QIE" : "WQIE")
      : addr.toLowerCase() === String(q.a.address || "").toLowerCase() ? q.a.symbol : addr.toLowerCase() === String(q.b.address || "").toLowerCase() ? q.b.symbol : short(addr);
    if (i) r.appendChild(icon("right", 12));
    var b = tokenBadge(sym, 18, sym === "QIE" ? null : addr); b.title = sym + " " + addr; r.appendChild(b);
  });
}
function paintQuote() {
  var q = shown;
  if (!q) return;
  $("quote").textContent = rateText(q, false);
  $("rateKv").textContent = rateText(q, true);
  var min = minOutOf(q);
  $("minOut").textContent = min == null ? "–" : DevStation.format(min, q.b.decimals, 6) + " " + q.b.symbol;
  $("slipKv").textContent = slippage() == null ? "–" : slippage() + "%";
}

function paintAction() {
  var b = $("swap");
  if (swapping) return;
  var label = "Swap", disabled = false;
  if (!ctx.account) label = "Connect wallet";
  else if (!amountEntered()) { label = "Enter an amount"; disabled = true; }
  else if ((fromKey === "Custom…" || toKey === "Custom…") && !/^0x[0-9a-fA-F]{40}$/.test($("custom").value.trim())) { label = "Paste a token address"; disabled = true; }
  else if (quoting && !shown) { label = "Fetching the price…"; disabled = true; }
  else if (quoteError) { label = "No route for this swap"; disabled = true; }
  else if (slippage() == null) { label = "Set a slippage of 0.1% to 50%"; disabled = true; }
  else if (onWrongNetwork()) label = "Switch to Mainnet";
  else if (payBal && shown && BigInt(payBal.wei) < BigInt(shown.inWei)) { label = "Not enough " + shown.a.symbol; disabled = true; }
  clear(b); b.appendChild(document.createTextNode(label));
  b.disabled = disabled;
  b.classList.toggle("muted-state", disabled);
}

function restartCountdown() { var c = $("cd"); c.classList.remove("run"); void c.getBoundingClientRect(); c.classList.add("run"); }

async function refresh() {
  syncCustom(); renderTokens();
  var seq = ++quoteSeq;
  quoteError = null;
  lastQuote = null;
  $("quoteBox").classList.toggle("hidden", !amountEntered());
  if (!amountEntered()) {
    shown = null; paintImpact(null);
    $("out").textContent = "0"; $("out").classList.add("zero"); $("payUsd").textContent = " "; $("recvUsd").textContent = " ";
    quoting = false; paintAction(); showBalance(); return;
  }
  quoting = true; paintAction();
  if (!shown) {
    paintImpact(null);
    clear($("out")).appendChild(h("span", { className: "sk", style: "width:120px;height:30px" }));
    $("out").classList.add("zero");
    $("quote").textContent = "Fetching the best price…";
  }
  try {
    var q = await quote($("amount").value, key("from"), key("to"));
    if (seq !== quoteSeq) return;
    lastQuote = shown = q;
    renderTokens();
    var out = DevStation.format(q.outWei, q.b.decimals, 6);
    $("out").textContent = out; $("out").classList.toggle("zero", BigInt(q.outWei) === 0n);
    setUsd("payUsd", q.a.symbol, toNum($("amount").value)); setUsd("recvUsd", q.b.symbol, toNum(out));
    paintQuote(); paintRoute(q); restartCountdown();
    impactOf(q).then(function (pct) { if (seq === quoteSeq) paintImpact(pct); }, function () {});
  } catch (e) {
    if (seq !== quoteSeq) return;
    shown = null; paintImpact(null);
    quoteError = errText(e);
    $("quote").textContent = quoteError; $("out").textContent = "0"; $("recvUsd").textContent = " ";
  }
  quoting = false; paintAction();
  showBalance();
}
async function showBalance() {
  payBal = null; $("max").classList.add("hidden");
  if (!ctx.account) { $("bal").textContent = "No wallet connected"; $("recvBal").textContent = ""; paintAction(); return; }
  try {
    var a = await token(key("from"));
    var b = a.address ? await read(a.address, ERC20, "balanceOf", [ctx.account]) : await DevStation.balance({ chainId: MAINNET });
    payBal = { wei: String(b), token: a };
    $("bal").textContent = "Balance: " + DevStation.format(b, a.decimals, 4) + " " + a.symbol;
    $("max").classList.toggle("hidden", BigInt(b) === 0n);
  } catch (e) { $("bal").textContent = ""; }
  try {
    var t = await token(key("to"));
    var tb = t.address ? await read(t.address, ERC20, "balanceOf", [ctx.account]) : await DevStation.balance({ chainId: MAINNET });
    $("recvBal").textContent = "Balance: " + DevStation.format(tb, t.decimals, 4) + " " + t.symbol;
  } catch (e) { $("recvBal").textContent = ""; }
  paintAction();
}

var typing = null;
$("amount").addEventListener("input", function () {
  var v = $("amount").value.replace(/,/g, ".").replace(/[^0-9.]/g, "");
  var parts = v.split("."); if (parts.length > 2) v = parts[0] + "." + parts.slice(1).join("");
  if (v !== $("amount").value) $("amount").value = v;
  shown = null; lastQuote = null; paintAction(); clearTimeout(typing); typing = setTimeout(refresh, 350);
});
$("amount").addEventListener("change", refresh);
$("custom").addEventListener("change", function () { shown = null; refresh(); });
$("custom").addEventListener("input", function () { shown = null; lastQuote = null; clearTimeout(typing); typing = setTimeout(refresh, 450); });
$("refresh").addEventListener("click", refresh);
$("max").addEventListener("click", function () {
  if (!payBal) return;
  var w = BigInt(payBal.wei);
  // Leave a little QIE for gas when paying in QIE.
  if (!payBal.token.address) w = w > 10n ** 16n ? w - 10n ** 16n : 0n;
  $("amount").value = DevStation.format(w.toString(), payBal.token.decimals, payBal.token.decimals).replace(/,/g, "");
  refresh();
});
$("flip").addEventListener("click", function () {
  var t = fromKey; fromKey = toKey; toKey = t;
  $("flip").classList.toggle("turn");
  if (shown) $("amount").value = DevStation.format(shown.outWei, shown.b.decimals, 6).replace(/,/g, "");
  lastQuote = null; shown = null; refresh();
});
$("rateBtn").addEventListener("click", function (e) {
  var open = $("quoteBox").classList.toggle("open");
  $("details").classList.toggle("hidden", !open);
  $("rateBtn").setAttribute("aria-expanded", String(open));
});

function setSlip(v, typed) {
  if (!typed) $("slip").value = v;
  var c = slippageOf(v);
  Array.prototype.forEach.call($("slipSeg").children, function (b) { b.setAttribute("aria-selected", String(c.value != null && Number(b.getAttribute("data-v")) === c.value)); });
  $("slipLabel").textContent = c.value == null ? "–" : c.value + "%";
  $("slipLabel").className = "num" + (c.error ? " bad" : c.warning ? " warn" : "");
  var note = $("slipNote"), text = c.error || c.warning;
  note.textContent = text || "";
  note.className = "xs" + (c.error ? " bad" : c.warning ? " warn" : "") + (text ? "" : " hidden");
  if (c.error) { $("settings").classList.remove("hidden"); $("settingsBtn").setAttribute("aria-expanded", "true"); }
  paintQuote(); paintAction();
}
Array.prototype.forEach.call($("slipSeg").children, function (b) { b.addEventListener("click", function () { setSlip(b.getAttribute("data-v")); }); });
$("slip").addEventListener("input", function () { setSlip($("slip").value, true); });
$("settingsBtn").addEventListener("click", function () {
  var open = $("settings").classList.toggle("hidden") === false;
  $("settingsBtn").setAttribute("aria-expanded", String(open));
});

// Token picker.
var pickSide = "from", discovered = [];
function choose(side, k, address) {
  var other = side === "from" ? "to" : "from", otherKey = other === "from" ? fromKey : toKey;
  if (k === "Custom…") {
    $("custom").value = address || "";
    if (otherKey === "Custom…") { if (other === "from") fromKey = "QIE"; else toKey = "QIE"; }
  } else if (otherKey === k) { if (other === "from") fromKey = side === "from" ? fromKey : toKey; else toKey = side === "from" ? fromKey : toKey; }
  if (side === "from") fromKey = k; else toKey = k;
  closePicker(); lastQuote = null; shown = null; refresh();
  if (k === "Custom…" && !address) setTimeout(function () { $("custom").focus(); }, 50);
}
function pickRow(sym, about, onPick, current, address, unlisted) {
  return h("button", { className: "pick-item", "aria-current": current ? "true" : "false", onclick: onPick }, [
    tokenBadge(sym, 34, address), h("span", { className: "grow" }, [h("div", { className: "nm" }, [sym, unlisted ? unlistedMark(unlisted) : null]), h("div", { className: "ab truncate", text: about })])
  ]);
}
function renderPicker() {
  var q = $("pickSearch").value.trim(), ql = q.toLowerCase(), list = clear($("pickList")), common = clear($("pickCommon"));
  var cur = pickSide === "from" ? fromKey : toKey;
  ["QIE", "QUSDC", "WQIE"].forEach(function (k) {
    common.appendChild(h("button", { onclick: function () { choose(pickSide, k); } }, [tokenBadge(k, 26, KNOWN[k].address), k]));
  });
  if (/^0x[0-9a-fA-F]{40}$/.test(q)) {
    list.appendChild(pickRow(short(q), isListedToken(q) ? "Use this token address" : "Use this token address · not on QIE's token list", function () { choose(pickSide, "Custom…", q); }, false, q));
    return;
  }
  var rows = ["QIE", "QUSDC", "WQIE"].filter(function (k) { return !ql || k.toLowerCase().indexOf(ql) >= 0; }).map(function (k) {
    return pickRow(k, ABOUT[k], function () { choose(pickSide, k); }, cur === k, KNOWN[k].address);
  });
  discovered.filter(function (t) { return !ql || String(t.symbol).toLowerCase().indexOf(ql) >= 0; }).forEach(function (t) {
    rows.push(pickRow(t.symbol, short(t.address) + " · traded on QIEDEX" + (isListedToken(t.address) ? "" : " · not on QIE's token list"), function () { choose(pickSide, "Custom…", t.address); }, false, t.address, t));
  });
  rows.push(pickRow("Other", "Any token by its 0x address", function () { choose(pickSide, "Custom…"); }, cur === "Custom…"));
  rows.forEach(function (r) { list.appendChild(r); });
}
function openPicker(side) { pickSide = side; $("pickSearch").value = ""; renderPicker(); $("picker").classList.remove("hidden"); setTimeout(function () { $("pickSearch").focus(); }, 30); }
function closePicker() { $("picker").classList.add("hidden"); }
$("fromBtn").addEventListener("click", function () { openPicker("from"); });
$("toBtn").addEventListener("click", function () { openPicker("to"); });
$("pickClose").addEventListener("click", closePicker);
$("picker").addEventListener("click", function (e) { if (e.target === $("picker")) closePicker(); });
$("pickSearch").addEventListener("input", renderPicker);
document.addEventListener("keydown", function (e) { if (e.key === "Escape") closePicker(); });

$("swap").addEventListener("click", async function () {
  if (!ctx.account) { setStatus("status", "Connect a wallet first.", "warn"); toast("Connect a wallet in DevStation to swap.", "info"); return; }
  var btn = $("swap"); swapping = true; busy(btn, true, "Preparing…");
  try {
    var slip = slippage();
    if (slip == null) throw new Error(slippageOf($("slip").value).error);
    var q = lastQuote || await quote($("amount").value, key("from"), key("to"));
    var minOut = minOutWith(q.outWei, slip);
    var deadline = String(Math.floor(Date.now() / 1000) + 1200);
    var hash;
    if (onWrongNetwork()) setStatus("status", "Your wallet switches to QIE Mainnet, then shows the swap for review…");
    if (!q.a.address) {
      if (!onWrongNetwork()) setStatus("status", "Approve the swap on the review screen…");
      busy(btn, true, "Confirm in your wallet");
      hash = await DevStation.write({ chainId: MAINNET, address: ROUTER, abi: ROUTER_ABI, functionName: "swapExactETHForTokens", args: [minOut, q.path, ctx.account, deadline], value: q.inWei });
    } else {
      var allowance = await read(q.a.address, ERC20, "allowance", [ctx.account, ROUTER]);
      if (BigInt(allowance) < BigInt(q.inWei)) {
        setStatus("status", "First, let QIEDEX move " + $("amount").value + " " + q.a.symbol + " (an approval)…");
        busy(btn, true, "Approve " + q.a.symbol);
        var ah = await DevStation.write({ chainId: MAINNET, address: q.a.address, abi: ERC20, functionName: "approve", args: [ROUTER, q.inWei] });
        setStatus("status", "Waiting for the approval…");
        var ar = await DevStation.wait({ chainId: MAINNET, hash: ah });
        if (ar.status !== "success") throw new Error("The approval failed.");
      }
      setStatus("status", "Approve the swap on the review screen…");
      busy(btn, true, "Confirm in your wallet");
      hash = await DevStation.write({ chainId: MAINNET, address: ROUTER, abi: ROUTER_ABI,
        functionName: q.b.address ? "swapExactTokensForTokens" : "swapExactTokensForETH",
        args: [q.inWei, minOut, q.path, ctx.account, deadline] });
    }
    setStatus("status", "Swapping… " + short(hash));
    busy(btn, true, "Swapping…");
    var r = await DevStation.wait({ chainId: MAINNET, hash: hash });
    var ok = r.status === "success";
    setStatus("status", ok ? "Swapped. Transaction " + short(hash) : "The swap reverted (price moved past your slippage?).", ok ? "ok" : "bad");
    toast(ok ? "Swapped " + $("amount").value + " " + q.a.symbol + " for " + q.b.symbol : "The swap reverted.", ok ? "ok" : "bad", txAction(MAINNET, hash));
  } catch (e) { setStatus("status", errText(e), "bad"); }
  swapping = false; busy(btn, false); refresh();
});

$("addIface").addEventListener("click", function () {
  DevStation.writeFile("IQiedexRouter.sol", ${JSON.stringify(ROUTER_SOL)})
    .then(function (p) { setStatus("fileStatus", "Added " + p, "ok"); toast("Added " + p + " to the editor", "ok"); }, function (e) { setStatus("fileStatus", errText(e), "bad"); });
});
$("addExample").addEventListener("click", function () {
  DevStation.writeFile("IQiedexRouter.sol", ${JSON.stringify(ROUTER_SOL)})
    .then(function () { return DevStation.writeFile("QieToTokenSwapper.sol", ${JSON.stringify(SWAPPER_SOL)}); })
    .then(function (p) { setStatus("fileStatus", "Added " + p + " and its interface", "ok"); toast("Added " + p + " and its interface", "ok"); }, function (e) { setStatus("fileStatus", errText(e), "bad"); });
});
$("routerCopy").textContent = short(ROUTER);
$("routerCopy").addEventListener("click", function () { if (copyText(ROUTER)) toast("Copied the router address", "ok"); else toast("Copying is blocked here: " + ROUTER, "warn"); });

// Pools: every pair's reserves, ranked by what they hold in QIE or QUSDC.
async function mapLimit(items, limit, fn) {
  var out = new Array(items.length), next = 0;
  async function worker() { while (next < items.length) { var i = next++; try { out[i] = await fn(items[i]); } catch (e) { out[i] = null; } } }
  var ws = []; for (var k = 0; k < Math.min(limit, items.length); k++) ws.push(worker());
  await Promise.all(ws);
  return out;
}
function skeletonPools() {
  var box = clear($("pairs"));
  for (var i = 0; i < 4; i++) box.appendChild(h("div", { className: "list-row" }, [
    h("span", { className: "sk", style: "width:44px;height:28px;border-radius:14px" }),
    h("span", { className: "grow" }, [h("span", { className: "sk", style: "width:" + (90 + i * 14) + "px" }), h("br"), h("span", { className: "sk", style: "width:150px;height:10px;margin-top:6px" })]),
    h("span", { className: "sk", style: "width:56px" })
  ]));
}
async function loadPools() {
  skeletonPools();
  try {
    var n = Number(await read(FACTORY, FACTORY_ABI, "allPairsLength"));
    $("pairCount").textContent = String(n);
    var idx = []; for (var i = 0; i < Math.min(n, 60); i++) idx.push(i);
    var pairs = (await mapLimit(idx, 6, async function (i) {
      var p = await read(FACTORY, FACTORY_ABI, "allPairs", [String(i)]);
      var r = await Promise.all([read(p, PAIR_ABI, "token0"), read(p, PAIR_ABI, "token1"), read(p, PAIR_ABI, "getReserves")]);
      return { pair: p, t: [r[0], r[1]], r: [String(r[2][0]), String(r[2][1])] };
    })).filter(Boolean);
    pairs.forEach(function (p) {
      p.usd = null;
      for (var s = 0; s < 2; s++) {
        var a = p.t[s].toLowerCase();
        if (a === WQIE.toLowerCase() && qiePrice != null) p.usd = 2 * toNum(DevStation.format(p.r[s], 18, 4)) * qiePrice;
        if (a === QUSDC.toLowerCase()) p.usd = 2 * toNum(DevStation.format(p.r[s], 6, 2));
      }
    });
    pairs.sort(function (x, y) { return (y.usd || 0) - (x.usd || 0); });
    var top = pairs.slice(0, 8);
    await mapLimit(top, 4, async function (p) { p.tok = await Promise.all([token(p.t[0]), token(p.t[1])]); });
    var box = clear($("pairs"));
    var seen = {};
    top.forEach(function (p) {
      if (!p.tok) return;
      var t0 = p.tok[0], t1 = p.tok[1];
      [t0, t1].forEach(function (t) { var a = t.address.toLowerCase(); if (a !== WQIE.toLowerCase() && a !== QUSDC.toLowerCase() && !seen[a]) { seen[a] = 1; discovered.push(t); } });
      var base = [t0, t1].filter(function (t) { var a = t.address.toLowerCase(); return a === WQIE.toLowerCase() || a === QUSDC.toLowerCase(); })[0];
      var other = base === t0 ? t1 : t0;
      var row = h("div", { className: "list-row" + (base ? " click" : ""), title: p.pair, onclick: base ? function () {
        fromKey = base.address.toLowerCase() === WQIE.toLowerCase() ? "QIE" : "QUSDC";
        var ok = other.address.toLowerCase();
        if (ok === QUSDC.toLowerCase()) toKey = "QUSDC"; else if (ok === WQIE.toLowerCase()) toKey = "QIE"; else { toKey = "Custom…"; $("custom").value = other.address; }
        lastQuote = null; shown = null; refresh(); window.scrollTo({ top: 0, behavior: "smooth" });
      } : null }, [
        h("span", { className: "tok-pair" }, [tokenBadge(t0.symbol, 30, t0.address), tokenBadge(t1.symbol, 30, t1.address)]),
        h("span", { className: "grow", style: "min-width:0" }, [
          h("div", { className: "pool-name truncate" }, [t0.symbol + " / " + t1.symbol, unlistedMark(t0), unlistedMark(t1)]),
          h("div", { className: "pool-sub num truncate", text: compact(toNum(DevStation.format(p.r[0], t0.decimals, 4))) + " " + t0.symbol + " · " + compact(toNum(DevStation.format(p.r[1], t1.decimals, 4))) + " " + t1.symbol })
        ]),
        h("span", { className: "pool-tvl" }, [h("div", { className: "v num", text: p.usd != null ? usd(p.usd) : "–" }), h("div", { className: "xs muted", text: "liquidity" })])
      ]);
      box.appendChild(row);
    });
    if (!box.firstChild) box.appendChild(h("div", { className: "list-row muted small", text: "No pools to show." }));
  } catch (e) {
    clear($("pairs")).appendChild(h("div", { className: "list-row small bad", text: "Could not read QIEDEX's pools: " + errText(e) }));
  }
}

async function loadPrice() {
  try {
    var q = await quote("1", "QIE", "QUSDC");
    qiePrice = toNum(DevStation.format(q.outWei, 6, 6));
    $("qiePrice").textContent = "$" + qiePrice.toFixed(4);
  } catch (e) { $("qiePrice").textContent = "–"; }
}

setInterval(function () {
  if (document.hidden || swapping || quoting || !amountEntered() || !$("picker").classList.contains("hidden")) return;
  refresh();
}, 20000);

function onContext() { showBalance(); }
renderTokens();
refresh();
loadPrice().then(function () { if (shown) { setUsd("payUsd", shown.a.symbol, toNum($("amount").value)); setUsd("recvUsd", shown.b.symbol, toNum(DevStation.format(shown.outWei, shown.b.decimals, 6))); } loadPools(); });

// ── terminal ──
DevStation.command("price", async function (args, io) {
  var q = await quote("1", "QIE", "QUSDC");
  await io.print("1 QIE ≈ " + DevStation.format(q.outWei, 6, 6) + " QUSDC on QIEDEX", "success");
});
DevStation.command("quote", async function (args, io) {
  if (args.length < 3) { await io.print("usage: qiedex quote <amount> <from> <to>, e.g. qiedex quote 5 QIE QUSDC", "warning"); return; }
  var q = await quote(args[0], args[1], args[2]);
  await io.print(args[0] + " " + q.a.symbol + " ≈ " + DevStation.format(q.outWei, q.b.decimals, 6) + " " + q.b.symbol + " (route " + q.path.map(short).join(" → ") + ")", "success");
});
DevStation.command("pairs", async function (args, io) {
  var n = await read(FACTORY, FACTORY_ABI, "allPairsLength");
  await io.print("QIEDEX has " + n + " trading pairs on QIE Mainnet.", "success");
});
`,
});

export const qiedexPlugin: PluginManifest = {
  manifest: 1,
  id: "qiedex",
  name: "QIEDEX",
  version: "1.0.0",
  publisher: "DevStation for QIE",
  description:
    "Swap on QIE's exchange, get live quotes, and call QIEDEX from your contracts: router interface, an example swapper and terminal quotes.",
  homepage: "https://qiedex.qie.digital",
  badge: "DX",
  networks: [1990],
  permissions: ["wallet", "editor", "terminal"],
  contracts: [
    {
      chainId: 1990,
      address: QIEDEX.router,
      name: "QIEDEX Router",
      about: "QIE's exchange: swaps tokens and manages liquidity (Uniswap V2 interface).",
      calls: {
        swapExactETHForTokens:
          "Swaps the QIE you send for a token on QIEDEX. You get at least the minimum shown, or nothing happens.",
        swapExactTokensForETH:
          "Swaps a token for QIE on QIEDEX. You get at least the minimum shown, or nothing happens.",
        swapExactTokensForTokens:
          "Swaps one token for another on QIEDEX. You get at least the minimum shown, or nothing happens.",
        addLiquidityETH: "Adds QIE and a token to a QIEDEX pool; you receive pool tokens.",
        removeLiquidityETH: "Takes your QIE and token back out of a QIEDEX pool.",
      },
    },
    {
      chainId: 1990,
      address: QIEDEX.factory,
      name: "QIEDEX Factory",
      about: "Creates QIEDEX trading pairs and lists them.",
      calls: { createPair: "Creates a new QIEDEX trading pair for two tokens." },
    },
    {
      chainId: 1990,
      address: QIEDEX.wqie,
      name: "WQIE (wrapped QIE)",
      about: "QIE as a token, one for one; what QIEDEX and QIELend trade.",
      calls: {
        deposit: "Wraps the QIE you send into the same amount of WQIE.",
        withdraw: "Unwraps WQIE back into QIE.",
        approve: "Lets the named contract move your WQIE, up to the amount shown.",
      },
    },
    {
      chainId: 1990,
      address: QIEDEX.qusdc,
      name: "QUSDC",
      about: "QIE's dollar stablecoin (6 decimals).",
      calls: {
        approve: "Lets the named contract move your QUSDC, up to the amount shown.",
        transfer: "Sends QUSDC from your wallet.",
      },
    },
  ],
  ai: {
    context: [
      "QIEDEX is QIE's exchange, on QIE Mainnet (chain 1990) only. It is a Uniswap V2 fork: use the Uniswap V2 router interface, where ETH means QIE.",
      `Router ${QIEDEX.router}; factory ${QIEDEX.factory}; WQIE (the router's WETH()) ${QIEDEX.wqie}; QUSDC ${QIEDEX.qusdc} (6 decimals).`,
      "Swap QIE for a token: router.swapExactETHForTokens{value: amountIn}(amountOutMin, [WQIE, token], to, deadline). Token for QIE: approve the router, then swapExactTokensForETH(amountIn, amountOutMin, [token, WQIE], to, deadline). Quote with getAmountsOut(amountIn, path).",
      "Always pass a real amountOutMin (from getAmountsOut minus slippage), never 0, and a deadline. Declare the interface in the same file (no imports of Uniswap packages).",
    ].join("\n"),
  },
  snippets: [
    {
      name: "QIEDEX router interface",
      path: "IQiedexRouter.sol",
      about: "IQiedexRouter and IQiedexFactory with the mainnet addresses.",
      code: ROUTER_SOL,
    },
    {
      name: "Swap QIE for a token",
      path: "QieToTokenSwapper.sol",
      about: "A contract that swaps the QIE sent to it on QIEDEX (needs IQiedexRouter.sol).",
      code: SWAPPER_SOL,
    },
  ],
  commands: [
    { name: "price", usage: "qiedex price", about: "What 1 QIE is worth in QUSDC on QIEDEX." },
    {
      name: "quote",
      usage: "qiedex quote <amount> <from> <to>",
      about: "Quote a swap: tokens are QIE, QUSDC, WQIE or a 0x address.",
    },
    { name: "pairs", usage: "qiedex pairs", about: "How many trading pairs QIEDEX has." },
  ],
  panel: { html: PANEL },
};
