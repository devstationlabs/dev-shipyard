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

const CSS = String.raw`
.hero { position:relative; overflow:hidden; padding:22px 18px 18px; }
.hero::before { content:""; position:absolute; right:-80px; top:-120px; width:320px; height:320px; border-radius:50%; pointer-events:none;
  background:radial-gradient(closest-side, color-mix(in srgb, var(--accent-2) 22%, transparent), transparent); }
.hero h1 { position:relative; font-size:22px; font-weight:750; letter-spacing:-.025em; }
.hero h1 .grad { background:linear-gradient(90deg, var(--accent), var(--accent-2)); -webkit-background-clip:text; background-clip:text; color:transparent; }
.hero p { position:relative; margin-top:4px; }
.search { position:relative; display:flex; gap:8px; margin-top:16px; }
.sfield { position:relative; flex:1; min-width:0; height:56px; display:flex; align-items:center; gap:10px; padding:0 14px; border-radius:16px;
  background:var(--surface-2); border:1px solid var(--border); transition:border-color .15s var(--ease), box-shadow .15s var(--ease); }
.sfield:focus-within { border-color:var(--accent-line); box-shadow:0 0 0 4px var(--accent-soft); }
.sfield svg.i { color:var(--faint); width:20px; height:20px; }
.sinner { position:relative; flex:1; min-width:0; height:100%; display:flex; align-items:center; overflow:hidden; }
.sinner input { width:100%; height:100%; border:0; outline:none; background:transparent; font-size:18px; font-weight:600; letter-spacing:-.01em; padding:0; }
.sinner input.addr { font-family:var(--mono); font-size:14px; font-weight:500; letter-spacing:0; }
.mirror { position:absolute; visibility:hidden; white-space:pre; font-size:18px; font-weight:600; letter-spacing:-.01em; }
.suffix { position:absolute; top:50%; transform:translateY(-50%); font-size:18px; font-weight:600; pointer-events:none;
  background:linear-gradient(90deg, var(--accent), var(--accent-2)); -webkit-background-clip:text; background-clip:text; color:transparent; transition:left .08s; }
.search .btn { height:56px; border-radius:16px; padding:0 22px; }
@media (max-width:440px) { .search { flex-direction:column; } .search .btn { width:100%; height:48px; } }
.chips { position:relative; display:flex; gap:6px; flex-wrap:wrap; margin-top:12px; align-items:center; }
.chips button { height:28px; padding:0 10px; border-radius:999px; border:1px solid var(--border); background:var(--surface); font-size:12px; font-weight:600; cursor:pointer; color:var(--fg); }
.chips button:hover { border-color:var(--accent-line); }
.result { margin-top:14px; }
.profile { padding:0; overflow:hidden; animation:rise .3s var(--ease); }
.banner { height:76px; }
.pbody { padding:0 16px 16px; }
.pav { margin-top:-32px; border:4px solid var(--surface); border-radius:50%; display:inline-block; line-height:0; }
.pname { font-size:22px; font-weight:750; letter-spacing:-.02em; word-break:break-all; }
.paddr { display:flex; align-items:center; gap:8px; margin-top:12px; padding:10px 12px; border-radius:var(--r); background:var(--surface-2); border:1px solid var(--border); }
.paddr .mono { flex:1; min-width:0; word-break:break-all; font-size:12.5px; }
.pacts { display:flex; gap:8px; flex-wrap:wrap; margin-top:12px; }
.avail { display:flex; gap:14px; align-items:flex-start; animation:rise .3s var(--ease); }
.avail .big { width:46px; height:46px; border-radius:14px; display:grid; place-items:center; flex-shrink:0; }
.avail .big svg { width:24px; height:24px; }
.avail.is-ok .big { background:var(--ok-soft); color:var(--ok); }
.avail.is-bad .big { background:var(--bad-soft); color:var(--bad); }
.avail.muted-card .big { background:var(--surface-2); color:var(--muted); }
.avail h3 { font-size:16px; font-weight:700; word-break:break-all; }
.mine { display:flex; align-items:center; gap:12px; }
`;

