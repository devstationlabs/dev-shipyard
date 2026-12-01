import type { PluginManifest } from "../manifest";
import { panelHtml } from "./shell";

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

const PANEL = panelHtml({
  title: "QIEDEX",
  body: String.raw`
<h1>QIEDEX swap</h1>
<p class="muted">QIE's exchange, on QIE Mainnet. Quotes are live; a swap goes through DevStation's review screen.</p>
<div class="card">
  <div class="row"><div class="grow"><label class="muted">From</label><select id="from"></select></div>
    <div class="grow"><label class="muted">To</label><select id="to"></select></div></div>
  <div id="customRow" class="row" style="margin-top:6px;display:none"><input id="custom" placeholder="Token address 0x…"></div>
  <div class="row" style="margin-top:6px"><div class="grow"><label class="muted">Amount</label><input id="amount" value="1" inputmode="decimal"></div>
    <div style="width:90px"><label class="muted">Slippage %</label><input id="slip" value="1" inputmode="decimal"></div></div>
  <p id="quote" class="muted" style="margin-top:8px">…</p>
  <p id="bal" class="muted"></p>
  <div class="row" style="margin-top:6px"><button id="swap" class="primary">Swap</button><button id="refresh">Refresh quote</button></div>
  <div id="status" class="status"></div>
</div>
<h2>In your contracts</h2>
<p class="muted">The router interface and an example contract that swaps QIE for a token.</p>
<div class="row"><button id="addIface">Add IQiedexRouter.sol</button><button id="addExample">Add swapper example</button></div>
<div id="fileStatus" class="status"></div>
<h2>Terminal</h2>
<p class="muted">qiedex price · qiedex quote 5 QIE QUSDC · qiedex pairs</p>
`,
  script: String.raw`
var MAINNET = 1990;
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
var FACTORY_ABI = [{ type: "function", name: "allPairsLength", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] }];
var KNOWN = { QIE: { symbol: "QIE", address: null, decimals: 18 }, QUSDC: { symbol: "QUSDC", address: QUSDC, decimals: 6 }, WQIE: { symbol: "WQIE", address: WQIE, decimals: 18 } };

function read(address, abi, fn, args) { return DevStation.read({ chainId: MAINNET, address: address, abi: abi, functionName: fn, args: args || [] }); }

async function token(key) {
  key = String(key || "").trim();
  var k = KNOWN[key.toUpperCase()];
  if (k) return k;
  if (!/^0x[0-9a-fA-F]{40}$/.test(key)) throw new Error("Unknown token " + key + ": use QIE, QUSDC, WQIE or a 0x address.");
  var r = await Promise.all([read(key, ERC20, "decimals"), read(key, ERC20, "symbol").catch(function () { return short(key); })]);
  return { symbol: r[1], address: key, decimals: Number(r[0]) };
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
var options = ["QIE", "QUSDC", "WQIE", "Custom…"];
options.forEach(function (o) { $("from").add(new Option(o, o)); $("to").add(new Option(o, o)); });
$("to").value = "QUSDC";
function key(sel) { return $(sel).value === "Custom…" ? $("custom").value : $(sel).value; }
function syncCustom() { $("customRow").style.display = ($("from").value === "Custom…" || $("to").value === "Custom…") ? "flex" : "none"; }

var lastQuote = null;
async function refresh() {
  syncCustom();
  lastQuote = null;
  $("quote").textContent = "Getting a quote…";
  try {
    var q = await quote($("amount").value, key("from"), key("to"));
    lastQuote = q;
    $("quote").innerHTML = "";
    $("quote").textContent = $("amount").value + " " + q.a.symbol + " ≈ " + DevStation.format(q.outWei, q.b.decimals, 6) + " " + q.b.symbol;
  } catch (e) { $("quote").textContent = errText(e); }
  showBalance();
}
async function showBalance() {
  if (!ctx.account) { $("bal").textContent = "Connect a wallet to swap."; return; }
  try {
    var a = await token(key("from"));
    var b = a.address ? await read(a.address, ERC20, "balanceOf", [ctx.account]) : await DevStation.balance({ chainId: MAINNET });
    $("bal").textContent = "You have " + DevStation.format(b, a.decimals, 4) + " " + a.symbol + " on QIE Mainnet.";
  } catch (e) { $("bal").textContent = ""; }
}
["from", "to"].forEach(function (id) { $(id).addEventListener("change", refresh); });
$("amount").addEventListener("change", refresh);
$("custom").addEventListener("change", refresh);
$("refresh").addEventListener("click", refresh);

$("swap").addEventListener("click", async function () {
  if (!ctx.account) return setStatus("status", "Connect a wallet first.", "warn");
  var btn = $("swap"); btn.disabled = true;
  try {
    var q = lastQuote || await quote($("amount").value, key("from"), key("to"));
    var slip = Math.max(0, Math.min(50, Number($("slip").value) || 1));
    var minOut = (BigInt(q.outWei) * BigInt(Math.round((100 - slip) * 100)) / 10000n).toString();
    var deadline = String(Math.floor(Date.now() / 1000) + 1200);
    var hash;
    if (!q.a.address) {
      setStatus("status", "Approve the swap on the review screen…");
      hash = await DevStation.write({ chainId: MAINNET, address: ROUTER, abi: ROUTER_ABI, functionName: "swapExactETHForTokens", args: [minOut, q.path, ctx.account, deadline], value: q.inWei });
    } else {
      var allowance = await read(q.a.address, ERC20, "allowance", [ctx.account, ROUTER]);
      if (BigInt(allowance) < BigInt(q.inWei)) {
        setStatus("status", "First, let QIEDEX move " + $("amount").value + " " + q.a.symbol + " (an approval)…");
        var ah = await DevStation.write({ chainId: MAINNET, address: q.a.address, abi: ERC20, functionName: "approve", args: [ROUTER, q.inWei] });
        setStatus("status", "Waiting for the approval…");
        var ar = await DevStation.wait({ chainId: MAINNET, hash: ah });
        if (ar.status !== "success") throw new Error("The approval failed.");
      }
      setStatus("status", "Approve the swap on the review screen…");
      hash = await DevStation.write({ chainId: MAINNET, address: ROUTER, abi: ROUTER_ABI,
        functionName: q.b.address ? "swapExactTokensForTokens" : "swapExactTokensForETH",
        args: [q.inWei, minOut, q.path, ctx.account, deadline] });
    }
    setStatus("status", "Swapping… " + short(hash));
    var r = await DevStation.wait({ chainId: MAINNET, hash: hash });
    setStatus("status", r.status === "success" ? "Swapped. Transaction " + short(hash) : "The swap reverted (price moved past your slippage?).", r.status === "success" ? "ok" : "bad");
    refresh();
  } catch (e) { setStatus("status", errText(e), "bad"); }
  btn.disabled = false;
});

$("addIface").addEventListener("click", function () {
  DevStation.writeFile("IQiedexRouter.sol", ${JSON.stringify(ROUTER_SOL)})
    .then(function (p) { setStatus("fileStatus", "Added " + p, "ok"); }, function (e) { setStatus("fileStatus", errText(e), "bad"); });
});
$("addExample").addEventListener("click", function () {
  DevStation.writeFile("IQiedexRouter.sol", ${JSON.stringify(ROUTER_SOL)})
    .then(function () { return DevStation.writeFile("QieToTokenSwapper.sol", ${JSON.stringify(SWAPPER_SOL)}); })
    .then(function (p) { setStatus("fileStatus", "Added " + p + " and its interface", "ok"); }, function (e) { setStatus("fileStatus", errText(e), "bad"); });
});

function onContext() { showBalance(); }
refresh();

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
