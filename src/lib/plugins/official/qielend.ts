import type { PluginManifest } from "../manifest";
import { panelHtml } from "./shell";
import { LEND_ERRORS_JS } from "./qielend-errors";

// QIELend, QIE's lending market: a Compound V2 fork on QIE Mainnet.
// Addresses from QIELend's own app (qielend.qie.digital), checked on chain:
// the comptroller proxy (unitroller) lists exactly these four markets, its
// implementation is the comptroller below, and each market's underlying()
// is the token named (read on chain 2 Dec 2026). Its WETH is
// 0x95322ccB…a4A2, not the WETH QIE's token list publishes (0xAC8d…6728),
// so it gets a lettered badge rather than that token's logo.

export const QIELEND = {
  /** The comptroller proxy: the address to call. */
  comptroller: "0x69a31E3D361C69B37463aa67Ef93067dC760fBD4",
  /** Its implementation; never called directly. */
  comptrollerImpl: "0x8E66Ab11E2990d8Cc9C5609Dc42C137Bb0fb51B6",
  oracle: "0x02D1D90247C030Cb69c6Db90e0d891d710c215E0",
  markets: [
    {
      symbol: "qQUSDC",
      underlying: "QUSDC",
      address: "0x3EcD3b3fa22Cc251301BA78F4Ba014f78B6FE542",
      token: "0x3F43DA82eC9A4f5285F10FaF1F26EcA7319E5DA5",
    },
    {
      symbol: "qWQIE",
      underlying: "WQIE",
      address: "0x25A9bD97C90161A622a75A4Fd87ea0e7507324CA",
      token: "0x0087904D95BEe9E5F24dc8852804b547981A9139",
    },
    {
      symbol: "qWBNB",
      underlying: "WBNB",
      address: "0xD072cDDc4e8A15EE532F7fB7AC583a3715b5261f",
      token: "0x9e02ba5dE6d26D5Ca5688Ed3999C6bcF4F3e966E",
    },
    {
      symbol: "qWETH",
      underlying: "WETH",
      address: "0x0b8F865dd5E822323F3B45554bdbC8De3715dA60",
      token: "0x95322ccB3fb8dDefD210805EE18662762a0bc4A2",
    },
  ],
  wqie: "0x0087904D95BEe9E5F24dc8852804b547981A9139",
} as const;

const LEND_SOL = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// QIELend on QIE Mainnet: a Compound V2 fork. Markets are "qTokens".
/// Comptroller (proxy, call this one): 0x69a31E3D361C69B37463aa67Ef93067dC760fBD4
/// Markets:
///   qQUSDC 0x3EcD3b3fa22Cc251301BA78F4Ba014f78B6FE542 (QUSDC, 6 decimals)
///   qWQIE  0x25A9bD97C90161A622a75A4Fd87ea0e7507324CA (WQIE: wrap QIE first)
///   qWBNB  0xD072cDDc4e8A15EE532F7fB7AC583a3715b5261f
///   qWETH  0x0b8F865dd5E822323F3B45554bdbC8De3715dA60
/// Every function returning uint256 "error" returns 0 on success, as in Compound.
interface IQToken {
    function underlying() external view returns (address);
    function mint(uint256 mintAmount) external returns (uint256);
    function redeem(uint256 redeemTokens) external returns (uint256);
    function redeemUnderlying(uint256 redeemAmount) external returns (uint256);
    function borrow(uint256 borrowAmount) external returns (uint256);
    function repayBorrow(uint256 repayAmount) external returns (uint256);
    function balanceOf(address owner) external view returns (uint256);
    function borrowBalanceStored(address account) external view returns (uint256);
    function exchangeRateStored() external view returns (uint256);
    function supplyRatePerBlock() external view returns (uint256);
    function borrowRatePerBlock() external view returns (uint256);
    function getCash() external view returns (uint256);
    function interestRateModel() external view returns (address);
}

interface IInterestRateModel {
    /// The blocks a year this market's rates assume (8,520,000 on QIELend).
    function blocksPerYear() external view returns (uint256);
}

interface IQieLendComptroller {
    function enterMarkets(address[] calldata qTokens) external returns (uint256[] memory);
    function exitMarket(address qToken) external returns (uint256);
    function getAllMarkets() external view returns (address[] memory);
    function getAccountLiquidity(address account) external view returns (uint256 error, uint256 liquidity, uint256 shortfall);
    function checkMembership(address account, address qToken) external view returns (bool);
}