const PANEL = panelHtml({
  title: "QIE ID",
  plugin: "qieid",
  network: 1990,
  css: CSS,
  body: String.raw`
<main class="wrap">
  <section class="card hero">
    <h1>Find a <span class="grad">.qie</span> name</h1>
    <p class="muted small">See where a name points, or paste a wallet address to find its name.</p>
    <div id="mode" class="seg sm" role="tablist" style="margin-top:14px;position:relative">
      <button data-mode="name" aria-selected="true">Name → address</button><button data-mode="address">Address → name</button>
    </div>
    <form id="form" class="search" autocomplete="off">
      <div class="sfield"><i data-icon="search"></i><div class="sinner"><span id="mirror" class="mirror"></span><input id="q" placeholder="alice" spellcheck="false" aria-label="A .qie name or a 0x address"><span id="suffix" class="suffix">.qie</span></div></div>
      <button id="go" type="submit" class="btn btn-primary">Search</button>
    </form>
    <div id="chips" class="chips"></div>
  </section>
  <div id="out" class="status" role="status"></div>
  <section id="result" class="result" aria-live="polite"></section>

  <h2 class="section">Your wallet</h2>
  <section class="card tight mine" id="mineCard"><span id="mineAv"></span><div class="grow"><div id="mine" style="font-weight:650">Connect a wallet to see its name.</div><div id="mineSub" class="xs muted"></div></div><span id="mineAct"></span></section>

  <h2 class="section">Build with QIE ID</h2>
  <div class="files">
    <button id="addLib" class="file" title="QieId.resolve(&quot;alice.qie&quot;) in Solidity"><span class="ficon"><i data-icon="file"></i></span><span class="grow"><span class="fname">QieId.sol</span><br><span class="fabout">Resolve a .qie name from your contract</span></span></button>
  </div>
  <div id="fileStatus" class="status"></div>
</main>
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
var QIE_ID_SITE = "https://id.qie.digital";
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

// ── panel ──
// What the search box holds: a name, an address, or neither (and why).
function classify(q) {
  q = String(q || "").trim();
  if (!q) return { kind: "empty" };
  if (/^0x/i.test(q)) return /^0x[0-9a-fA-F]{40}$/.test(q) ? { kind: "address", address: q } : { kind: "invalid", label: q, reason: "An address is 0x followed by 40 hexadecimal characters." };
  var n = q.toLowerCase(); if (!/\.qie$/.test(n)) n += ".qie";
  if (!/^[^.\s]+\.qie$/.test(n)) return { kind: "invalid", label: n, reason: "A .qie name is a single word: no spaces, and no dots before .qie." };
  return { kind: "name", name: n };
}

var mode = "name";
function setMode(m) {
  mode = m;
  Array.prototype.forEach.call($("mode").children, function (b) { b.setAttribute("aria-selected", String(b.getAttribute("data-mode") === m)); });
  $("q").placeholder = m === "name" ? "alice" : "0x… wallet address";
  $("q").classList.toggle("addr", m === "address");
  syncSuffix();
}
function syncSuffix() {
  var v = $("q").value, s = $("suffix");
  var show = mode === "name" && !/^0x/i.test(v.trim()) && !/\.qie$/i.test(v.trim());
  s.classList.toggle("hidden", !show);
  $("mirror").textContent = v || $("q").placeholder;
  s.style.left = Math.min($("mirror").offsetWidth + 1, $("q").offsetWidth - 40) + "px";
}
Array.prototype.forEach.call($("mode").children, function (b) { b.addEventListener("click", function () { setMode(b.getAttribute("data-mode")); $("q").focus(); }); });
$("q").addEventListener("input", function () {
  var v = $("q").value.trim();
  if (/^0x/i.test(v) && mode !== "address") setMode("address");
  else if (v && !/^0x/i.test(v) && mode !== "name") setMode("name");
  syncSuffix();
});

var recent = [];
function remember(label) {
  recent = [label].concat(recent.filter(function (x) { return x !== label; })).slice(0, 5);
  renderChips();
}
function renderChips() {
  var box = clear($("chips"));
  if (ctx.account) box.appendChild(h("button", { type: "button", onclick: function () { $("q").value = ctx.account; setMode("address"); go(); } }, ["My wallet"]));
  if (recent.length) box.appendChild(h("span", { className: "xs faint", text: "Recent" }));
  recent.forEach(function (r) { box.appendChild(h("button", { type: "button", title: r, onclick: function () { $("q").value = r; setMode(/^0x/i.test(r) ? "address" : "name"); go(); } }, [/^0x/i.test(r) ? short(r) : r])); });
}

function banner(address) {
  var x = hashOf(String(address).toLowerCase()), a = x % 360, b = (a + 70) % 360;
  return h("div", { className: "banner", style: "background:radial-gradient(120% 140% at 0% 0%, hsl(" + a + " 80% 60% / .85), transparent 60%), linear-gradient(120deg, hsl(" + b + " 70% 45%), hsl(" + a + " 75% 35%))" });
}
function explorerButton(address) {
  var u = explorerUrl(MAINNET, "address", address);
  return u ? h("button", { className: "btn btn-sm", type: "button", onclick: function () { DevStation.open(u); } }, [icon("ext", 14), "Explorer"]) : null;
}
function profileCard(name, address, pills) {
  var pillBox = h("div", { className: "row", style: "gap:6px;margin-top:6px" }, pills);
  var card = h("div", { className: "card profile" }, [
    banner(address),
    h("div", { className: "pbody" }, [
      h("span", { className: "pav" }, [avatar(address, 64)]),
      h("div", { className: "pname", text: name || short(address) }),
      pillBox,
      h("div", { className: "paddr" }, [h("span", { className: "xs muted", text: name ? "Points to" : "Address" }), h("span", { className: "mono", text: address }), copyButton(address, "")]),
      h("div", { className: "pacts" }, [name ? copyButton(name, "Copy name") : null, copyButton(address, "Copy address"), explorerButton(address)])
    ])
  ]);
  card.pills = pillBox;
  return card;
}
function noticeCard(kind, iconName, title, text, action) {
  return h("div", { className: "card avail " + kind }, [
    h("span", { className: "big" }, [icon(iconName, 24)]),
    h("div", { className: "grow" }, [h("h3", { text: title }), h("p", { className: "small muted", style: "margin-top:4px", text: text }),
      action ? h("div", { style: "margin-top:12px" }, [action]) : null])
  ]);
}
function skeletonCard() {
  return h("div", { className: "card profile" }, [h("div", { className: "banner sk", style: "display:block;border-radius:0;height:76px" }),
    h("div", { className: "pbody" }, [h("span", { className: "pav" }, [h("span", { className: "sk", style: "width:64px;height:64px;border-radius:50%" })]),
      h("div", {}, [h("span", { className: "sk", style: "width:160px;height:20px" })]), h("div", { style: "margin-top:12px" }, [h("span", { className: "sk", style: "width:100%;height:40px" })])])]);
}

var seq = 0;
async function go() {
  var c = classify($("q").value), box = $("result"), my = ++seq;
  setStatus("out", "");
  if (c.kind === "empty") { clear(box); setStatus("out", "Type a name, like alice.qie, or a 0x address.", "warn"); return; }
  if (c.kind === "invalid") { clear(box).appendChild(noticeCard("is-bad", "x", c.label + " is not valid", c.reason)); return; }
  busy($("go"), true, "Searching");
  clear(box).appendChild(skeletonCard());
  try {
    if (c.kind === "address") {
      var n = await nameOf(c.address);
      if (my !== seq) return;
      remember(c.address);
      clear(box).appendChild(n ? profileCard(n, c.address, [h("span", { className: "pill ok sm", text: "Primary name" })])
        : noticeCard("muted-card", "user", "No .qie name for " + short(c.address), "No .qie name points back to this address. Its owner can pick one on QIE ID.", h("button", { className: "btn btn-sm", type: "button", onclick: function () { DevStation.open(QIE_ID_SITE); } }, ["Open QIE ID", icon("ext", 14)])));
    } else {
      var r = await resolveName(c.name);
      if (my !== seq) return;
      remember(r.name);
      if (r.address) {
        var card = profileCard(r.name, r.address, [h("span", { className: "pill accent sm", text: r.paid ? "Paid ID" : "Free ID" }), h("span", { className: "pill sm", text: "Registered" })]);
        clear(box).appendChild(card);
        // Whether the address also names itself this way.
        nameOf(r.address).then(function (back) {
          if (my !== seq) return;
          card.pills.appendChild(back === r.name ? h("span", { className: "pill ok sm", text: "Primary name" }) : h("span", { className: "pill sm", title: back ? "This wallet's own name is " + back : "This wallet has not chosen a name", text: "Not its primary name" }));
        }, function () {});
      } else {
        clear(box).appendChild(noticeCard("is-ok", "check", r.name + " looks available", "Nothing on chain resolves it: it is unregistered, or its registration expired.",
          h("button", { className: "btn btn-primary btn-sm", type: "button", onclick: function () { DevStation.open(QIE_ID_SITE); } }, ["Claim it on QIE ID", icon("ext", 14)])));
      }
    }
  } catch (e) { if (my === seq) { clear(box); setStatus("out", errText(e), "bad"); } }
  busy($("go"), false);
}
$("form").addEventListener("submit", function (e) { e.preventDefault(); go(); });
$("addLib").addEventListener("click", function () {
  DevStation.writeFile("QieId.sol", ${JSON.stringify(QIEID_SOL)})
    .then(function (p) { setStatus("fileStatus", "Added " + p, "ok"); toast("Added " + p + " to the editor", "ok"); }, function (e) { setStatus("fileStatus", errText(e), "bad"); });
});

async function onContext(c) {
  renderChips();
  var av = clear($("mineAv")), act = clear($("mineAct"));
  if (!c.account) { $("mine").textContent = "Connect a wallet to see its name."; $("mineSub").textContent = ""; av.appendChild(h("span", { className: "tok", style: "width:40px;height:40px;background:var(--surface-3);color:var(--muted)" }, [icon("wallet", 18)])); return; }
  av.appendChild(avatar(c.account, 40));
  $("mine").textContent = "…"; $("mineSub").textContent = c.account;
  $("mineSub").className = "xs muted mono truncate";
  var n = await quiet(nameOf(c.account), null);
  $("mine").textContent = n ? "Your wallet is " + n + "." : "No .qie name yet";
  if (n) act.appendChild(copyButton(n, "Copy"));
  else act.appendChild(h("button", { className: "btn btn-sm", type: "button", onclick: function () { DevStation.open(QIE_ID_SITE); } }, ["Get one", icon("ext", 14)]));
}
setMode("name");
renderChips();
setTimeout(syncSuffix, 50);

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
  // QIE ID's contracts, so the review screen names them from this official
  // allowlist (never from a label anyone can submit).
  contracts: [
    {
      chainId: 1990,
      address: "0x9aab56e7727af53A3131985BFB16d845319b7bdc",
      name: "QIE ID (.qie names)",
      about: "QIE's registry of .qie names, an ERC-721.",
    },
    {
      chainId: 1990,
      address: QIE_WALLET_REGISTRY,
      name: "QIE ID wallet registry",
      about: "Registers .qie names and records the free name each wallet holds.",
    },
    {
      chainId: 1990,
      address: QIE_DEFAULT_NAME,
      name: "QIE ID default name",
      about: "Records the .qie name an owner chose as their default.",
    },
    ...QIE_RECORD_STORES.map((s) => ({
      chainId: 1990 as const,
      address: s.address,
      name: s.paid ? "QIE ID record store (paid IDs)" : "QIE ID record store (free IDs)",
      about: "Resolves a .qie name to the address it points to.",
    })),
  ],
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
