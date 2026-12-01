import type { PluginManifest } from "../manifest";
import { QIE_DEFAULT_NAME, QIE_RECORD_STORES, QIE_WALLET_REGISTRY } from "@/lib/qie/official";
import { panelHtml } from "./shell";

// QIE ID: .qie names. Resolution exactly as QIE documents it (docs.qie.digital,
// QIE ID > Names > On-chain resolution), the same rules as lib/qie/official.ts:
// a name points where a record store says (resolveCurrency(name, "qie"), then
// resolveMetadata(name, "evm")), wallet store first; a wallet's name is its
// chosen default, else its free name, shown only if it points back to it.

const [WALLET_STORE, PAID_STORE] = QIE_RECORD_STORES.map((s) => s.address);

const QIEID_SOL = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// QIE ID on QIE Mainnet. Docs: docs.qie.digital, QIE ID, On-chain resolution.
/// Record stores (proxies), tried in this order:
///   wallet store (free IDs) ${WALLET_STORE}
///   paid store (bought on id.qie.digital) ${PAID_STORE}
interface IQieRecordStore {
    function resolveCurrency(string calldata domain_, string calldata currency_) external view returns (address);
    function resolveMetadata(string calldata domain_, string calldata key_) external view returns (string memory);
}

/// @title QieId
/// @notice Resolve a .qie name ("alice.qie") to the address it points to,
///         from your own contract. address(0) when nothing resolves it.
library QieId {
    IQieRecordStore internal constant WALLET_STORE = IQieRecordStore(${WALLET_STORE});
    IQieRecordStore internal constant PAID_STORE = IQieRecordStore(${PAID_STORE});

    function resolve(string memory name) internal view returns (address) {
        address a = _resolveIn(WALLET_STORE, name);
        return a != address(0) ? a : _resolveIn(PAID_STORE, name);
    }

    function _resolveIn(IQieRecordStore store, string memory name) private view returns (address) {
        // An expired free ID reverts: treat that as "no address".
        try store.resolveCurrency(name, "qie") returns (address a) {
            if (a != address(0)) return a;
        } catch {}
        return address(0);
    }
}
`;

const PANEL = panelHtml({
  title: "QIE ID",
  body: String.raw`
<h1>QIE ID</h1>
<p class="muted">.qie names on QIE Mainnet, resolved the way QIE documents it.</p>
<div class="card">
  <label class="muted">A .qie name or an address</label>
  <div class="row"><input id="q" class="grow" placeholder="alice.qie or 0x…"><button id="go" class="primary">Look up</button></div>
  <div id="out" class="status"></div>
  <div class="row" id="copyRow" style="display:none;margin-top:4px"><button id="copy">Copy</button></div>
</div>
<p id="mine" class="muted"></p>
<h2>In your contracts</h2>
<p class="muted">A library to pay or check a .qie name from Solidity: <code>QieId.resolve("alice.qie")</code>.</p>
<div class="row"><button id="addLib">Add QieId.sol</button></div>
<div id="fileStatus" class="status"></div>
<h2>Terminal</h2>
<p class="muted">qieid resolve alice.qie · qieid name 0x…</p>
`,
  script: String.raw`
var MAINNET = 1990;
var DEFAULT_NAME = "${QIE_DEFAULT_NAME}", WALLET_REGISTRY = "${QIE_WALLET_REGISTRY}";
var STORES = ["${WALLET_STORE}", "${PAID_STORE}"];
var STORE_ABI = [
  { type: "function", name: "resolveCurrency", stateMutability: "view", inputs: [{ type: "string" }, { type: "string" }], outputs: [{ type: "address" }] },
  { type: "function", name: "resolveMetadata", stateMutability: "view", inputs: [{ type: "string" }, { type: "string" }], outputs: [{ type: "string" }] }
];
var REVERSE_ABI = [
  { type: "function", name: "resolve", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "string" }] },
  { type: "function", name: "userDomain", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "string" }] }
];
var ZERO = "0x0000000000000000000000000000000000000000";
function read(address, abi, fn, args) { return DevStation.read({ chainId: MAINNET, address: address, abi: abi, functionName: fn, args: args }); }
function quiet(p, fallback) { return p.catch(function () { return fallback; }); }

function normalize(name) {
  name = String(name || "").trim().toLowerCase();
  if (!name) throw new Error("Type a name, like alice.qie.");
  return /\.qie$/.test(name) ? name : name + ".qie";
}

async function resolveName(name) {
  name = normalize(name);
  for (var i = 0; i < STORES.length; i++) {
    var a = await quiet(read(STORES[i], STORE_ABI, "resolveCurrency", [name, "qie"]), ZERO);
    if (a && a.toLowerCase() !== ZERO) return { name: name, address: a, paid: i === 1 };
    var evm = await quiet(read(STORES[i], STORE_ABI, "resolveMetadata", [name, "evm"]), "");
    if (/^0x[0-9a-fA-F]{40}$/.test(evm) && evm.toLowerCase() !== ZERO) return { name: name, address: evm, paid: i === 1 };
  }
  return { name: name, address: null };
}

