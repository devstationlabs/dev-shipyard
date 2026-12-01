import type { PluginManifest } from "../manifest";
import { panelHtml } from "./shell";

// QIELend, QIE's lending market: a Compound V2 fork on QIE Mainnet.
// Addresses from QIELend's own app (qielend.qie.digital), checked on chain:
// the comptroller proxy (unitroller) lists exactly these four markets, its
// implementation is the comptroller below, and each market's underlying()
// is the token named.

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
    },
    { symbol: "qWQIE", underlying: "WQIE", address: "0x25A9bD97C90161A622a75A4Fd87ea0e7507324CA" },
    { symbol: "qWBNB", underlying: "WBNB", address: "0xD072cDDc4e8A15EE532F7fB7AC583a3715b5261f" },
    { symbol: "qWETH", underlying: "WETH", address: "0x0b8F865dd5E822323F3B45554bdbC8De3715dA60" },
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
/// @dev QIE Mainnet makes a block about every 3.6 s; rates are per block.
contract QieLendRates {
    uint256 public constant BLOCKS_PER_YEAR = 8_760_000;

    /// Yearly rates, 1e18 = 100%.
    function ratesPerYear(IQToken market) external view returns (uint256 supply, uint256 borrow) {
        supply = market.supplyRatePerBlock() * BLOCKS_PER_YEAR;
        borrow = market.borrowRatePerBlock() * BLOCKS_PER_YEAR;
    }

    /// Underlying an account has supplied (at the last accrued rate).
    function supplied(IQToken market, address account) external view returns (uint256) {
        return (market.balanceOf(account) * market.exchangeRateStored()) / 1e18;
    }
}
`;

const PANEL = panelHtml({
  title: "QIELend",
  body: String.raw`
<h1>QIELend</h1>
<p class="muted">QIE's lending market, on QIE Mainnet. Supply to earn, borrow against what you supply. Every action goes through DevStation's review screen.</p>
<div class="scroll"><table id="markets"><thead><tr><th>Market</th><th class="num">Supply</th><th class="num">Borrow</th><th class="num">Total</th><th class="num">Yours</th><th class="num">Owed</th></tr></thead><tbody><tr><td colspan="6" class="muted">Loading…</td></tr></tbody></table></div>
<p class="muted">Yearly rates (APR). Total is what everyone has supplied.</p>
<p id="account" class="muted" style="margin-top:6px"></p>
<div class="card">
  <div class="row"><div class="grow"><label class="muted">Market</label><select id="market"></select></div>
    <div class="grow"><label class="muted">Amount</label><input id="amount" value="1" inputmode="decimal"></div></div>
  <div class="row" style="margin-top:8px">
    <button id="supply" class="primary">Supply</button><button id="withdraw">Withdraw</button>
    <button id="borrow">Borrow</button><button id="repay">Repay</button><button id="collateral">Use as collateral</button>
    <button id="wrap" style="display:none">Wrap QIE → WQIE</button>
  </div>
  <div id="status" class="status"></div>
</div>
<p class="muted">Borrowing needs collateral: supply to a market and turn on "Use as collateral" for it first. If what you borrow grows past what your collateral allows, it can be liquidated.</p>
<h2>In your contracts</h2>
<div class="row"><button id="addIface">Add IQieLend.sol</button></div>
<div id="fileStatus" class="status"></div>
<h2>Terminal</h2>
<p class="muted">qielend markets · qielend account [address]</p>
`,
  script: String.raw`
