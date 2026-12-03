// The page around an official plugin's panel: DevStation's look, light and
// dark, a header, and a few helpers. Official panels are ordinary plugin
// pages: they run sandboxed and use only the public SDK (window.DevStation),
// exactly as a partner's would. Nothing here is privileged.
//
// Panel scripts avoid template literals so they can live in these TS strings.
// They build their DOM with h() and textContent: chain data and what the
// person types never go through innerHTML.

import { CHAIN_CONFIG } from "@/lib/chains";
import { OFFICIAL_BRANDS, type PluginBrand } from "./brand";

const CSS = String.raw`
:root {
  --bg:#191919; --surface:#202020; --surface-2:#2a2a2a; --surface-3:#303030;
  --border:#333333; --border-strong:#444444;
  --fg:#ececec; --muted:#a3a3a3; --faint:#737373;
  --primary:#e67e22; --primary-fg:#ffffff;
  --accent:#e67e22; --accent-2:#d35400; --accent-ink:#ffffff;
  --accent-soft:color-mix(in srgb, var(--accent) 14%, transparent);
  --accent-line:color-mix(in srgb, var(--accent) 40%, transparent);
  --ok:#22c55e; --warn:#f6a623; --bad:#ef4444; --info:#38bdf8; --link:#7dd3fc;
  --ok-soft:color-mix(in srgb, var(--ok) 13%, transparent);
  --warn-soft:color-mix(in srgb, var(--warn) 13%, transparent);
  --bad-soft:color-mix(in srgb, var(--bad) 13%, transparent);
  --info-soft:color-mix(in srgb, var(--info) 13%, transparent);
  --shadow-sm:0 1px 2px rgba(0,0,0,.35);
  --shadow:0 1px 2px rgba(0,0,0,.3), 0 8px 24px -8px rgba(0,0,0,.55);
  --shadow-lg:0 2px 6px rgba(0,0,0,.3), 0 24px 48px -12px rgba(0,0,0,.7);
  --glow:0 8px 24px -8px color-mix(in srgb, var(--accent) 65%, transparent);
  --r-sm:10px; --r:12px; --r-lg:14px; --r-xl:18px;
  --font:Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --mono:"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  --ease:cubic-bezier(.2,.8,.2,1);
  color-scheme:dark;
}
html.light {
  --bg:#f7f6f3; --surface:#ffffff; --surface-2:#f3f2ee; --surface-3:#ebe9e3;
  --border:#e4e2dc; --border-strong:#d3d0c8;
  --fg:#1e293b; --muted:#5b6678; --faint:#8a94a6;
  --primary:#d35400; --link:#0369a1;
  --ok:#15803d; --warn:#b45309; --bad:#c0262d; --info:#0369a1;
  --shadow-sm:0 1px 2px rgba(15,23,42,.06);
  --shadow:0 1px 2px rgba(15,23,42,.05), 0 8px 24px -10px rgba(15,23,42,.16);
  --shadow-lg:0 2px 6px rgba(15,23,42,.06), 0 24px 48px -16px rgba(15,23,42,.25);
  color-scheme:light;
}
* { box-sizing:border-box; }
html, body { margin:0; }
body { min-height:100vh; background:var(--bg); color:var(--fg); font:14px/1.5 var(--font);
  -webkit-font-smoothing:antialiased; -moz-osx-font-smoothing:grayscale; letter-spacing:-.005em;
  background-image:radial-gradient(900px 340px at 100% -120px, color-mix(in srgb, var(--accent) 10%, transparent), transparent 70%),
    radial-gradient(700px 300px at -10% -160px, color-mix(in srgb, var(--accent-2) 8%, transparent), transparent 70%);
  background-repeat:no-repeat; }
.wrap { max-width:640px; margin:0 auto; padding:16px 16px 40px; }
.wrap.wide { max-width:980px; }
h1, h2, h3, p { margin:0; }
h2.section { display:flex; align-items:center; justify-content:space-between; gap:8px;
  font-size:13px; font-weight:600; color:var(--fg); margin:24px 2px 10px; }
h2.section .sub { font-weight:500; color:var(--muted); font-size:12px; }
a, .link { color:var(--link); cursor:pointer; text-decoration:none; background:none; border:0; padding:0; font:inherit; }
a:hover, .link:hover { text-decoration:underline; }
.muted { color:var(--muted); } .faint { color:var(--faint); }
.ok { color:var(--ok); } .warn { color:var(--warn); } .bad { color:var(--bad); }
.mono { font-family:var(--mono); font-size:.92em; letter-spacing:0; }
.num { font-variant-numeric:tabular-nums; font-feature-settings:"tnum" 1; }
.row { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
.between { display:flex; align-items:center; justify-content:space-between; gap:8px; }
.grow { flex:1; min-width:0; }
.stack > * + * { margin-top:12px; }
.hidden { display:none !important; }
.truncate { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.small { font-size:12px; } .xs { font-size:11px; }
.center { text-align:center; }
.sr { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); }
svg.i { width:16px; height:16px; flex-shrink:0; fill:none; stroke:currentColor; stroke-width:2; stroke-linecap:round; stroke-linejoin:round; }

/* header */
.ds-head { position:sticky; top:0; z-index:20; display:flex; align-items:center; gap:12px; padding:12px 16px;
  background:color-mix(in srgb, var(--bg) 82%, transparent); backdrop-filter:blur(12px); -webkit-backdrop-filter:blur(12px);
  border-bottom:1px solid var(--border); }
.ds-mono { width:36px; height:36px; border-radius:11px; display:grid; place-items:center; flex-shrink:0;
  background:linear-gradient(135deg, var(--accent), var(--accent-2)); color:var(--accent-ink);
  font-weight:700; font-size:13px; letter-spacing:.02em; box-shadow:var(--glow), inset 0 1px 0 rgba(255,255,255,.25); }
.ds-logo { background:#0d0b1a; box-shadow:inset 0 0 0 1px rgba(255,255,255,.1); }
.ds-logo img { width:30px; height:30px; object-fit:contain; display:block; }
.ds-name { font-weight:650; font-size:15px; line-height:1.2; }
.ds-tag { color:var(--muted); font-size:12px; line-height:1.3; }
.ds-right { margin-left:auto; display:flex; align-items:center; gap:6px; flex-wrap:wrap; justify-content:flex-end; }
@media (max-width:420px) { .ds-tag { display:none; } .ds-head { gap:10px; padding:10px 12px; } }
@media (max-width:360px) { .ds-net-label { display:none; } }

/* pills, chips, badges */
.pill { display:inline-flex; align-items:center; gap:6px; height:24px; padding:0 10px; border-radius:999px;
  font-size:12px; font-weight:550; white-space:nowrap; border:1px solid var(--border); background:var(--surface-2); color:var(--muted); }
.pill .dot { width:7px; height:7px; border-radius:50%; background:currentColor; }
.pill.ok { color:var(--ok); background:var(--ok-soft); border-color:transparent; }
.pill.warn { color:var(--warn); background:var(--warn-soft); border-color:transparent; }
.pill.bad { color:var(--bad); background:var(--bad-soft); border-color:transparent; }
.pill.info { color:var(--info); background:var(--info-soft); border-color:transparent; }
.pill.accent { color:var(--accent); background:var(--accent-soft); border-color:transparent; }
html.light .pill.accent { color:var(--accent-2); }
.pill.sm { height:20px; padding:0 8px; font-size:11px; }
.chip { display:inline-flex; align-items:center; gap:7px; height:30px; padding:0 10px 0 4px; border-radius:999px;
  background:var(--surface-2); border:1px solid var(--border); font-size:12px; font-weight:550; color:var(--fg); white-space:nowrap; }
.chip.off { padding:0 10px; color:var(--muted); }
.avatar { border-radius:50%; flex-shrink:0; box-shadow:inset 0 0 0 1px rgba(255,255,255,.18); }
.tok { display:inline-grid; place-items:center; border-radius:50%; flex-shrink:0; color:#fff; font-weight:700;
  letter-spacing:-.02em; box-shadow:inset 0 0 0 1px rgba(255,255,255,.2), 0 1px 2px rgba(0,0,0,.25); text-transform:uppercase; }
.tok-img { display:inline-block; object-fit:contain; background:#0d0b1a; padding:1px; box-shadow:0 0 0 1px rgba(255,255,255,.12), 0 1px 2px rgba(0,0,0,.25); }
.tok-pair { display:inline-flex; }
.tok-pair .tok + .tok { margin-left:-8px; box-shadow:0 0 0 2px var(--surface), inset 0 0 0 1px rgba(255,255,255,.2); }

/* cards */
.card { background:var(--surface); border:1px solid var(--border); border-radius:var(--r-xl); padding:16px; box-shadow:var(--shadow); }
.card.flat { box-shadow:none; }
.card.tight { padding:12px; }
.card-title { font-size:13px; font-weight:600; }
.inset { background:var(--surface-2); border:1px solid var(--border); border-radius:var(--r-lg); padding:14px; }
.divider { height:1px; background:var(--border); margin:12px 0; border:0; }

/* buttons */
button { font:inherit; color:inherit; }
.btn { display:inline-flex; align-items:center; justify-content:center; gap:8px; height:36px; padding:0 14px;
  border-radius:var(--r); border:1px solid var(--border); background:var(--surface-2); color:var(--fg);
  font-size:13px; font-weight:600; cursor:pointer; white-space:nowrap; user-select:none;
  transition:background .15s var(--ease), border-color .15s var(--ease), transform .12s var(--ease), box-shadow .15s var(--ease), opacity .15s; }
.btn:hover { border-color:var(--border-strong); background:var(--surface-3); }
.btn:active { transform:translateY(1px) scale(.99); }
.btn:focus-visible, .seg button:focus-visible, .input-group:focus-within, .tok-select:focus-visible { outline:2px solid var(--accent-line); outline-offset:2px; }
.btn:disabled, .btn[aria-disabled="true"] { opacity:.5; cursor:not-allowed; transform:none; }
.btn-primary { border:0; color:var(--accent-ink); background:linear-gradient(135deg, var(--accent), var(--accent-2));
  box-shadow:var(--glow), inset 0 1px 0 rgba(255,255,255,.22); }
.btn-primary:hover { background:linear-gradient(135deg, var(--accent), var(--accent-2)); filter:brightness(1.08) saturate(1.05); }
.btn-primary:disabled { box-shadow:none; filter:saturate(.4); }
.btn-primary.muted-state { background:var(--surface-3); color:var(--muted); box-shadow:none; }
.btn-ghost { background:transparent; border-color:transparent; color:var(--muted); }
.btn-ghost:hover { background:var(--surface-2); border-color:transparent; color:var(--fg); }
.btn-sm { height:30px; padding:0 10px; font-size:12px; border-radius:var(--r-sm); }
.btn-lg { height:52px; padding:0 20px; font-size:16px; border-radius:var(--r-lg); }
.btn-block { width:100%; }
.btn-icon { width:36px; padding:0; }
.btn-icon.btn-sm { width:30px; }
.spin { width:16px; height:16px; border-radius:50%; border:2px solid currentColor; border-right-color:transparent;
  animation:spin .7s linear infinite; flex-shrink:0; opacity:.9; }

/* inputs */
input, select, textarea { font:inherit; color:var(--fg); }
.input, .input-group { width:100%; height:42px; border-radius:var(--r); border:1px solid var(--border); background:var(--surface-2);
  transition:border-color .15s var(--ease), box-shadow .15s var(--ease), background .15s; }
.input { padding:0 12px; outline:none; }
.input:focus, .input-group:focus-within { border-color:var(--accent-line); box-shadow:0 0 0 4px var(--accent-soft); outline:none; }
.input-group { display:flex; align-items:center; gap:8px; padding:0 6px 0 12px; }
.input-group input { flex:1; min-width:0; height:100%; border:0; outline:none; background:transparent; padding:0; }
.input-group .affix { color:var(--muted); font-size:13px; white-space:nowrap; }
.input-group svg.i { color:var(--faint); }
::placeholder { color:var(--faint); opacity:1; }
label.field { display:block; font-size:12px; font-weight:550; color:var(--muted); margin:0 0 6px 2px; }

/* segmented control and tabs */
.seg { display:inline-flex; padding:3px; gap:2px; border-radius:var(--r); background:var(--surface-2); border:1px solid var(--border); }
.seg button { border:0; background:transparent; color:var(--muted); height:30px; padding:0 12px; border-radius:9px;
  font-size:13px; font-weight:600; cursor:pointer; transition:background .15s var(--ease), color .15s var(--ease), box-shadow .15s; }
.seg button:hover { color:var(--fg); }
.seg button[aria-selected="true"] { background:var(--surface); color:var(--fg); box-shadow:var(--shadow-sm), inset 0 0 0 1px var(--border); }
html.light .seg button[aria-selected="true"] { background:#fff; }
.seg.full { display:flex; width:100%; } .seg.full button { flex:1; }
.seg.sm button { height:26px; padding:0 10px; font-size:12px; }

/* status pill (setStatus) and toasts */
.status { display:none; }
.status.show { display:flex; align-items:flex-start; gap:8px; margin-top:12px; padding:10px 12px; border-radius:var(--r);
  font-size:13px; line-height:1.45; background:var(--surface-2); border:1px solid var(--border); color:var(--fg);
  word-break:break-word; animation:rise .2s var(--ease); }
.status .sicon { margin-top:1px; flex-shrink:0; }
.status.ok { background:var(--ok-soft); border-color:color-mix(in srgb, var(--ok) 30%, transparent); }
.status.ok .sicon { color:var(--ok); }
.status.warn { background:var(--warn-soft); border-color:color-mix(in srgb, var(--warn) 30%, transparent); }
.status.warn .sicon { color:var(--warn); }
.status.bad { background:var(--bad-soft); border-color:color-mix(in srgb, var(--bad) 30%, transparent); }
.status.bad .sicon { color:var(--bad); }
.status.busy .sicon { color:var(--accent); }
.toasts { position:fixed; left:50%; bottom:16px; transform:translateX(-50%); z-index:100; display:flex; flex-direction:column;
  gap:8px; width:min(420px, calc(100vw - 24px)); pointer-events:none; }
.toast { pointer-events:auto; display:flex; align-items:center; gap:10px; padding:11px 12px 11px 14px; border-radius:var(--r-lg);
  background:var(--surface); border:1px solid var(--border-strong); box-shadow:var(--shadow-lg); font-size:13px;
  animation:toastIn .28s var(--ease); }
.toast.out { animation:toastOut .2s var(--ease) forwards; }
.toast .ticon { width:22px; height:22px; border-radius:50%; display:grid; place-items:center; flex-shrink:0; }
.toast.ok .ticon { background:var(--ok-soft); color:var(--ok); }
.toast.warn .ticon { background:var(--warn-soft); color:var(--warn); }
.toast.bad .ticon { background:var(--bad-soft); color:var(--bad); }
.toast.info .ticon { background:var(--accent-soft); color:var(--accent); }
.toast .tmsg { flex:1; min-width:0; word-break:break-word; }

/* skeletons */
.sk { display:inline-block; border-radius:7px; min-height:12px; vertical-align:middle;
  background:linear-gradient(90deg, var(--surface-2) 0%, var(--surface-3) 40%, var(--surface-2) 80%); background-size:300% 100%;
  animation:shimmer 1.4s ease-in-out infinite; }

/* lists */
.list { display:flex; flex-direction:column; }
.list-row { display:flex; align-items:center; gap:12px; padding:12px 14px; border-top:1px solid var(--border);
  transition:background .15s var(--ease); }
.list-row:first-child { border-top:0; }
.list-row.click { cursor:pointer; } .list-row.click:hover { background:var(--surface-2); }
.list.card { padding:0; overflow:hidden; }
.kv { display:flex; justify-content:space-between; align-items:center; gap:12px; font-size:13px; padding:4px 0; }
.kv > :first-child { color:var(--muted); }
.kv > :last-child { text-align:right; font-variant-numeric:tabular-nums; }
.callout { display:flex; gap:10px; align-items:flex-start; padding:10px 12px; border-radius:var(--r); font-size:12.5px; line-height:1.45; }
.callout.warn { background:var(--warn-soft); color:var(--fg); } .callout.warn svg.i { color:var(--warn); margin-top:1px; }
.callout.info { background:var(--info-soft); color:var(--fg); } .callout.info svg.i { color:var(--info); margin-top:1px; }

/* bars */
.bar { height:6px; border-radius:999px; background:var(--surface-3); overflow:hidden; }
.bar > i { display:block; height:100%; border-radius:inherit; background:linear-gradient(90deg, var(--accent), var(--accent-2));
  transition:width .6s var(--ease); }

/* sheet (modal inside a panel) */
.sheet-bg { position:fixed; inset:0; z-index:60; background:rgba(2,6,12,.55); backdrop-filter:blur(3px); -webkit-backdrop-filter:blur(3px);
  display:flex; align-items:flex-end; justify-content:center; animation:fade .18s var(--ease); }
html.light .sheet-bg { background:rgba(15,23,42,.28); }
.sheet { width:100%; max-width:460px; max-height:92vh; overflow:auto; background:var(--surface); border:1px solid var(--border);
  border-radius:20px 20px 0 0; box-shadow:var(--shadow-lg); padding:16px; animation:sheetUp .28s var(--ease); }
.sheet-handle { width:40px; height:4px; border-radius:4px; background:var(--border-strong); margin:-6px auto 12px; }
@media (min-width:560px) { .sheet-bg { align-items:center; } .sheet { border-radius:20px; } .sheet-handle { display:none; } }

/* developer files */
.files { display:grid; grid-template-columns:repeat(auto-fill, minmax(220px, 1fr)); gap:10px; }
.file { display:flex; align-items:center; gap:12px; text-align:left; padding:12px; border-radius:var(--r-lg); cursor:pointer;
  background:var(--surface); border:1px solid var(--border); transition:border-color .15s var(--ease), transform .15s var(--ease), background .15s; }
.file:hover { border-color:var(--accent-line); transform:translateY(-1px); }
.file .ficon { width:34px; height:34px; border-radius:10px; display:grid; place-items:center; background:var(--accent-soft); color:var(--accent); flex-shrink:0; }
html.light .file .ficon { color:var(--accent-2); }
.file .fname { font-family:var(--mono); font-size:12.5px; font-weight:600; letter-spacing:0; }
.file .fabout { font-size:12px; color:var(--muted); }

@keyframes spin { to { transform:rotate(360deg); } }
@keyframes shimmer { 0% { background-position:100% 0; } 100% { background-position:-100% 0; } }
@keyframes rise { from { opacity:0; transform:translateY(4px); } to { opacity:1; transform:none; } }
@keyframes fade { from { opacity:0; } to { opacity:1; } }
@keyframes sheetUp { from { opacity:.4; transform:translateY(24px); } to { opacity:1; transform:none; } }
@keyframes toastIn { from { opacity:0; transform:translateY(12px) scale(.98); } to { opacity:1; transform:none; } }
@keyframes toastOut { to { opacity:0; transform:translateY(8px) scale(.98); } }
@keyframes pop { 0% { transform:scale(.6); opacity:0; } 60% { transform:scale(1.08); opacity:1; } 100% { transform:scale(1); } }
.rise { animation:rise .25s var(--ease) both; }
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration:.001ms !important; animation-iteration-count:1 !important; transition-duration:.001ms !important; scroll-behavior:auto !important; }
}
`;