/// @title QieLendRates
/// @notice Read-only helper: a market's yearly supply and borrow rates and
///         how much of the underlying an account has supplied.
/// @dev Rates are per block. Each market's interest rate model says how many
///      blocks a year it assumes (8,520,000 on QIELend); use that, not a guess.
contract QieLendRates {
    /// Yearly rates, 1e18 = 100%.
    function ratesPerYear(IQToken market) external view returns (uint256 supply, uint256 borrow) {
        uint256 blocks = IInterestRateModel(market.interestRateModel()).blocksPerYear();
        supply = market.supplyRatePerBlock() * blocks;
        borrow = market.borrowRatePerBlock() * blocks;
    }

    /// Underlying an account has supplied (at the last accrued rate).
    function supplied(IQToken market, address account) external view returns (uint256) {
        return (market.balanceOf(account) * market.exchangeRateStored()) / 1e18;
    }
}
`;

const CSS = String.raw`
.summary { padding:0; overflow:hidden; }
.sum-grid { display:grid; grid-template-columns:1.6fr 1fr; }
.sum-stats { display:grid; grid-template-columns:repeat(3, 1fr); }
.sum { padding:16px; border-right:1px solid var(--border); min-width:0; }
.sum .k { display:flex; align-items:center; gap:6px; font-size:12px; color:var(--muted); font-weight:550; }
.sum .k .sw { width:8px; height:8px; border-radius:3px; }
.sum .v { font-size:22px; font-weight:700; letter-spacing:-.02em; margin-top:4px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.sum .s { font-size:12px; color:var(--faint); margin-top:2px; }
.health { display:flex; align-items:center; gap:14px; padding:14px 16px; }
.gauge { position:relative; width:128px; height:76px; flex-shrink:0; }
.gauge svg { width:100%; height:100%; overflow:visible; }
.gauge path { fill:none; stroke-width:10; stroke-linecap:round; }
.gauge .track { stroke:var(--surface-3); }
.gauge .fill { transition:stroke-dasharray .8s var(--ease), stroke .3s; }
.gauge .mid { position:absolute; left:0; right:0; bottom:0; text-align:center; }
.gauge .hf { font-size:20px; font-weight:750; letter-spacing:-.02em; line-height:1; }
.gauge .hl { font-size:10.5px; color:var(--muted); text-transform:uppercase; letter-spacing:.06em; margin-top:3px; }
.health .info { min-width:0; flex:1; }
.health .bar { margin:8px 0 4px; }
.acct-line { padding:10px 16px; border-top:1px solid var(--border); font-size:12.5px; color:var(--muted); display:flex; gap:8px; align-items:center; }
@media (max-width:720px) { .sum-grid { grid-template-columns:1fr; } .health { border-top:1px solid var(--border); } .sum:last-child { border-right:0; } }
@media (max-width:460px) { .sum-stats { grid-template-columns:1fr 1fr; } .sum:nth-child(2) { border-right:0; } .sum:nth-child(3) { grid-column:span 2; border-top:1px solid var(--border); border-right:0; } .sum .v { font-size:19px; } }
.mk-head, .mk-row { display:grid; grid-template-columns:minmax(150px,1.5fr) .9fr .9fr 1.5fr 1.3fr 20px; gap:12px; align-items:center; padding:12px 16px; }
.mk-head { font-size:11.5px; color:var(--muted); font-weight:550; border-bottom:1px solid var(--border); padding-top:10px; padding-bottom:10px; }
.mk-head .r, .mk-row .r { text-align:right; }
.mk-row { border-top:1px solid var(--border); cursor:pointer; transition:background .15s var(--ease); }
.mk-row:first-of-type { border-top:0; }
.mk-row:hover { background:var(--surface-2); }
.mk-row:hover .go { color:var(--fg); transform:translateX(2px); }
.mk-row .go { color:var(--faint); transition:transform .15s var(--ease), color .15s; }
.asset { display:flex; align-items:center; gap:10px; min-width:0; }
.asset .nm { font-weight:650; } .asset .sub { font-size:11.5px; color:var(--muted); }
.apy { font-weight:650; font-size:14px; }
.apy.s { color:var(--ok); } .apy.b { color:var(--warn); }
.util .bar { margin-top:6px; height:5px; }
.util .top { display:flex; justify-content:space-between; gap:6px; font-size:13px; font-weight:600; }
.util .top span:last-child { color:var(--muted); font-weight:500; font-size:12px; }
.pos { font-size:13px; text-align:right; line-height:1.35; }
.pos .b { color:var(--warn); }
.lbl { display:none; font-size:11px; color:var(--muted); font-weight:550; }
@media (max-width:640px) {
  .mk-head { display:none; }
  .mk-row { grid-template-columns:1fr 1fr 1fr; grid-template-areas:"asset asset go" "sup bor pos" "util util util"; row-gap:10px; }
  .mk-row > :nth-child(1) { grid-area:asset; } .mk-row > :nth-child(2) { grid-area:sup; } .mk-row > :nth-child(3) { grid-area:bor; }
  .mk-row > :nth-child(4) { grid-area:util; } .mk-row > :nth-child(5) { grid-area:pos; } .mk-row > :nth-child(6) { grid-area:go; justify-self:end; }
  .mk-row .r { text-align:left; } .pos { text-align:right; } .lbl { display:block; }
}
.sheet { max-width:480px; }
.sheet .amtbox { margin-top:14px; padding:14px; border-radius:16px; background:var(--surface-2); border:1px solid transparent; }
.sheet .amtbox:focus-within { border-color:var(--border-strong); }
.sheet .amt { width:100%; font-size:30px; font-weight:650; letter-spacing:-.03em; background:transparent; border:0; outline:none; padding:0; color:var(--fg); }
.sheet .kvs { margin-top:12px; padding:6px 2px; }
.coll { display:flex; align-items:center; justify-content:space-between; gap:10px; margin-top:6px; padding:10px 12px; border:1px solid var(--border); border-radius:var(--r); }
`;

const PANEL = panelHtml({
  title: "QIELend",
  plugin: "qielend",
  network: 1990,
  css: CSS,
  body: String.raw`
<main class="wrap wide">
  <section class="card summary" aria-label="Your position">
    <div class="sum-grid">
      <div class="sum-stats">
        <div class="sum"><div class="k"><span class="sw" style="background:var(--ok)"></span>Supplied</div><div id="sSupplied" class="v num"><span class="sk" style="width:90px;height:22px"></span></div><div id="sSuppliedSub" class="s">&nbsp;</div></div>
        <div class="sum"><div class="k"><span class="sw" style="background:var(--warn)"></span>Borrowed</div><div id="sBorrowed" class="v num"><span class="sk" style="width:80px;height:22px"></span></div><div id="sBorrowedSub" class="s">&nbsp;</div></div>
        <div class="sum"><div class="k"><i data-icon="trend" data-size="13"></i>Net APY</div><div id="sNet" class="v num"><span class="sk" style="width:60px;height:22px"></span></div><div class="s">on what you supply</div></div>
      </div>
      <div class="health">
        <div class="gauge" aria-hidden="true">
          <svg viewBox="0 0 128 72"><path class="track" d="M10 64 A54 54 0 0 1 118 64" pathLength="100"/><path id="gFill" class="fill" d="M10 64 A54 54 0 0 1 118 64" pathLength="100" style="stroke-dasharray:0 100"/></svg>
          <div class="mid"><div id="hf" class="hf num">–</div><div class="hl">Health</div></div>
        </div>
        <div class="info">
          <div class="between"><b class="small">Borrow limit used</b><span id="usedPct" class="small num muted">–</span></div>
          <div class="bar"><i id="usedBar" style="width:0%"></i></div>
          <div id="hfText" class="xs muted">Connect a wallet to see your positions.</div>
        </div>
      </div>
    </div>
    <div class="acct-line"><i data-icon="shield" data-size="14"></i><span id="account" class="grow">Loading…</span></div>
  </section>

  <h2 class="section"><span>Markets <span id="mkTotals" class="sub"></span></span><button id="reload" class="btn btn-ghost btn-sm" title="Read QIELend again"><i data-icon="refresh" data-size="14"></i>Refresh</button></h2>
  <section class="card list" style="padding:0;overflow:hidden" aria-label="QIELend markets">
    <div class="mk-head"><span>Asset</span><span title="Yearly supply rate, compounded daily">Supply APY</span><span title="Yearly borrow rate, compounded daily">Borrow APY</span><span>Total supplied · utilisation</span><span class="r">Your position</span><span></span></div>
    <div id="markets"></div>
  </section>
  <div class="callout warn" style="margin-top:12px"><i data-icon="alert"></i><span>Borrowing needs collateral and can be liquidated. Keep your health above 1.</span></div>

  <h2 class="section">Build with QIELend</h2>
  <div class="files">
    <button id="addIface" class="file"><span class="ficon"><i data-icon="file"></i></span><span class="grow"><span class="fname">IQieLend.sol</span><br><span class="fabout">qToken and comptroller interfaces, every address, a rates helper</span></span></button>
  </div>
  <div id="fileStatus" class="status"></div>
</main>

<div id="sheet" class="sheet-bg hidden" role="dialog" aria-modal="true" aria-labelledby="shTitle">
  <div class="sheet">
    <div class="sheet-handle"></div>
    <div class="between">
      <div class="row" style="gap:10px"><span id="shBadge"></span><div><div id="shTitle" style="font-weight:700;font-size:16px"></div><div id="shSub" class="xs muted"></div></div></div>
      <button id="shClose" class="btn btn-ghost btn-icon btn-sm" aria-label="Close"><i data-icon="x" data-size="16"></i></button>
    </div>
    <div id="tabs" class="seg full" role="tablist" style="margin-top:14px">
      <button data-tab="supply" aria-selected="true">Supply</button><button data-tab="withdraw">Withdraw</button><button data-tab="borrow">Borrow</button><button data-tab="repay">Repay</button>
    </div>
    <div class="amtbox">
      <div class="between small muted"><span id="amtLabel">Amount</span><span class="row" style="gap:6px"><span id="avail" class="num"></span><button id="max" class="link small hidden" style="font-weight:650">Max</button></span></div>
      <div class="row" style="margin-top:6px;flex-wrap:nowrap"><input id="amount" class="amt num" value="1" inputmode="decimal" autocomplete="off" placeholder="0" aria-label="Amount"><span id="amtSym" class="pill"></span></div>
      <div id="amtUsd" class="small muted num">&nbsp;</div>
    </div>
    <div class="kvs">
      <div class="kv"><span id="rateLabel">Supply APY</span><span id="rateVal" class="num"></span></div>
      <div class="kv"><span>You supply</span><span id="mineVal" class="num"></span></div>
      <div class="kv"><span>You owe</span><span id="owedVal" class="num"></span></div>
      <div class="kv"><span>Collateral factor</span><span id="cfVal" class="num"></span></div>
    </div>
    <div id="collRow" class="coll"><span class="small"><b>Collateral</b><br><span id="collText" class="xs muted"></span></span><button id="collateral" class="btn btn-sm">Use as collateral</button></div>
    <div id="wrapRow" class="coll hidden"><span class="small"><b>Have QIE?</b><br><span class="xs muted">QIELend takes WQIE: wrap the amount above first.</span></span><button id="wrap" class="btn btn-sm">Wrap QIE → WQIE</button></div>
    <div id="borrowWarn" class="callout warn hidden" style="margin-top:10px"><i data-icon="alert"></i><span>Borrowing needs collateral and can be liquidated.</span></div>
    <button id="act" class="btn btn-primary btn-lg btn-block" style="margin-top:14px">Supply</button>
    <div id="status" class="status" role="status"></div>
  </div>
</div>
`,
  script: String.raw`
var MAINNET = 1990;
// What QIELend's interest rate models return for blocksPerYear(); used only
// if that read fails.
var DEFAULT_BLOCKS_PER_YEAR = "8520000";
${LEND_ERRORS_JS}
var COMPTROLLER = "${QIELEND.comptroller}", WQIE = "${QIELEND.wqie}", ORACLE = "${QIELEND.oracle}";
var MARKETS = ${JSON.stringify(QIELEND.markets)};
var Q = [
  { type: "function", name: "underlying", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "supplyRatePerBlock", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "borrowRatePerBlock", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "exchangeRateStored", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "totalSupply", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "totalBorrows", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "getCash", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "totalReserves", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "borrowBalanceStored", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "interestRateModel", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "mint", stateMutability: "nonpayable", inputs: [{ name: "mintAmount", type: "uint256" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "redeemUnderlying", stateMutability: "nonpayable", inputs: [{ name: "redeemAmount", type: "uint256" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "borrow", stateMutability: "nonpayable", inputs: [{ name: "borrowAmount", type: "uint256" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "repayBorrow", stateMutability: "nonpayable", inputs: [{ name: "repayAmount", type: "uint256" }], outputs: [{ type: "uint256" }] }
];
var ERC20 = [
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "allowance", stateMutability: "view", inputs: [{ type: "address" }, { type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "spender", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "deposit", stateMutability: "payable", inputs: [], outputs: [] }
];
var COMP = [
  { type: "function", name: "getAccountLiquidity", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }] },
  { type: "function", name: "checkMembership", stateMutability: "view", inputs: [{ type: "address" }, { type: "address" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "markets", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "bool" }, { type: "uint256" }, { type: "bool" }] },
  { type: "function", name: "enterMarkets", stateMutability: "nonpayable", inputs: [{ name: "qTokens", type: "address[]" }], outputs: [{ type: "uint256[]" }] }
];
var IRM = [{ type: "function", name: "blocksPerYear", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] }];
var ORACLE_ABI = [{ type: "function", name: "getUnderlyingPrice", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] }];
function read(address, abi, fn, args) { return DevStation.read({ chainId: MAINNET, address: address, abi: abi, functionName: fn, args: args || [] }); }
function apy(r, perBlock) { return apyOf(perBlock, r.blocksPerYear); }
function pct(f, d) { return (f * 100).toFixed(d == null ? 2 : d) + "%"; }
function quiet(p, fallback) { return p.catch(function () { return fallback; }); }

var meta = {};
async function info(m) {
  if (!meta[m.address]) {
    var u = await read(m.address, Q, "underlying");
    var bpy = await quiet(read(m.address, Q, "interestRateModel").then(function (irm) { return read(irm, IRM, "blocksPerYear"); }), null);
    if (bpy == null || String(bpy) === "0") bpy = DEFAULT_BLOCKS_PER_YEAR;
    meta[m.address] = { underlying: u, decimals: Number(await read(u, ERC20, "decimals")), blocksPerYear: String(bpy) };
  }
  return meta[m.address];
}

async function loadMarket(m, who) {
  var i = await info(m);
  var r = await Promise.all([read(m.address, Q, "supplyRatePerBlock"), read(m.address, Q, "borrowRatePerBlock"),
    read(m.address, Q, "exchangeRateStored"), read(m.address, Q, "totalSupply"),
    who ? read(m.address, Q, "balanceOf", [who]) : "0", who ? read(m.address, Q, "borrowBalanceStored", [who]) : "0",
    who ? read(COMPTROLLER, COMP, "checkMembership", [who, m.address]) : false]);
  var rate = BigInt(r[2]);
  return { m: m, decimals: i.decimals, underlying: i.underlying, blocksPerYear: i.blocksPerYear,
    supplyApr: aprOf(r[0], i.blocksPerYear), borrowApr: aprOf(r[1], i.blocksPerYear),
    total: (BigInt(r[3]) * rate / 10n ** 18n).toString(), mine: (BigInt(r[4]) * rate / 10n ** 18n).toString(),
    owed: String(r[5]), collateral: r[6], supplyRate: String(r[0]), borrowRate: String(r[1]) };
}
// For the dashboard only: utilisation, price and collateral factor. Any of
// them failing leaves its figure blank.
async function loadExtras(r) {
  var x = await Promise.all([quiet(read(r.m.address, Q, "totalBorrows"), null), quiet(read(r.m.address, Q, "getCash"), null),
    quiet(read(r.m.address, Q, "totalReserves"), "0"), quiet(read(ORACLE, ORACLE_ABI, "getUnderlyingPrice", [r.m.address]), null),
    quiet(read(COMPTROLLER, COMP, "markets", [r.m.address]), null)]);
  r.borrows = x[0];
  var denom = x[0] != null && x[1] != null ? BigInt(x[1]) + BigInt(x[0]) - BigInt(x[2]) : 0n;
  r.util = denom > 0n ? Number(BigInt(x[0]) * 10000n / denom) / 10000 : null;
  r.price = x[3];
  r.cf = x[4] ? toNum(DevStation.format(String(x[4][1]), 18, 4)) : null;
  return r;
}
// A token amount in dollars: the oracle's price is scaled to 1e(36 - decimals).
function usdOf(r, amount) { if (r.price == null) return null; return toNum(DevStation.format((BigInt(amount) * BigInt(r.price) / 10n ** 18n).toString(), 18, 6)); }

async function account(who) {
  var l = await read(COMPTROLLER, COMP, "getAccountLiquidity", [who]);
  if (BigInt(l[2]) > 0n) return "Short by $" + DevStation.format(l[2], 18, 2) + ": what you borrowed exceeds your collateral's limit.";
  return "You can borrow up to $" + DevStation.format(l[1], 18, 2) + " more.";
}

// ── panel ──
var rows = [], current = MARKETS[0].address, tab = "supply", wallet = {}, repayAll = false;
function selected() { var a = current; return MARKETS.filter(function (m) { return m.address === a; })[0]; }
function rowOf(m) { return rows.filter(function (r) { return r.m.address === m.address; })[0]; }

function skeletonRows() {
  var box = clear($("markets"));
  MARKETS.forEach(function (m) {
    box.appendChild(h("div", { className: "mk-row" }, [
      h("div", { className: "asset" }, [tokenBadge(m.underlying, 34, m.token), h("div", {}, [h("div", { className: "nm", text: m.underlying }), h("div", { className: "sub", text: m.symbol })])]),
      h("span", { className: "sk", style: "width:52px" }), h("span", { className: "sk", style: "width:52px" }),
      h("span", { className: "sk", style: "width:100%;max-width:160px" }), h("span", { className: "sk", style: "width:60px;justify-self:end" }), h("span")
    ]));
  });
}
function renderRows() {
  var box = clear($("markets"));
  rows.forEach(function (r) {
    var mine = BigInt(r.mine) > 0n, owes = BigInt(r.owed) > 0n;
    var utilPct = r.util == null ? null : Math.max(0, Math.min(1, r.util));
    var totalUsd = usdOf(r, r.total);
    var asset = h("div", { className: "asset" }, [tokenBadge(r.m.underlying, 34, r.m.token), h("div", { style: "min-width:0" }, [
      h("div", { className: "row", style: "gap:6px" }, [h("span", { className: "nm", text: r.m.underlying }), r.collateral ? h("span", { className: "pill ok sm", title: "Counts as collateral", text: "Collateral" }) : null]),
      h("div", { className: "sub", text: r.m.symbol + (r.cf != null ? " · " + pct(r.cf, 0) + " LTV" : "") })])]);
    var pos = h("div", { className: "pos num" }, [h("div", { className: "lbl", text: "You" })]);
    if (!ctx.account) pos.appendChild(h("span", { className: "faint", text: "–" }));
    else if (!mine && !owes) pos.appendChild(h("span", { className: "faint", text: "None" }));
    else {
      if (mine) pos.appendChild(h("div", { text: DevStation.format(r.mine, r.decimals, 4) + " supplied" }));
      if (owes) pos.appendChild(h("div", { className: "b", text: DevStation.format(r.owed, r.decimals, 4) + " owed" }));
    }
    box.appendChild(h("div", { className: "mk-row", role: "button", tabindex: "0", "aria-label": "Open " + r.m.underlying + " market", onclick: function () { openSheet(r.m.address, "supply"); },
      onkeydown: function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openSheet(r.m.address, "supply"); } } }, [
      asset,
      h("div", {}, [h("div", { className: "lbl", text: "Supply APY" }), h("span", { className: "apy s num", title: r.supplyApr + " a year, before compounding", text: pct(apy(r, r.supplyRate)) })]),
      h("div", {}, [h("div", { className: "lbl", text: "Borrow APY" }), h("span", { className: "apy b num", title: r.borrowApr + " a year, before compounding", text: pct(apy(r, r.borrowRate)) })]),
      h("div", { className: "util" }, [
        h("div", { className: "top num" }, [h("span", { text: (totalUsd != null ? usd(totalUsd) : compact(toNum(DevStation.format(r.total, r.decimals, 2))) + " " + r.m.underlying) }),
          h("span", { text: utilPct == null ? "" : pct(utilPct, 0) + " used" })]),
        h("div", { className: "bar" }, [h("i", { style: "width:" + (utilPct == null ? 0 : utilPct * 100) + "%" })])
      ]),
      pos,
      icon("right", 16)
    ]));
  });
  Array.prototype.forEach.call(box.querySelectorAll(".mk-row > svg.i"), function (s) { s.setAttribute("class", "i go"); });
}

function paintSummary(liq) {
  var tSup = 0, tBor = 0, known = true;
  rows.forEach(function (r) { var a = usdOf(r, r.total), b = r.borrows != null ? usdOf(r, r.borrows) : null; if (a != null) tSup += a; if (b != null) tBor += b; if (a == null) known = false; });
  $("mkTotals").textContent = known ? "· " + usd(tSup) + " supplied · " + usd(tBor) + " borrowed" : "";
  if (!ctx.account) {
    ["sSupplied", "sBorrowed", "sNet"].forEach(function (id) { $(id).textContent = "–"; });
    $("sSuppliedSub").textContent = "Connect a wallet"; $("sBorrowedSub").textContent = " ";
    paintGauge(null); return;
  }
  var sup = 0, bor = 0, earn = 0, cost = 0, n = 0, priced = true;
  rows.forEach(function (r) {
    var s = usdOf(r, r.mine), b = usdOf(r, r.owed);
    if (s == null || b == null) { priced = false; return; }
    if (BigInt(r.mine) > 0n) n++;
    sup += s; bor += b; earn += s * apy(r, r.supplyRate); cost += b * apy(r, r.borrowRate);
  });
  if (!priced) { $("sSupplied").textContent = "–"; $("sBorrowed").textContent = "–"; $("sNet").textContent = "–"; paintGauge(null); return; }
  $("sSupplied").textContent = usd(sup); $("sSuppliedSub").textContent = n ? "in " + n + (n === 1 ? " market" : " markets") : "Nothing supplied yet";
  $("sBorrowed").textContent = usd(bor);
  var net = sup > 0 ? (earn - cost) / sup : 0;
  $("sNet").textContent = sup > 0 ? (net >= 0 ? "+" : "") + pct(net) : "–";
  $("sNet").className = "v num " + (sup > 0 ? (net >= 0 ? "ok" : "bad") : "");
  if (!liq) { paintGauge(null); return; }
  var limit = bor + toNum(DevStation.format(liq[1], 18, 6)) - toNum(DevStation.format(liq[2], 18, 6));
  $("sBorrowedSub").textContent = limit > 0 ? "of " + usd(limit) + " limit" : "No borrow limit yet";
  paintGauge({ borrowed: bor, limit: limit });
}
function paintGauge(g) {
  var fill = $("gFill"), used = 0, hf = "–", color = "var(--surface-3)", text, label;
  if (!g) { text = ctx.account ? "Your positions could not be priced." : "Connect a wallet to see your positions."; $("usedPct").textContent = "–"; }
  else if (g.borrowed <= 0) { used = 0; hf = "∞"; color = "var(--ok)"; text = g.limit > 0 ? "No debt. You can borrow up to " + usd(g.limit) + "." : "Supply and enable collateral to borrow."; $("usedPct").textContent = "0%"; }
  else {
    used = g.limit > 0 ? Math.min(1, g.borrowed / g.limit) : 1;
    var health = g.limit / g.borrowed;
    hf = health >= 10 ? ">10" : health.toFixed(2);
    color = health >= 2 ? "var(--ok)" : health >= 1.25 ? "var(--warn)" : "var(--bad)";
    label = health >= 2 ? "Safe" : health >= 1.25 ? "Moderate risk" : health >= 1 ? "High risk: repay or add collateral" : "Liquidatable";
    text = label + ". Below 1.00 your collateral can be liquidated.";
    $("usedPct").textContent = pct(used, 0);
  }
  fill.style.stroke = color; fill.style.strokeDasharray = Math.max(0.01, used * 100) + " 100";
  if (!g || g.borrowed <= 0) fill.style.strokeDasharray = (g ? 100 : 0) + " 100";
  $("hf").textContent = hf; $("hf").style.color = g ? color : "";
  $("usedBar").style.width = (used * 100) + "%";
  $("usedBar").style.background = g && g.borrowed > 0 ? color : "";
  $("hfText").textContent = text;
}

var loading = false;
async function refresh() {
  if (loading) return; loading = true;
  if (!rows.length) skeletonRows();
  try {
    rows = await Promise.all(MARKETS.map(function (m) { return loadMarket(m, ctx.account).then(loadExtras); }));
    renderRows();
    var liq = ctx.account ? await quiet(read(COMPTROLLER, COMP, "getAccountLiquidity", [ctx.account]), null) : null;
    paintSummary(liq);
    $("account").textContent = ctx.account ? await account(ctx.account) : "No wallet connected: rates are live, positions need a wallet.";
    if (!$("sheet").classList.contains("hidden")) paintSheet();
  } catch (e) { $("account").textContent = "Could not read QIELend: " + errText(e); }
  loading = false;
}

// QIELend refuses an action by returning an error code, not by reverting,
// so a mined transaction proves nothing. For QIELend calls (check set):
// simulate from the user's account and send only if every code is 0, then
// look for a Failure log in the receipt.
async function send(label, address, abi, fn, args, value, check) {
  if (check) {
    setStatus("status", label + ": checking with QIELend…");
    var sim;
    try { sim = await DevStation.simulate({ chainId: MAINNET, address: address, abi: abi, functionName: fn, args: args, value: value }); }
    catch (e) { throw new Error(label + " not sent: it would fail. " + errText(e)); }
    var problem = lendResultProblem(sim, check);
    if (problem) throw new Error(label + " not sent. " + problem);
  }
  setStatus("status", label + ": approve it on the review screen…");
  var hash = await DevStation.write({ chainId: MAINNET, address: address, abi: abi, functionName: fn, args: args, value: value });
  setStatus("status", label + "… " + short(hash));
  var r = await DevStation.wait({ chainId: MAINNET, hash: hash });
  if (r.status !== "success") throw new Error(label + " reverted.");
  if (check) {
    var failed = lendFailureInLogs(r.logs, [address], check === "collateral");
    if (failed) throw new Error(label + " failed: QIELend refused it on chain: " + failed + ". Only the network fee was spent.");
  }
  return hash;
}
async function ensureBalance(i, m, amount) {
  var have = BigInt(await read(i.underlying, ERC20, "balanceOf", [ctx.account]));
  if (have < BigInt(amount)) throw new Error("Your wallet holds " + DevStation.format(have.toString(), i.decimals, 6) + " " + m.underlying + ": not enough.");
}
async function ensureAllowance(token, spender, amount, symbol) {
  var a = await read(token, ERC20, "allowance", [ctx.account, spender]);
  if (BigInt(a) < BigInt(amount)) await send("Let QIELend move your " + symbol, token, ERC20, "approve", [spender, amount]);
}
// Repaying everything: repayBorrow(type(uint256).max) repays the debt with
// the interest accrued up to that block. The approval covers what is owed now
// plus 0.1%, for the interest that accrues before it is mined.
function repayAllowance(owed) { var o = BigInt(owed); return (o + o / 1000n + 1n).toString(); }
var RUN = {
  supply: async function (m, i, amount) { await ensureBalance(i, m, amount); await ensureAllowance(i.underlying, m.address, amount, m.underlying); return send("Supply", m.address, Q, "mint", [amount], undefined, "supply"); },
  withdraw: function (m, i, amount) { return send("Withdraw", m.address, Q, "redeemUnderlying", [amount], undefined, "withdraw"); },
  borrow: function (m, i, amount) { return send("Borrow", m.address, Q, "borrow", [amount], undefined, "borrow"); },
  repay: async function (m, i, amount) {
    if (repayAll) {
      var owed = String(await read(m.address, Q, "borrowBalanceStored", [ctx.account]));
      if (owed === "0") throw new Error("You owe nothing on this market.");
      var cover = repayAllowance(owed);
      await ensureBalance(i, m, cover);
      await ensureAllowance(i.underlying, m.address, cover, m.underlying);
      return send("Repay all", m.address, Q, "repayBorrow", [MAX_UINT], undefined, "repay");
    }
    var debt = BigInt(await read(m.address, Q, "borrowBalanceStored", [ctx.account]));
    if (BigInt(amount) > debt) throw new Error("You owe " + DevStation.format(debt.toString(), i.decimals, 6) + " " + m.underlying + ": enter that or less, or use Max to repay all.");
    await ensureBalance(i, m, amount);
    await ensureAllowance(i.underlying, m.address, amount, m.underlying);
    return send("Repay", m.address, Q, "repayBorrow", [amount], undefined, "repay");
  },
  collateral: async function (m) {
    var hash = await send("Use " + m.underlying + " as collateral", COMPTROLLER, COMP, "enterMarkets", [[m.address]], undefined, "collateral");
    // enterMarkets logs nothing when it refuses a market: read the result back.
    if (!(await read(COMPTROLLER, COMP, "checkMembership", [ctx.account, m.address]))) throw new Error("The transaction was mined but QIELend did not enable " + m.underlying + " as collateral.");
    return hash;
  },
  wrap: function (m, i, amount) { return send("Wrap QIE", WQIE, ERC20, "deposit", [], amount); }
};
var acting = false;
function action(btn, kind) {
  btn.addEventListener("click", async function () {
    if (!ctx.account) { setStatus("status", "Connect a wallet first.", "warn"); return; }
    var k = kind === "tab" ? tab : kind;
    var m = selected(); acting = true; busy(btn, true, "Confirm in your wallet");
    try {
      var i = await info(m);
      var all = k === "repay" && repayAll;
      var amount = k === "collateral" || all ? null : DevStation.parse($("amount").value, i.decimals);
      var hash = await RUN[k](m, i, amount);
      setStatus("status", "Done: confirmed on QIE Mainnet. Transaction " + short(hash), "ok");
      toast(TITLES[k] + " " + (k === "collateral" ? m.underlying : all ? "all " + m.underlying + " owed" : $("amount").value + " " + (k === "wrap" ? "QIE" : m.underlying)) + ": done", "ok", txAction(MAINNET, hash));
      repayAll = false;
      refresh(); loadWallet(m);
    } catch (e) { setStatus("status", errText(e), "bad"); }
    acting = false; busy(btn, false); paintSheet();
  });
}
var TITLES = { supply: "Supply", withdraw: "Withdraw", borrow: "Borrow", repay: "Repay", collateral: "Collateral", wrap: "Wrap" };

// The action sheet.
async function loadWallet(m) {
  if (!ctx.account) return;
  try { var i = await info(m); wallet[m.address] = String(await read(i.underlying, ERC20, "balanceOf", [ctx.account])); } catch (e) { wallet[m.address] = null; }
  paintSheet();
}
function maxFor(r) {
  var w = wallet[r.m.address];
  if (tab === "supply") return w;
  if (tab === "withdraw") return r.mine;
  if (tab === "repay") return w == null ? r.owed : (BigInt(w) < BigInt(r.owed) ? w : r.owed);
  return null;
}
// Repay all is offered when the wallet covers the debt plus the margin above.
function canRepayAll(r) { var w = wallet[r.m.address]; return w != null && BigInt(r.owed) > 0n && BigInt(w) >= BigInt(repayAllowance(r.owed)); }
function amountOk() { var v = $("amount").value.trim(); return /^\d*\.?\d*$/.test(v) && /[1-9]/.test(v); }
function paintSheet() {
  var m = selected(), r = rowOf(m);
  Array.prototype.forEach.call($("tabs").children, function (b) { b.setAttribute("aria-selected", String(b.getAttribute("data-tab") === tab)); });
  $("amtSym").textContent = m.underlying;
  $("rateLabel").textContent = tab === "borrow" || tab === "repay" ? "Borrow APY" : "Supply APY";
  $("borrowWarn").classList.toggle("hidden", tab !== "borrow");
  $("wrapRow").classList.toggle("hidden", !(m.underlying === "WQIE" && tab === "supply"));
  if (!r) return;
  $("rateVal").textContent = pct(apy(r, tab === "borrow" || tab === "repay" ? r.borrowRate : r.supplyRate));
  $("rateVal").className = "num " + (tab === "borrow" || tab === "repay" ? "warn" : "ok");
  $("mineVal").textContent = ctx.account ? DevStation.format(r.mine, r.decimals, 6) + " " + m.underlying : "–";
  $("owedVal").textContent = ctx.account ? DevStation.format(r.owed, r.decimals, 6) + " " + m.underlying : "–";
  $("cfVal").textContent = r.cf != null ? pct(r.cf, 0) : "–";
  $("collText").textContent = r.collateral ? "Your " + m.underlying + " supply counts as collateral." : "Count your " + m.underlying + " supply as collateral to borrow against it.";
  $("collateral").classList.toggle("hidden", !!r.collateral);
  if (r.collateral && !$("collRow").querySelector(".pill")) $("collRow").appendChild(h("span", { className: "pill ok sm", text: "Enabled" }));
  if (!r.collateral) Array.prototype.forEach.call($("collRow").querySelectorAll(".pill"), function (p) { p.remove(); });
  var max = ctx.account ? maxFor(r) : null;
  var availLabel = { supply: "Wallet", withdraw: "Supplied", repay: "Owed", borrow: "" }[tab];
  $("avail").textContent = max != null && availLabel ? availLabel + ": " + DevStation.format(max, r.decimals, 4) : "";
  $("max").classList.toggle("hidden", max == null || BigInt(max) === 0n);
  var v = usdOf(r, amountOk() ? safeParse($("amount").value, r.decimals) : "0");
  $("amtUsd").textContent = v ? "≈ " + usd(v) : " ";
  if (acting) return;
  if (tab !== "repay" || !canRepayAll(r)) repayAll = false;
  $("avail").title = tab === "repay" && canRepayAll(r) ? "Max repays everything you owe, interest included" : "";
  var b = $("act"), label = TITLES[tab] + " " + m.underlying, disabled = false;
  if (repayAll) label = "Repay all " + m.underlying + " owed";
  if (!ctx.account) label = "Connect wallet";
  else if (!repayAll && !amountOk()) { label = "Enter an amount"; disabled = true; }
  else if (onWrongNetwork()) label = "Switch to Mainnet";
  clear(b).appendChild(document.createTextNode(label)); b.disabled = disabled; b.classList.toggle("muted-state", disabled);
}
function safeParse(v, d) { try { return DevStation.parse(v, d); } catch (e) { return "0"; } }
function openSheet(address, t) {
  current = address; tab = t || "supply"; repayAll = false; setStatus("status", "");
  var m = selected();
  clear($("shBadge")).appendChild(tokenBadge(m.underlying, 38, m.token));
  $("shTitle").textContent = m.underlying;
  $("shSub").textContent = m.symbol + " market · " + short(m.address);
  $("sheet").classList.remove("hidden");
  paintSheet(); loadWallet(m);
  setTimeout(function () { $("amount").focus(); $("amount").select(); }, 60);
}
function closeSheet() { $("sheet").classList.add("hidden"); }
Array.prototype.forEach.call($("tabs").children, function (b) { b.addEventListener("click", function () { tab = b.getAttribute("data-tab"); repayAll = false; setStatus("status", ""); paintSheet(); }); });
$("shClose").addEventListener("click", closeSheet);
$("sheet").addEventListener("click", function (e) { if (e.target === $("sheet")) closeSheet(); });
document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeSheet(); });
$("amount").addEventListener("input", function () { repayAll = false; paintSheet(); });
$("max").addEventListener("click", function () {
  var r = rowOf(selected()), mx = r && maxFor(r);
  if (mx == null) return;
  $("amount").value = DevStation.format(mx, r.decimals, r.decimals).replace(/,/g, "");
  repayAll = tab === "repay" && canRepayAll(r);
  if (repayAll) setStatus("status", "Repays everything you owe, with the interest accrued until it is mined.");
  paintSheet();
});
$("act").addEventListener("click", function () { if (!ctx.account) toast("Connect a wallet in DevStation to use QIELend.", "info"); });
action($("act"), "tab");
action($("collateral"), "collateral");
action($("wrap"), "wrap");
$("reload").addEventListener("click", refresh);

