// The page around an official plugin's panel: DevStation's look, light and
// dark, and a few helpers. Official panels are ordinary plugin pages: they
// run sandboxed and use only the public SDK (window.DevStation), exactly as a
// partner's would. Nothing here is privileged.
//
// Panel scripts avoid template literals so they can live in these TS strings.

const CSS = String.raw`
:root { --bg:#0d1117; --surface:#131a24; --border:#243042; --fg:#e6edf3; --muted:#8b98a9;
  --primary:#f59e0b; --primary-fg:#111; --ok:#22c55e; --warn:#f59e0b; --bad:#ef4444; --link:#38bdf8; }
html.light { --bg:#ffffff; --surface:#f6f8fa; --border:#d8dee4; --fg:#1f2328; --muted:#59636e;
  --primary:#d97706; --primary-fg:#fff; --ok:#15803d; --warn:#b45309; --bad:#b91c1c; --link:#0369a1; }
* { box-sizing:border-box; }
body { margin:0; padding:12px; background:var(--bg); color:var(--fg);
  font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; }
h1 { font-size:13px; margin:0 0 2px; }
h2 { font-size:11px; text-transform:uppercase; letter-spacing:.06em; color:var(--muted); margin:16px 0 6px; }
p { margin:4px 0; }
.muted { color:var(--muted); }
.ok { color:var(--ok); } .warn { color:var(--warn); } .bad { color:var(--bad); }
.card { border:1px solid var(--border); background:var(--surface); border-radius:6px; padding:10px; margin:8px 0; }
.row { display:flex; gap:6px; align-items:center; flex-wrap:wrap; }
.grow { flex:1; min-width:0; }
input, select { width:100%; padding:6px 8px; border-radius:4px; border:1px solid var(--border);
  background:var(--bg); color:var(--fg); font:inherit; }
button { padding:6px 10px; border-radius:4px; border:1px solid var(--border); background:transparent;
  color:var(--fg); font:inherit; cursor:pointer; }
button:hover { border-color:var(--primary); color:var(--primary); }
button.primary { background:var(--primary); border-color:var(--primary); color:var(--primary-fg); font-weight:600; }
button.primary:hover { filter:brightness(1.08); color:var(--primary-fg); }
button:disabled { opacity:.45; cursor:default; }
table { width:100%; border-collapse:collapse; }
th, td { text-align:left; padding:4px 4px; border-bottom:1px solid var(--border); white-space:nowrap; }
th { color:var(--muted); font-weight:normal; font-size:11px; }
td.num, th.num { text-align:right; }
a { color:var(--link); cursor:pointer; text-decoration:none; }
.status { min-height:18px; margin-top:6px; word-break:break-word; }
.scroll { overflow-x:auto; }
.tag { display:inline-block; padding:0 6px; border-radius:9px; border:1px solid var(--border); font-size:10px; color:var(--muted); }
`;

/** Helpers every official panel gets. */
const HELPERS = String.raw`
var $ = function (id) { return document.getElementById(id); };
var ctx = { account: null, chainId: null, theme: "dark" };
function short(a) { return a ? a.slice(0, 6) + "…" + a.slice(-4) : ""; }
function setStatus(id, text, cls) { var el = $(id); if (!el) return; el.textContent = text || ""; el.className = "status " + (cls || ""); }
function errText(e) { return (e && e.message) || String(e); }
DevStation.onContext(function (c) {
  ctx = c;
  document.documentElement.className = c.theme === "light" ? "light" : "";
  if (typeof onContext === "function") onContext(c);
});
`;

export function panelHtml(opts: { title: string; body: string; script: string }): string {
  return [
    "<!doctype html><html><head><meta charset='utf-8'>",
    `<title>${opts.title}</title>`,
    `<style>${CSS}</style>`,
    "</head><body>",
    opts.body,
    // The SDK is injected by DevStation ahead of everything else in an inline
    // panel; the helpers and the panel's own script run after it.
    `<script>${HELPERS}\n${opts.script}</script>`,
    "</body></html>",
  ].join("\n");
}