var MAINNET = 1990, BLOCKS_PER_YEAR = 8760000n;
var COMPTROLLER = "${QIELEND.comptroller}", WQIE = "${QIELEND.wqie}";
var MARKETS = ${JSON.stringify(QIELEND.markets)};
var Q = [
  { type: "function", name: "underlying", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "supplyRatePerBlock", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "borrowRatePerBlock", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "exchangeRateStored", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "totalSupply", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "borrowBalanceStored", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "mint", stateMutability: "nonpayable", inputs: [{ name: "mintAmount", type: "uint256" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "redeemUnderlying", stateMutability: "nonpayable", inputs: [{ name: "redeemAmount", type: "uint256" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "borrow", stateMutability: "nonpayable", inputs: [{ name: "borrowAmount", type: "uint256" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "repayBorrow", stateMutability: "nonpayable", inputs: [{ name: "repayAmount", type: "uint256" }], outputs: [{ type: "uint256" }] }
];
var ERC20 = [
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  { type: "function", name: "allowance", stateMutability: "view", inputs: [{ type: "address" }, { type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "spender", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "deposit", stateMutability: "payable", inputs: [], outputs: [] }
];
var COMP = [
  { type: "function", name: "getAccountLiquidity", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }] },
  { type: "function", name: "checkMembership", stateMutability: "view", inputs: [{ type: "address" }, { type: "address" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "enterMarkets", stateMutability: "nonpayable", inputs: [{ name: "qTokens", type: "address[]" }], outputs: [{ type: "uint256[]" }] }
];
function read(address, abi, fn, args) { return DevStation.read({ chainId: MAINNET, address: address, abi: abi, functionName: fn, args: args || [] }); }
function apr(perBlock) { var bps = BigInt(perBlock) * BLOCKS_PER_YEAR / 10n ** 14n; return (Number(bps) / 100).toFixed(2) + "%"; }

var meta = {};
async function info(m) {
  if (!meta[m.address]) {
    var u = await read(m.address, Q, "underlying");
    meta[m.address] = { underlying: u, decimals: Number(await read(u, ERC20, "decimals")) };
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
  return { m: m, decimals: i.decimals, underlying: i.underlying, supplyApr: apr(r[0]), borrowApr: apr(r[1]),
    total: (BigInt(r[3]) * rate / 10n ** 18n).toString(), mine: (BigInt(r[4]) * rate / 10n ** 18n).toString(),
    owed: String(r[5]), collateral: r[6] };
}

async function account(who) {
  var l = await read(COMPTROLLER, COMP, "getAccountLiquidity", [who]);
  if (BigInt(l[2]) > 0n) return "Short by $" + DevStation.format(l[2], 18, 2) + ": what you borrowed exceeds your collateral's limit.";
  return "You can borrow up to $" + DevStation.format(l[1], 18, 2) + " more.";
}

// ── panel ──
MARKETS.forEach(function (m) { $("market").add(new Option(m.underlying + " (" + m.symbol + ")", m.address)); });
function selected() { var a = $("market").value; return MARKETS.filter(function (m) { return m.address === a; })[0]; }
function syncWrap() { $("wrap").style.display = selected().underlying === "WQIE" ? "" : "none"; }
$("market").addEventListener("change", syncWrap); syncWrap();

async function refresh() {
  try {
    var rows = await Promise.all(MARKETS.map(function (m) { return loadMarket(m, ctx.account); }));
    var body = $("markets").tBodies[0]; body.innerHTML = "";
    rows.forEach(function (r) {
      var tr = body.insertRow();
      [r.m.underlying + (r.collateral ? " ●" : ""), r.supplyApr, r.borrowApr, DevStation.format(r.total, r.decimals, 2),
        ctx.account ? DevStation.format(r.mine, r.decimals, 4) : "–", ctx.account ? DevStation.format(r.owed, r.decimals, 4) : "–"]
        .forEach(function (t, i) { var td = tr.insertCell(); td.textContent = t; if (i) td.className = "num"; });
    });
    $("account").textContent = ctx.account ? (await account(ctx.account)) + " ● = used as collateral." : "Connect a wallet to see your positions.";
  } catch (e) { $("account").textContent = "Could not read QIELend: " + errText(e); }
}

async function send(label, address, abi, fn, args, value) {
  setStatus("status", label + ": approve it on the review screen…");
  var hash = await DevStation.write({ chainId: MAINNET, address: address, abi: abi, functionName: fn, args: args, value: value });
  setStatus("status", label + "… " + short(hash));
  var r = await DevStation.wait({ chainId: MAINNET, hash: hash });
  if (r.status !== "success") throw new Error(label + " reverted.");
  return hash;
}
async function ensureAllowance(token, spender, amount, symbol) {
  var a = await read(token, ERC20, "allowance", [ctx.account, spender]);
  if (BigInt(a) < BigInt(amount)) await send("Let QIELend move your " + symbol, token, ERC20, "approve", [spender, amount]);
}
function action(id, run) {
  $(id).addEventListener("click", async function () {
    if (!ctx.account) return setStatus("status", "Connect a wallet first.", "warn");
    var m = selected(), btn = $(id); btn.disabled = true;
    try {
      var i = await info(m);
      var amount = DevStation.parse($("amount").value, i.decimals);
      var hash = await run(m, i, amount);
      setStatus("status", "Done. Transaction " + short(hash), "ok");
      refresh();
    } catch (e) { setStatus("status", errText(e), "bad"); }
    btn.disabled = false;
  });
}
action("supply", async function (m, i, amount) { await ensureAllowance(i.underlying, m.address, amount, m.underlying); return send("Supply", m.address, Q, "mint", [amount]); });
action("withdraw", function (m, i, amount) { return send("Withdraw", m.address, Q, "redeemUnderlying", [amount]); });
action("borrow", function (m, i, amount) { return send("Borrow", m.address, Q, "borrow", [amount]); });
action("repay", async function (m, i, amount) { await ensureAllowance(i.underlying, m.address, amount, m.underlying); return send("Repay", m.address, Q, "repayBorrow", [amount]); });
action("collateral", function (m) { return send("Use " + m.underlying + " as collateral", COMPTROLLER, COMP, "enterMarkets", [[m.address]]); });
action("wrap", function (m, i, amount) { return send("Wrap QIE", WQIE, ERC20, "deposit", [], amount); });

$("addIface").addEventListener("click", function () {
  DevStation.writeFile("IQieLend.sol", ${JSON.stringify(LEND_SOL)})
    .then(function (p) { setStatus("fileStatus", "Added " + p, "ok"); }, function (e) { setStatus("fileStatus", errText(e), "bad"); });
});

function onContext() { refresh(); }
refresh();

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
  repayBorrow: "Repays the amount shown of what you borrowed from QIELend.",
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
      "Supply: approve the qToken for the underlying, then qToken.mint(amount). Withdraw: redeemUnderlying(amount). Borrow: comptroller.enterMarkets([collateralQToken]) then qToken.borrow(amount). Repay: approve, then repayBorrow(amount). These return 0 on success (Compound error codes): check it.",
      "Rates are per block; QIE Mainnet makes a block about every 3.6 s (≈ 8,760,000 a year). Declare interfaces in the same file.",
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