$("addIface").addEventListener("click", function () {
  DevStation.writeFile("IQieLend.sol", ${JSON.stringify(LEND_SOL)})
    .then(function (p) { setStatus("fileStatus", "Added " + p, "ok"); toast("Added " + p + " to the editor", "ok"); }, function (e) { setStatus("fileStatus", errText(e), "bad"); });
});

function onContext() { wallet = {}; refresh(); }
refresh();
setInterval(function () { if (!document.hidden && !acting) refresh(); }, 30000);

// ── terminal ──
DevStation.command("markets", async function (args, io) {
  var rows = await Promise.all(MARKETS.map(function (m) { return loadMarket(m, null); }));
  await io.print("QIELend on QIE Mainnet (yearly rates):");
  for (var k = 0; k < rows.length; k++) {
    var r = rows[k];
    await io.print("  " + (r.m.underlying + "      ").slice(0, 7) + " supply " + r.supplyApr + "   borrow " + r.borrowApr + "   supplied " + DevStation.format(r.total, r.decimals, 2));
  }
});
DevStation.command("account", async function (args, io) {
  var who = args[0] || ctx.account;
  if (!who || !/^0x[0-9a-fA-F]{40}$/.test(who)) { await io.print("usage: qielend account <address> (or connect a wallet)", "warning"); return; }
  var rows = await Promise.all(MARKETS.map(function (m) { return loadMarket(m, who); }));
  var any = false;
  for (var k = 0; k < rows.length; k++) {
    var r = rows[k];
    if (r.mine === "0" && r.owed === "0") continue;
    any = true;
    await io.print("  " + r.m.underlying + ": supplies " + DevStation.format(r.mine, r.decimals, 4) + ", owes " + DevStation.format(r.owed, r.decimals, 4) + (r.collateral ? " (collateral)" : ""));
  }
  if (!any) await io.print("  No QIELend positions for " + short(who) + ".");
  await io.print(await account(who), "success");
});
`,
});

const marketCalls = {
  mint: "Supplies the amount shown to QIELend; you receive qTokens that earn interest.",
  redeemUnderlying: "Withdraws the amount shown from what you supplied to QIELend.",
  redeem: "Withdraws your supply from QIELend.",
  borrow:
    "Borrows the amount shown from QIELend against your collateral. Interest accrues until you repay.",
  repayBorrow:
    "Repays the amount shown of what you borrowed from QIELend. The largest possible amount (2^256 − 1) means repay everything you owe, interest included.",
};

export const qielendPlugin: PluginManifest = {
  manifest: 1,
  id: "qielend",
  name: "QIELend",
  version: "1.0.0",
  publisher: "DevStation for QIE",
  description:
    "QIE's lending market: live rates, your positions, supply, withdraw, borrow and repay, and the interfaces to use QIELend from your contracts.",
  homepage: "https://qielend.qie.digital",
  badge: "QL",
  networks: [1990],
  permissions: ["wallet", "editor", "terminal"],
  contracts: [
    {
      chainId: 1990,
      address: QIELEND.comptroller,
      name: "QIELend Comptroller",
      about:
        "QIELend's risk manager: which markets you use as collateral and how much you can borrow.",
      calls: {
        enterMarkets:
          "Lets QIELend count your supply in these markets as collateral, so you can borrow against it.",
        exitMarket: "Stops QIELend counting this market as your collateral.",
      },
    },
    ...QIELEND.markets.map((m) => ({
      chainId: 1990 as const,
      address: m.address,
      name: `QIELend ${m.underlying} market (${m.symbol})`,
      about: `Supply or borrow ${m.underlying} on QIELend.`,
      calls: marketCalls,
    })),
  ],
  ai: {
    context: [
      "QIELend is QIE's lending market on QIE Mainnet (chain 1990), a Compound V2 fork. Markets are qTokens (8 decimals) with Compound's CErc20 interface; there is no native-QIE market: wrap QIE into WQIE first.",
      `Comptroller (proxy) ${QIELEND.comptroller}. Markets: ${QIELEND.markets.map((m) => `${m.symbol} ${m.address} (${m.underlying})`).join("; ")}. WQIE ${QIELEND.wqie}.`,
      "Supply: approve the qToken for the underlying, then qToken.mint(amount). Withdraw: redeemUnderlying(amount). Borrow: comptroller.enterMarkets([collateralQToken]) then qToken.borrow(amount). Repay: approve, then repayBorrow(amount); repayBorrow(type(uint256).max) repays the whole debt. These return 0 on success and do not revert when QIELend refuses: check the return value (a Compound error code; enterMarkets returns one per market).",
      "Rates are per block. For yearly rates multiply by the market's interestRateModel().blocksPerYear() (8,520,000 on QIELend), not a block-time estimate. Declare interfaces in the same file.",
    ].join("\n"),
  },
  snippets: [
    {
      name: "QIELend interfaces",
      path: "IQieLend.sol",
      about: "IQToken, IQieLendComptroller, every address, and a read-only rates helper.",
      code: LEND_SOL,
    },
  ],
  commands: [
    { name: "markets", usage: "qielend markets", about: "Every QIELend market with its rates." },
    {
      name: "account",
      usage: "qielend account [address]",
      about: "An account's QIELend positions and borrowing room.",
    },
  ],
  panel: { html: PANEL },
};
