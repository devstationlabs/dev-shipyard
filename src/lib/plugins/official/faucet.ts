import type { PluginManifest } from "../manifest";
import { QIE_FAUCET_URL } from "@/lib/chains";
import { panelHtml } from "./shell";

// Test QIE for QIE Testnet: DevStation's drip (for a wallet that has less
// than half a test QIE; the amount is whatever the drip reports sending,
// which is 2 when QIE's own faucet answers it) and QIE's faucet page.

const CSS = String.raw`
.faucet { position:relative; overflow:hidden; padding:24px 20px 20px; text-align:center; }
.faucet::before { content:""; position:absolute; inset:-40% -20% auto; height:300px; pointer-events:none;
  background:radial-gradient(closest-side, color-mix(in srgb, var(--accent) 18%, transparent), transparent); }
.bal-label { position:relative; font-size:12px; font-weight:550; color:var(--muted); text-transform:uppercase; letter-spacing:.08em; }
.bal { position:relative; margin-top:4px; font-size:34px; font-weight:700; letter-spacing:-.03em; line-height:1.15; min-height:40px; }
.bal .unit { font-size:15px; font-weight:600; color:var(--muted); letter-spacing:0; margin-left:4px; }
.bal .muted { font-size:20px; font-weight:600; color:var(--muted); letter-spacing:-.01em; }
.drip-wrap { position:relative; width:212px; height:212px; margin:18px auto 6px; }
.ring { position:absolute; inset:0; width:100%; height:100%; transform:rotate(-90deg); }
.ring circle { fill:none; stroke-width:8; }
.ring .track { stroke:var(--surface-3); }
.ring .fill { stroke:url(#ringGrad); stroke-linecap:round; transition:stroke-dashoffset .8s var(--ease); }
.drip-wrap.ok-state .ring .fill { stroke:var(--ok); }
.drip-wrap.busy .ring { animation:spin 1.1s linear infinite; }
.drip-btn { position:absolute; inset:18px; border-radius:50%; border:0; cursor:pointer; color:#fff;
  display:flex; flex-direction:column; align-items:center; justify-content:center; gap:4px;
  background:radial-gradient(circle at 30% 22%, rgba(255,255,255,.28), transparent 45%), linear-gradient(150deg, var(--accent), var(--accent-2));
  box-shadow:0 18px 40px -14px color-mix(in srgb, var(--accent) 80%, transparent), inset 0 -6px 18px rgba(0,0,0,.18), inset 0 2px 0 rgba(255,255,255,.25);
  transition:transform .18s var(--ease), box-shadow .2s var(--ease), filter .2s; }
.drip-btn:hover:not(:disabled) { transform:translateY(-2px) scale(1.02); filter:brightness(1.06); }
.drip-btn:active:not(:disabled) { transform:scale(.97); }
.drip-btn:focus-visible { outline:3px solid var(--accent-line); outline-offset:6px; }
.drip-btn:disabled { cursor:not-allowed; background:linear-gradient(150deg, var(--surface-3), var(--surface-2)); color:var(--muted); box-shadow:inset 0 0 0 1px var(--border); }
.drip-btn .dicon { display:grid; place-items:center; width:52px; height:52px; border-radius:50%; background:rgba(255,255,255,.16); }
.drip-btn:disabled .dicon { background:var(--surface); }
.drip-wrap.ready .dicon svg { animation:bob 2.4s ease-in-out infinite; }
.drip-wrap.busy .dicon svg { animation:fall .9s ease-in infinite; }
.drip-label { font-size:16px; font-weight:700; letter-spacing:-.01em; }
.drip-sub { font-size:12px; opacity:.85; font-variant-numeric:tabular-nums; }
.ripple { position:absolute; inset:18px; border-radius:50%; border:2px solid var(--accent); opacity:0; pointer-events:none; }
.drip-wrap.ready .ripple { animation:ripple 2.8s var(--ease) infinite; }
.drip-wrap.ready .ripple.r2 { animation-delay:1.4s; }
.done { margin-top:14px; display:flex; flex-direction:column; align-items:center; gap:10px; animation:rise .3s var(--ease); }
.done .tick { width:44px; height:44px; border-radius:50%; display:grid; place-items:center; background:var(--ok-soft); color:var(--ok); animation:pop .45s var(--ease); }
.done .tick svg { width:22px; height:22px; stroke-width:3; }
.recipient { margin-top:18px; text-align:left; }
.recipient .input-group { background:var(--surface-2); }
.recipient input { font-family:var(--mono); font-size:12.5px; letter-spacing:0; }
.recipient input::placeholder { font-family:var(--font); font-size:13px; }
.facts { display:grid; grid-template-columns:repeat(3, 1fr); gap:10px; margin-top:12px; }
.fact { display:flex; flex-direction:column; gap:6px; padding:12px; border-radius:var(--r-lg); background:var(--surface); border:1px solid var(--border); }
.fact svg { color:var(--accent); }
html.light .fact svg { color:var(--accent-2); }
.fact b { font-size:13px; font-weight:650; }
.fact span { font-size:12px; color:var(--muted); line-height:1.35; }
@media (max-width:440px) { .facts { grid-template-columns:1fr; } .fact { flex-direction:row; align-items:center; } .fact span { margin-left:auto; text-align:right; } }
.more { display:flex; align-items:center; gap:12px; margin-top:12px; }
@keyframes bob { 0%,100% { transform:translateY(0); } 50% { transform:translateY(-4px); } }
@keyframes fall { 0% { transform:translateY(-8px); opacity:0; } 30% { opacity:1; } 100% { transform:translateY(10px); opacity:0; } }
@keyframes ripple { 0% { transform:scale(1); opacity:.45; } 100% { transform:scale(1.22); opacity:0; } }
`;