/** Helpers every official panel gets. */
const HELPERS = String.raw`
var $ = function (id) { return document.getElementById(id); };
var ctx = { account: null, chainId: null, theme: "dark" };
var PANEL_NETWORK = Number(document.documentElement.getAttribute("data-network")) || null;
var NETWORK_NAMES = { 1983: "QIE Testnet", 1990: "QIE Mainnet" };
function short(a) { return a ? a.slice(0, 6) + "…" + a.slice(-4) : ""; }
function errText(e) { return (e && e.message) || String(e); }

// Build DOM without innerHTML: h("div", { className: "x", text: "y", onclick: fn }, [children]).
function h(tag, props, kids) {
  var el = document.createElement(tag);
  props = props || {};
  Object.keys(props).forEach(function (k) {
    var v = props[k];
    if (v == null || v === false) return;
    if (k === "className") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k === "style") el.setAttribute("style", v);
    else if (k.slice(0, 2) === "on") el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  });
  (kids || []).forEach(function (c) { if (c == null || c === false) return; el.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
  return el;
}
function clear(el) { while (el && el.firstChild) el.removeChild(el.firstChild); return el; }

// Icons (lucide paths), drawn with createElementNS.
var ICONS = {
  check: ["M20 6 9 17l-5-5"],
  x: ["M18 6 6 18", "M6 6l12 12"],
  alert: ["M12 9v4", "M12 17h.01", "M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"],
  info: ["M12 16v-4", "M12 8h.01", "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z"],
  copy: ["M8 8h12v12H8z", "M16 8V4H4v12h4"],
  ext: ["M15 3h6v6", "M10 14 21 3", "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"],
  down: ["M12 5v14", "m19 12-7 7-7-7"],
  swap: ["m7 15 5 5 5-5", "m7 9 5-5 5 5"],
  chevron: ["m6 9 6 6 6-6"],
  right: ["m9 18 6-6-6-6"],
  refresh: ["M21 12a9 9 0 1 1-3-6.7L21 8", "M21 3v5h-5"],
  gear: ["M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"],
  search: ["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "m21 21-4.3-4.3"],
  file: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z", "M14 2v6h6", "M9 13h6", "M9 17h4"],
  code: ["m16 18 6-6-6-6", "m8 6-6 6 6 6"],
  wallet: ["M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a2 2 0 0 1 2 2v3", "M3 5v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3", "M18 12a2 2 0 0 0 0 4h4v-4z"],
  drop: ["M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5S12.5 5.5 12 3c-.5 2.5-2 4.9-4 6.5S5 13 5 15a7 7 0 0 0 7 7z"],
  clock: ["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z", "M12 6v6l4 2"],
  shield: ["M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"],
  user: ["M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2", "M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z"],
  at: ["M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"],
  plus: ["M12 5v14", "M5 12h14"],
  minus: ["M5 12h14"],
  trend: ["m22 7-8.5 8.5-5-5L2 17", "M16 7h6v6"],
  bank: ["M3 22h18", "M6 18v-7", "M10 18v-7", "M14 18v-7", "M18 18v-7", "m12 2 8 5H4z"],
  zap: ["M13 2 3 14h9l-1 8 10-12h-9z"],
  layers: ["m12 2 10 5-10 5L2 7z", "m2 17 10 5 10-5", "m2 12 10 5 10-5"],
  sparkle: ["M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"]
};
var SVGNS = "http://www.w3.org/2000/svg";
function icon(name, size) {
  var s = document.createElementNS(SVGNS, "svg");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("class", "i"); s.setAttribute("aria-hidden", "true");
  if (size) { s.style.width = size + "px"; s.style.height = size + "px"; }
  (ICONS[name] || []).forEach(function (d) { var p = document.createElementNS(SVGNS, "path"); p.setAttribute("d", d); s.appendChild(p); });
  return s;
}
// Static icons in the markup: <i data-icon="search"></i>.
function hydrateIcons(root) {
  Array.prototype.forEach.call((root || document).querySelectorAll("i[data-icon]"), function (el) {
    var s = icon(el.getAttribute("data-icon"), Number(el.getAttribute("data-size")) || 0);
    el.parentNode.replaceChild(s, el);
  });
}

// Colours from data: a stable hue per token symbol or address.
function hashOf(str) { var x = 2166136261; str = String(str || ""); for (var i = 0; i < str.length; i++) { x ^= str.charCodeAt(i); x = Math.imul(x, 16777619); } return x >>> 0; }
var TOKEN_COLORS = { QIE: ["#f59e0b", "#ea580c"], WQIE: ["#f59e0b", "#c2410c"], QUSDC: ["#3b82f6", "#1d4ed8"],
  USDC: ["#3b82f6", "#1d4ed8"], USDT: ["#10b981", "#047857"], WBNB: ["#facc15", "#ca8a04"], WETH: ["#818cf8", "#4f46e5"] };
var TOKEN_LABELS = { QIE: "Q", WQIE: "Q", QUSDC: "$", USDC: "$", USDT: "₮", WBNB: "B", WETH: "Ξ" };
// Real logos for the tokens QIE publishes them for (QIE's own artwork, from
// github.com/qieadmin/qie-logo), served by DevStation from /tokens/. Keyed
// by the token's QIE Mainnet address as the QIE explorer lists it
// (mainnet.qie.digital/api/v2/tokens?type=ERC-20), never by symbol: anyone
// can deploy a token called WQIE or WETH, and several have. Native QIE has
// no address and shows WQIE's artwork. Anything else, or a logo that fails
// to load, gets a lettered badge.
var TOKEN_LOGOS = {
  "0x0087904d95bee9e5f24dc8852804b547981a9139": "wqie",
  "0x3f43da82ec9a4f5285f10faf1f26eca7319e5da5": "qusdc",
  "0x9e02ba5de6d26d5ca5688ed3999c6bcf4f3e966e": "wbnb",
  "0xac8d365ecc9074a679f75b3e6b2bbf303e466728": "weth",
  "0x0e93facc0a2cfd418403f3ad3eefb5c8b2dfaec7": "wusdc",
  "0xcb7bbc584475dce754a918ccd92ff6e0211f3cee": "wusdt",
  "0xa795c4d885522d5e37956265837636b023445871": "qiedex",
  "0xf0f1de70bed05adc4aa2eaed6a25c34aaeca58d5": "broq"
};
/** The token is on QIE's published token list (by address). */
function isListedToken(address) {
  return !!address && Object.prototype.hasOwnProperty.call(TOKEN_LOGOS, String(address).toLowerCase());
}
// address: the token's QIE Mainnet address; null for native QIE; leave it
// out when it is not known (a lettered badge, then).
function tokenLogoUrl(symbol, address) {
  var name = address ? TOKEN_LOGOS[String(address).toLowerCase()]
    : address === null && String(symbol).toUpperCase() === "QIE" ? "wqie" : null;
  if (!name) return null;
  try { return new URL("/tokens/" + name + ".png", document.baseURI).href; } catch (e) { return null; }
}
function tokenBadge(symbol, size, address) {
  size = size || 28;
  var s = String(symbol || "?");
  var key = s.toUpperCase().replace(/\.ETH$/, "").replace(/^W(USD[CT])$/, "$1");
  var logo = tokenLogoUrl(s, address);
  if (logo) {
    var img = h("img", { className: "tok tok-img", alt: s, title: s, src: logo, width: size, height: size,
      style: "width:" + size + "px;height:" + size + "px" });
    img.onerror = function () { if (img.parentNode) img.parentNode.replaceChild(letterBadge(s, key, size), img); };
    return img;
  }
  return letterBadge(s, key, size);
}
function letterBadge(s, key, size) {
  var c = TOKEN_COLORS[key];
  if (!c) { var hue = hashOf(s) % 360; c = ["hsl(" + hue + " 70% 55%)", "hsl(" + ((hue + 40) % 360) + " 70% 40%)"]; }
  var label = TOKEN_LABELS[key] || s.replace(/^[wq](?=[A-Z])/, "").replace(/[^A-Za-z0-9]/g, "").slice(0, 2) || "?";
  return h("span", { className: "tok", title: s, style: "width:" + size + "px;height:" + size + "px;font-size:" + Math.round(size * (label.length > 1 ? .36 : .46)) + "px;background:linear-gradient(135deg," + c[0] + "," + c[1] + ")" }, [label]);
}
function avatar(address, size) {
  size = size || 22;
  var x = hashOf(String(address || "").toLowerCase()), a = x % 360, b = (a + 60 + (x >> 9) % 120) % 360;
  return h("span", { className: "avatar", style: "display:inline-block;width:" + size + "px;height:" + size + "px;background:radial-gradient(circle at 30% 25%, hsl(" + b + " 90% 70%), transparent 55%), linear-gradient(135deg, hsl(" + a + " 75% 55%), hsl(" + b + " 70% 40%))" });
}

// Numbers.
function toNum(v) { var n = Number(String(v).replace(/,/g, "")); return isFinite(n) ? n : 0; }
function compact(n, digits) {
  n = Number(n); if (!isFinite(n)) return "–";
  var abs = Math.abs(n), d = digits == null ? 2 : digits;
  if (abs >= 1e9) return (n / 1e9).toFixed(d) + "B";
  if (abs >= 1e6) return (n / 1e6).toFixed(d) + "M";
  if (abs >= 1e4) return (n / 1e3).toFixed(d) + "K";
  if (abs >= 1) return n.toLocaleString("en-US", { maximumFractionDigits: d });
  if (abs === 0) return "0";
  return n.toPrecision(3);
}
function usd(n) { n = Number(n); if (!isFinite(n)) return "–"; return "$" + (Math.abs(n) >= 1e4 ? compact(n, 2) : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })); }

// A status line, drawn as a pill with an icon: setStatus(id, text, "ok" | "warn" | "bad" | "busy").
function setStatus(id, text, cls) {
  var el = $(id); if (!el) return;
  clear(el);
  if (!text) { el.className = "status"; return; }
  var kind = cls || "busy";
  el.className = "status show " + kind;
  var ic = kind === "busy" ? h("span", { className: "spin sicon" }) : icon(kind === "ok" ? "check" : kind === "bad" ? "alert" : "info", 16);
  if (ic.setAttribute && kind !== "busy") ic.setAttribute("class", "i sicon");
  el.appendChild(ic);
  el.appendChild(h("span", { className: "grow", text: text }));
}

// Toasts: toast("Swapped", "ok", { label: "View", run: fn }).
function toast(text, kind, action) {
  var box = $("ds-toasts");
  if (!box) { box = h("div", { id: "ds-toasts", className: "toasts", "aria-live": "polite" }); document.body.appendChild(box); }
  kind = kind || "info";
  var t = h("div", { className: "toast " + kind, role: "status" }, [
    h("span", { className: "ticon" }, [icon(kind === "ok" ? "check" : kind === "bad" ? "alert" : kind === "warn" ? "alert" : "info", 14)]),
    h("span", { className: "tmsg", text: text })
  ]);
  if (action) t.appendChild(h("button", { className: "btn btn-sm", text: action.label, onclick: action.run }));
  var x = h("button", { className: "btn btn-ghost btn-icon btn-sm", "aria-label": "Dismiss", onclick: function () { gone(); } }, [icon("x", 14)]);
  t.appendChild(x);
  box.appendChild(t);
  while (box.children.length > 3) box.removeChild(box.firstChild);
  var timer = setTimeout(gone, kind === "bad" ? 9000 : 5500);
  function gone() { clearTimeout(timer); t.classList.add("out"); setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 200); }
  return t;
}

// A button's busy state, keeping its label.
function busy(btn, on, label) {
  if (on) {
    if (!btn.hasAttribute("data-label")) btn.setAttribute("data-label", btn.textContent);
    clear(btn); btn.appendChild(h("span", { className: "spin" })); btn.appendChild(document.createTextNode(label || btn.getAttribute("data-label")));
    btn.disabled = true;
  } else {
    var l = btn.getAttribute("data-label"); btn.removeAttribute("data-label");
    clear(btn); btn.appendChild(document.createTextNode(label || l || "")); btn.disabled = false;
  }
}

// The panel's sandbox has no clipboard permission: try the classic way, and
// say so when it does not work.
function copyText(text) {
  var ta = h("textarea", { style: "position:fixed;opacity:0;top:0;left:0", readonly: true });
  ta.value = text; document.body.appendChild(ta); ta.select();
  var ok = false;
  try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
  document.body.removeChild(ta);
  return ok;
}
function copyButton(value, label) {
  var iconOnly = label === "";
  return h("button", { className: "btn btn-sm" + (iconOnly ? " btn-icon" : ""), type: "button", title: "Copy " + value, "aria-label": "Copy " + value, onclick: function () {
    if (copyText(value)) toast("Copied " + (value.length > 24 ? short(value) : value), "ok");
    else toast("Copying is blocked here: select it and press Ctrl+C.", "warn");
  } }, [icon("copy", 14), iconOnly ? null : label == null ? "Copy" : label]);
}

var EXPLORERS = JSON.parse(document.documentElement.getAttribute("data-explorers") || "{}");
function explorerUrl(chainId, kind, id) { var base = EXPLORERS[chainId]; return base ? base + "/" + kind + "/" + id : null; }
function openTx(chainId, hash) { var u = explorerUrl(chainId, "tx", hash); if (u) DevStation.open(u); }
function txAction(chainId, hash) { return explorerUrl(chainId, "tx", hash) ? { label: "View", run: function () { openTx(chainId, hash); } } : null; }

// The header's network pill and account chip.
function renderHeader() {
  var net = $("ds-net"), acct = $("ds-acct");
  if (net && PANEL_NETWORK) {
    clear(net);
    var on = ctx.chainId === PANEL_NETWORK;
    net.className = "pill " + (!ctx.account ? "" : on ? "ok" : "warn");
    net.title = !ctx.account ? "This plugin works on " + NETWORK_NAMES[PANEL_NETWORK] : on ? "Your wallet is on " + NETWORK_NAMES[PANEL_NETWORK] : "Your wallet is on another network: transactions will ask to switch to " + NETWORK_NAMES[PANEL_NETWORK];
    net.appendChild(h("span", { className: "dot" }));
    net.appendChild(h("span", { className: "ds-net-label", text: NETWORK_NAMES[PANEL_NETWORK].replace("QIE ", "") }));
  }
  if (acct) {
    clear(acct);
    if (ctx.account) {
      // The wallet's .qie name when it has one, else the short address.
      var named = typeof ctx.accountName === "string" && /^[a-z0-9-]{1,63}\.qie$/i.test(ctx.accountName);
      acct.className = named ? "chip" : "chip mono"; acct.title = named ? ctx.accountName + " · " + ctx.account : ctx.account;
      acct.appendChild(avatar(ctx.account, 22)); acct.appendChild(document.createTextNode(named ? ctx.accountName : short(ctx.account)));
    }
    else { acct.className = "chip off"; acct.title = "Connect a wallet in DevStation"; acct.appendChild(icon("wallet", 14)); acct.appendChild(document.createTextNode("Not connected")); }
  }
}
function onWrongNetwork() { return ctx.account && PANEL_NETWORK && ctx.chainId !== PANEL_NETWORK; }

hydrateIcons();
renderHeader();
DevStation.onContext(function (c) {
  ctx = c;
  document.documentElement.classList.toggle("light", c.theme === "light");
  renderHeader();
  if (typeof onContext === "function") onContext(c);
});
`;

