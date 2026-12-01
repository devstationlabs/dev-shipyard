import type { PluginManifest } from "../manifest";
import { QIE_FAUCET_URL } from "@/lib/chains";
import { panelHtml } from "./shell";

// Test QIE for QIE Testnet: DevStation's drip (1 test QIE, for a wallet that
// has less than half of one) and QIE's own faucet page.

const PANEL = panelHtml({
  title: "Testnet faucet",
  body: String.raw`
<h1>Testnet faucet <span class="tag">Testnet</span></h1>
<div class="card">
  <p id="bal" class="muted">…</p>
  <div class="row" style="margin-top:6px"><button id="drip" class="primary">Get 1 test QIE</button><button id="official">QIE faucet ↗</button></div>
  <div id="status" class="status"></div>
</div>
`,
  script: String.raw`
var TESTNET = 1983;
async function balance(who) {
  var b = await DevStation.balance({ chainId: TESTNET, address: who });
  return DevStation.format(b, 18, 4);
}
async function refresh() {
  if (!ctx.account) { $("bal").textContent = "No wallet connected"; $("drip").disabled = true; return; }
  $("drip").disabled = false;
  try { $("bal").textContent = (await balance(ctx.account)) + " test QIE"; } catch (e) { $("bal").textContent = errText(e); }
}
async function drip() {
  var r = await DevStation.drip();
  return r;
}
$("drip").addEventListener("click", async function () {
  $("drip").disabled = true; setStatus("status", "Asking for 1 test QIE…");
  try {
    var r = await drip();
    setStatus("status", r.message, r.ok ? "ok" : "warn");
    refresh();
  } catch (e) { setStatus("status", errText(e), "bad"); }
  $("drip").disabled = false;
});
$("official").addEventListener("click", function () { DevStation.open("${QIE_FAUCET_URL}"); });
function onContext() { refresh(); }

DevStation.command("balance", async function (args, io) {
  var who = args[0] || ctx.account;
  if (!who) { await io.print("Connect a wallet, or: faucet balance <address>", "warning"); return; }
  await io.print(short(who) + " has " + (await balance(who)) + " test QIE on QIE Testnet.", "success");
});
DevStation.command("drip", async function (args, io) {
  if (!ctx.account) { await io.print("Connect a wallet first.", "warning"); return; }
  await io.print("Asking for 1 test QIE…");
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
    "Test QIE for QIE Testnet: your balance, 1 test QIE from DevStation when you run low, and QIE's own faucet.",
  homepage: QIE_FAUCET_URL,
  badge: "FT",
  networks: [1983],
  permissions: ["faucet", "terminal"],
  commands: [
    { name: "balance", usage: "faucet balance [address]", about: "Test QIE on QIE Testnet." },
    { name: "drip", usage: "faucet drip", about: "1 test QIE for the connected wallet." },
  ],
  panel: { html: PANEL },
};