async function nameOf(address) {
  var candidates = await Promise.all([quiet(read(DEFAULT_NAME, REVERSE_ABI, "resolve", [address]), ""), quiet(read(WALLET_REGISTRY, REVERSE_ABI, "userDomain", [address]), "")]);
  for (var i = 0; i < candidates.length; i++) {
    var c = String(candidates[i] || "").trim();
    if (!/^[^.\s]+\.qie$/.test(c)) continue;
    var r = await resolveName(c);
    if (r.address && r.address.toLowerCase() === address.toLowerCase()) return c;
  }
  return null;
}

async function lookup(q) {
  q = String(q || "").trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(q)) {
    var n = await nameOf(q);
    return n ? { text: short(q) + " is " + n, copy: n, ok: true } : { text: short(q) + " has no .qie name that points back to it.", ok: false };
  }
  var r = await resolveName(q);
  return r.address ? { text: r.name + " → " + r.address + (r.paid ? " (paid ID)" : " (free ID)"), copy: r.address, ok: true } : { text: r.name + " does not resolve (unregistered or expired).", ok: false };
}

var copyValue = null;
async function go() {
  $("copyRow").style.display = "none";
  setStatus("out", "Looking up…");
  try {
    var r = await lookup($("q").value);
    setStatus("out", r.text, r.ok ? "ok" : "warn");
    copyValue = r.copy || null;
    if (copyValue) $("copyRow").style.display = "flex";
  } catch (e) { setStatus("out", errText(e), "bad"); }
}
$("go").addEventListener("click", go);
$("q").addEventListener("keydown", function (e) { if (e.key === "Enter") go(); });
$("copy").addEventListener("click", function () {
  // The panel has no clipboard access in its sandbox: select it for the person.
  $("q").value = copyValue; $("q").select();
  try { document.execCommand("copy"); setStatus("out", "Copied " + copyValue, "ok"); } catch (e) { setStatus("out", "Selected: press Ctrl+C to copy.", "warn"); }
});
$("addLib").addEventListener("click", function () {
  DevStation.writeFile("QieId.sol", ${JSON.stringify(QIEID_SOL)})
    .then(function (p) { setStatus("fileStatus", "Added " + p, "ok"); }, function (e) { setStatus("fileStatus", errText(e), "bad"); });
});

async function onContext(c) {
  if (!c.account) { $("mine").textContent = ""; return; }
  var n = await quiet(nameOf(c.account), null);
  $("mine").textContent = n ? "Your wallet is " + n + "." : "Your wallet has no .qie name yet: id.qie.digital gives one free.";
}

// ── terminal ──
DevStation.command("resolve", async function (args, io) {
  if (!args[0]) { await io.print("usage: qieid resolve <name.qie>", "warning"); return; }
  var r = await lookup(args[0]);
  await io.print(r.text, r.ok ? "success" : "warning");
});
DevStation.command("name", async function (args, io) {
  var who = args[0] || ctx.account;
  if (!who || !/^0x[0-9a-fA-F]{40}$/.test(who)) { await io.print("usage: qieid name <address>", "warning"); return; }
  var r = await lookup(who);
  await io.print(r.text, r.ok ? "success" : "warning");
});
`,
});

export const qieidPlugin: PluginManifest = {
  manifest: 1,
  id: "qieid",
  name: "QIE ID",
  version: "1.0.0",
  publisher: "DevStation for QIE",
  description:
    "Resolve .qie names to addresses and back, the way QIE documents it, and a Solidity library to pay or check a .qie name from your contracts.",
  homepage: "https://id.qie.digital",
  badge: "ID",
  networks: [1990],
  permissions: ["editor", "terminal"],
  ai: {
    context: [
      "QIE ID gives wallets .qie names, on QIE Mainnet (chain 1990) only.",
      `Resolve a name ("alice.qie", full name with .qie) to an address with the record stores, wallet store first: ${WALLET_STORE} then ${PAID_STORE}. Call resolveCurrency(name, "qie") (returns address; an expired free ID reverts, so use try/catch), falling back to resolveMetadata(name, "evm") which returns the address as a string.`,
      "interface IQieRecordStore { function resolveCurrency(string calldata domain_, string calldata currency_) external view returns (address); function resolveMetadata(string calldata domain_, string calldata key_) external view returns (string memory); }",
      "Resolve at the moment of use (names can move); never store a resolved address as the name's permanent owner.",
    ].join("\n"),
  },
  snippets: [
    {
      name: "QieId library",
      path: "QieId.sol",
      about: "QieId.resolve(name) for your contracts, with QIE's record stores.",
      code: QIEID_SOL,
    },
  ],
  commands: [
    {
      name: "resolve",
      usage: "qieid resolve <name.qie>",
      about: "The address a .qie name points to.",
    },
    { name: "name", usage: "qieid name [address]", about: "A wallet's .qie name, if it has one." },
  ],
  panel: { html: PANEL },
};