function header(brand: PluginBrand, title: string, network: number): string {
  return [
    `<header class="ds-head">`,
    brand.logo
      ? `<div class="ds-mono ds-logo" aria-hidden="true"><img src="${brand.logo}" alt="" width="30" height="30"></div>`
      : `<div class="ds-mono" aria-hidden="true">${brand.mono}</div>`,
    `<div class="grow"><div class="ds-name">${title}</div><div class="ds-tag truncate">${brand.tagline}</div></div>`,
    `<div class="ds-right"><span id="ds-net" class="pill" data-network="${network}"></span><span id="ds-acct" class="chip off"></span></div>`,
    `</header>`,
  ].join("");
}

export function panelHtml(opts: {
  title: string;
  body: string;
  script: string;
  /** The official plugin this panel belongs to: its colours and header. */
  plugin?: keyof typeof OFFICIAL_BRANDS;
  /** The chain its header shows. */
  network?: 1983 | 1990;
  /** The panel's own styles, after the shared ones. */
  css?: string;
}): string {
  const brand = opts.plugin ? OFFICIAL_BRANDS[opts.plugin] : undefined;
  const vars = brand ? `<style>:root{--accent:${brand.from};--accent-2:${brand.to};}</style>` : "";
  // Explorer pages for transaction and address links (opened with
  // DevStation.open, https only).
  const explorers = Object.fromEntries(
    Object.entries(CHAIN_CONFIG).map(([id, c]) => [id, c.explorerUrl.replace(/\/+$/, "")]),
  );
  const attrs = [
    opts.network ? ` data-network="${opts.network}"` : "",
    ` data-explorers='${JSON.stringify(explorers).replace(/'/g, "&#39;")}'`,
  ].join("");
  return [
    `<!doctype html><html${attrs}><head><meta charset='utf-8'>`,
    "<meta name='viewport' content='width=device-width, initial-scale=1'>",
    `<title>${opts.title}</title>`,
    `<style>${CSS}</style>`,
    vars,
    opts.css ? `<style>${opts.css}</style>` : "",
    "</head><body>",
    brand && opts.network ? header(brand, opts.title, opts.network) : "",
    opts.body,
    // The SDK is injected by DevStation ahead of everything else in an inline
    // panel; the helpers and the panel's own script run after it.
    `<script>${HELPERS}\n${opts.script}</script>`,
    "</body></html>",
  ].join("\n");
}