const PANEL = panelHtml({
  title: "Testnet faucet",
  plugin: "faucet",
  network: 1983,
  css: CSS,
  body: String.raw`
<main class="wrap">
  <section class="card faucet">
    <div class="bal-label">Your test QIE</div>
    <div class="bal num"><span id="bal"><span class="sk" style="width:120px;height:32px"></span></span><span id="unit" class="unit">QIE</span></div>
    <div id="dripWrap" class="drip-wrap off">
      <svg class="ring" viewBox="0 0 200 200" aria-hidden="true">
        <defs><linearGradient id="ringGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" style="stop-color:var(--accent)"/><stop offset="1" style="stop-color:var(--accent-2)"/></linearGradient></defs>
        <circle class="track" cx="100" cy="100" r="94"/><circle id="ring" class="fill" cx="100" cy="100" r="94"/>
      </svg>
      <span class="ripple"></span><span class="ripple r2"></span>
      <button id="drip" class="drip-btn" disabled>
        <span class="dicon"><i data-icon="drop" data-size="28"></i></span>
        <span id="dripLabel" class="drip-label">Get test QIE</span>
        <span id="dripSub" class="drip-sub">Connect a wallet</span>
      </button>
    </div>
    <div id="status" class="status" role="status"></div>
    <div id="done" class="done hidden">
      <span class="tick"><i data-icon="check"></i></span>
      <div><b>Test QIE is on its way</b><p id="doneText" class="small muted"></p></div>
      <button id="viewTx" class="btn btn-sm hidden"><i data-icon="ext" data-size="14"></i>View transaction</button>
    </div>
    <div class="recipient">
      <label class="field" for="to">Recipient</label>
      <div class="input-group"><span id="toAvatar"></span><input id="to" readonly placeholder="Connect a wallet in DevStation"><span class="affix">Your wallet</span></div>
      <p class="xs faint" style="margin:6px 2px 0">Test QIE goes to the connected wallet, which signs the request.</p>
    </div>
  </section>
  <div class="facts">
    <div class="fact"><i data-icon="drop"></i><b>Free</b><span>test QIE for gas</span></div>
    <div class="fact"><i data-icon="clock"></i><b>Once a day</b><span>per wallet</span></div>
    <div class="fact"><i data-icon="wallet"></i><b>Under 0.5 QIE</b><span>for wallets running low</span></div>
  </div>
  <div class="card tight flat more">
    <span class="grow small"><b>Need more?</b> <span class="muted">QIE's own faucet gives 2 test QIE per wallet per day.</span></span>
    <button id="official" class="btn btn-sm">QIE faucet <i data-icon="ext" data-size="14"></i></button>
  </div>
</main>
`,
  script: String.raw`
var TESTNET = 1983, ENOUGH = 0.5, DAY = 86400000;
var cooldownUntil = 0, dripping = false, lastBalance = null, ticker = null, lastHash = null;
async function balance(who) {
  var b = await DevStation.balance({ chainId: TESTNET, address: who });
  return DevStation.format(b, 18, 4);
}

function setRing(frac) {
  var c = $("ring"), len = 2 * Math.PI * 94;
  c.style.strokeDasharray = String(len);
  c.style.strokeDashoffset = String(len * (1 - Math.max(0, Math.min(1, frac))));
}
function hms(ms) {
  var s = Math.ceil(ms / 1000), hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  return (hh < 10 ? "0" : "") + hh + ":" + (mm < 10 ? "0" : "") + mm + ":" + (ss < 10 ? "0" : "") + ss;
}
function paint() {
  var wrap = $("dripWrap"), btn = $("drip"), left = cooldownUntil - Date.now();
  if (dripping) { wrap.className = "drip-wrap busy"; setRing(.28); btn.disabled = true; $("dripLabel").textContent = "Requesting…"; $("dripSub").textContent = "Sign in your wallet"; return; }
  if (!ctx.account) { wrap.className = "drip-wrap off"; setRing(0); btn.disabled = true; $("dripLabel").textContent = "Get test QIE"; $("dripSub").textContent = "Connect a wallet"; return; }
  if (left > 0) {
    wrap.className = "drip-wrap cool"; setRing(left / DAY); btn.disabled = true;
    $("dripLabel").textContent = "Next drip in"; $("dripSub").textContent = hms(left);
    if (!ticker) ticker = setInterval(paint, 1000);
    return;
  }
  if (ticker) { clearInterval(ticker); ticker = null; }
  var enough = lastBalance != null && lastBalance >= ENOUGH;
  wrap.className = "drip-wrap " + (enough ? "ok-state" : "ready"); setRing(1); btn.disabled = false;
  $("dripLabel").textContent = "Get test QIE";
  $("dripSub").textContent = enough ? "You have enough for now" : "Ready";
}

function countTo(el, text) {
  var to = toNum(text), from = toNum(el.getAttribute("data-v") || "0"), t0 = performance.now();
  el.setAttribute("data-v", String(to));
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || from === to) { el.textContent = text; return; }
  function step(t) {
    var k = Math.min(1, (t - t0) / 700), e = 1 - Math.pow(1 - k, 3);
    el.textContent = k < 1 ? (from + (to - from) * e).toLocaleString("en-US", { maximumFractionDigits: 4 }) : text;
    if (k < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}
async function refresh() {
  var to = $("to"), av = $("toAvatar");
  clear(av);
  if (!ctx.account) { to.value = ""; $("bal").textContent = "Not connected"; $("bal").className = "muted"; $("unit").classList.add("hidden"); lastBalance = null; paint(); return; }
  to.value = ctx.account; av.appendChild(avatar(ctx.account, 20)); $("bal").className = ""; $("unit").classList.remove("hidden");
  try { var b = await balance(ctx.account); lastBalance = toNum(b); countTo($("bal"), b); }
  catch (e) { $("bal").textContent = "–"; setStatus("status", errText(e), "bad"); }
  paint();
}
async function drip() {
  var r = await DevStation.drip();
  return r;
}
$("drip").addEventListener("click", async function () {
  dripping = true; paint(); $("done").classList.add("hidden");
  setStatus("status", "Asking for test QIE…");
  try {
    var r = await drip();
    dripping = false;
    if (r.ok && r.txHash) {
      setStatus("status", "");
      cooldownUntil = Date.now() + DAY; lastHash = r.txHash;
      $("doneText").textContent = r.message;
      $("viewTx").classList.toggle("hidden", !explorerUrl(TESTNET, "tx", r.txHash));
      $("done").classList.remove("hidden");
      toast(r.message, "ok", txAction(TESTNET, r.txHash));
      // The balance moves once the transfer lands: look again a few times.
      [3000, 8000, 16000].forEach(function (ms) { setTimeout(refresh, ms); });
    } else {
      setStatus("status", r.message, r.ok ? "ok" : "warn");
    }
    refresh();
  } catch (e) { dripping = false; setStatus("status", errText(e), "bad"); paint(); }
});
$("viewTx").addEventListener("click", function () { if (lastHash) openTx(TESTNET, lastHash); });
$("official").addEventListener("click", function () { DevStation.open("${QIE_FAUCET_URL}"); });
function onContext() { refresh(); }
paint();

DevStation.command("balance", async function (args, io) {
  var who = args[0] || ctx.account;
  if (!who) { await io.print("Connect a wallet, or: faucet balance <address>", "warning"); return; }
  await io.print(short(who) + " has " + (await balance(who)) + " test QIE on QIE Testnet.", "success");
});
DevStation.command("drip", async function (args, io) {
  if (!ctx.account) { await io.print("Connect a wallet first.", "warning"); return; }
  await io.print("Asking for test QIE…");
  var r = await drip();
  await io.print(r.message, r.ok ? "success" : "warning");
});
`,
});

export const faucetPlugin: PluginManifest = {
  manifest: 1,
  id: "faucet",
  name: "Testnet faucet",
  version: "1.0.0",
  publisher: "DevStation for QIE",
  description:
    "Test QIE for QIE Testnet: your balance, test QIE from DevStation when you run low, and QIE's own faucet.",
  homepage: QIE_FAUCET_URL,
  badge: "FT",
  networks: [1983],
  permissions: ["faucet", "terminal"],
  commands: [
    { name: "balance", usage: "faucet balance [address]", about: "Test QIE on QIE Testnet." },
    { name: "drip", usage: "faucet drip", about: "Test QIE for the connected wallet." },
  ],
  panel: { html: PANEL },
};
