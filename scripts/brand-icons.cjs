// Renders the PNG app icons from the SVGs scripts/brand-assets.ts writes.
//   node scripts/brand-icons.cjs   (needs Playwright's Chromium)
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const jobs = [
  ["scripts/brand/icon-any.svg", "public/icon-192.png", 192, true],
  ["scripts/brand/icon-any.svg", "public/icon-512.png", 512, true],
  ["scripts/brand/icon-maskable.svg", "public/icon-maskable-512.png", 512, false],
  ["scripts/brand/icon-apple.svg", "public/apple-touch-icon.png", 180, false],
];

(async () => {
  const browser = await chromium.launch();
  for (const [src, dest, size, transparent] of jobs) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    const svg = fs
      .readFileSync(path.join(root, src), "utf8")
      .replace(/width="\d+" height="\d+"/, `width="${size}" height="${size}"`);
    await page.setContent(
      `<html><body style="margin:0;background:transparent">${svg}</body></html>`,
    );
    await page.screenshot({
      path: path.join(root, dest),
      omitBackground: transparent,
      clip: { x: 0, y: 0, width: size, height: size },
    });
    console.log("wrote", dest);
    await page.close();
  }
  // Social preview (og:image): 1200 x 630.
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  const mark = fs
    .readFileSync(path.join(root, "scripts/brand/icon-any.svg"), "utf8")
    .replace(/width="\d+" height="\d+"/, 'width="300" height="300"');
  await page.setContent(`<html><head><style>
    @import url('https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@500;700&family=Inter:wght@400;500&display=swap');
    body{margin:0;width:1200px;height:630px;background:#0a0e13;display:flex;align-items:center;gap:64px;padding:0 96px;box-sizing:border-box;font-family:Inter,sans-serif;color:#e8eaed}
    .t{font-family:'JetBrains Mono',monospace;font-weight:700;font-size:84px;letter-spacing:-2px}
    .t span{color:#e67e22}
    .s{margin-top:18px;font-size:30px;color:#9aa3ad;line-height:1.35;max-width:620px}
    .k{margin-top:28px;font-family:'JetBrains Mono',monospace;font-size:20px;letter-spacing:3px;color:#e67e22;text-transform:uppercase}
  </style></head><body>${mark}<div><div class="t">Dev<span>Station</span></div>
  <div class="s">Build, deploy and verify on QIE. From an idea to a live app, with AI.</div>
  <div class="k">console.devstation.online</div></div></body></html>`);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(root, "public/og-image.png") });
  console.log("wrote public/og-image.png");
  await browser.close();
})();
