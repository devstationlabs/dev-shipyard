import { describe, expect, it } from "bun:test";
import { buildPreview } from "./preview";

/** A small app of the shape a model writes: an import map, a stylesheet and
 *  a module graph (app.js -> contract.js, wallet.js, abi-ui.js; wallet.js ->
 *  contract.js), with non-ASCII text in it. */
function sampleApp(dir = "app"): Record<string, string> {
  return {
    [`${dir}/index.html`]: `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <link rel="stylesheet" href="./styles.css" />
    <script type="importmap">
      {"imports": {"htm/preact": "https://esm.sh/htm@3/preact", "viem": "https://esm.sh/viem@2"}}
    </script>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="./app.js"></script>
  </body>
</html>
`,
    [`${dir}/styles.css`]: ":root { --primary: #f97316; }\nbody { margin: 0; }\n",
    [`${dir}/app.js`]: `import { html, render } from "htm/preact";
import { createPublicClient } from "viem";
import { contract } from "./contract.js";
import { connect } from "./wallet.js";
import { form } from "./abi-ui.js";
// A gate for members — non-ASCII on purpose.
render(html\`<main>\${form(contract)}</main>\`, document.getElementById("root"));
export { createPublicClient, connect };
`,
    [`${dir}/contract.js`]:
      'export const contract = { address: "0x0000000000000000000000000000000000000001" };\n',
    [`${dir}/wallet.js`]:
      'import { contract } from "./contract.js";\nexport const connect = () => contract.address;\n',
    [`${dir}/abi-ui.js`]: "export const form = (c) => c.address;\n",
  };
}

describe("buildPreview", () => {
  it("rewrites every relative import to something a sandbox can load", () => {
    const { srcdoc } = buildPreview(sampleApp());
    // A blob: URL cannot load on the opaque origin a sandboxed iframe gets.
    expect(srcdoc).not.toContain("blob:");
    expect(srcdoc).not.toContain('src="./app.js"');
    expect(srcdoc).toMatch(/src="data:text\/javascript/);
  });

  it("links the whole graph, not just the entry point", () => {
    // app.js -> contract.js, wallet.js, abi-ui.js; wallet.js -> contract.js
    const { srcdoc } = buildPreview(sampleApp());
    const entry = /src="(data:text\/javascript[^"]*)"/.exec(srcdoc)?.[1] ?? "";
    const appSource = decodeURIComponent(entry.split(",")[1] ?? "");
    expect(appSource).toContain("render(html");
    // Its own relative imports must already be inlined data: URLs.
    expect(appSource).not.toMatch(/from\s+"\.\//);
    expect(appSource).toMatch(/from\s*"data:text\/javascript/);
  });

  it("keeps bare specifiers alone so the import map still resolves them", () => {
    const { srcdoc } = buildPreview(sampleApp());
    const entry = /src="(data:text\/javascript[^"]*)"/.exec(srcdoc)?.[1] ?? "";
    const appSource = decodeURIComponent(entry.split(",")[1] ?? "");
    expect(appSource).toContain('from "htm/preact"');
    expect(appSource).toContain('from "viem"');
    expect(srcdoc).toContain('"viem": "https://esm.sh/viem@');
  });

  it("inlines the stylesheet", () => {
    const { srcdoc } = buildPreview(sampleApp());
    expect(srcdoc).not.toContain('href="./styles.css"');
    expect(srcdoc).toContain("<style>");
    expect(srcdoc).toContain("--primary");
  });

  it("survives non-ASCII sources (btoa would not)", () => {
    // The files contain an em dash; base64 via btoa throws on those.
    expect(() => buildPreview(sampleApp())).not.toThrow();
    const { srcdoc } = buildPreview(sampleApp());
    const entry = /src="(data:text\/javascript[^"]*)"/.exec(srcdoc)?.[1] ?? "";
    expect(decodeURIComponent(entry.split(",")[1] ?? "")).toContain("-");
  });

  it("fails loudly when there is no index.html", () => {
    expect(() => buildPreview({ "app/app.js": "x" })).toThrow(/No index.html/);
  });

  it("links modules that import each other, as a code-split build does", () => {
    // A Vite build with a lazy import: the entry imports the chunk on demand,
    // and the chunk imports shared code back from the entry. This used to be
    // refused as a circular import, so the preview failed for such apps.
    const { srcdoc } = buildPreview({
      "app/index.html":
        '<html><head><script type="importmap">{"imports":{"viem":"https://esm.sh/viem"}}</script>' +
        '<link rel="modulepreload" href="/assets/vendor.js"></head>' +
        '<body><script type="module" crossorigin src="/assets/index.js"></script></body></html>',
      "app/assets/index.js":
        'const deps = ["assets/Tips.css"]; export const shared = 1; import("./Tips.js");',
      "app/assets/Tips.js": 'import { shared } from "./index.js"; import "./vendor.js";',
      "app/assets/vendor.js": "export default 2;",
      "app/assets/Tips.css": ".tip{color:red}",
    });
    const map = JSON.parse(/<script type="importmap">(.*?)<\/script>/.exec(srcdoc)![1]) as {
      imports: Record<string, string>;
    };
    // One map: the app's own entries kept, every module added.
    expect(srcdoc.match(/type="importmap"/g)).toHaveLength(1);
    expect(map.imports.viem).toBe("https://esm.sh/viem");
    for (const name of ["index.js", "Tips.js", "vendor.js"]) {
      expect(map.imports[`@devstation-preview/${name}`]).toStartWith("data:text/javascript");
    }
    const tips = decodeURIComponent(map.imports["@devstation-preview/Tips.js"].split(",")[1]);
    expect(tips).toContain('from "@devstation-preview/index.js"');
    expect(srcdoc).toContain('<script type="module">import "@devstation-preview/index.js";');
    // The map comes before the first module script, as browsers require.
    expect(srcdoc.indexOf('type="importmap"')).toBeLessThan(srcdoc.indexOf('type="module"'));
    // The preload hint is gone, and the chunk's CSS is on the page.
    expect(srcdoc).not.toContain("modulepreload");
    expect(srcdoc).toContain(".tip{color:red}");
  });

  it("rewrites the markup variants a MODEL writes, not just the generator's", () => {
    // This was a real blank-page bug: the rewrite required exactly
    // href="./styles.css" / src="./app.js". The model rewrites index.html
    // freely, so no-./ paths and single quotes slipped through, resolved
    // against the host page, 404'd, and rendered nothing.
    const variants = [
      { html: '<link rel="stylesheet" href="styles.css">', label: "href without ./" },
      { html: "<link rel='stylesheet' href='./styles.css'>", label: "single quotes" },
      { html: '<link href="./styles.css" rel="stylesheet">', label: "attribute order" },
    ];
    for (const v of variants) {
      const { srcdoc } = buildPreview({
        "app/index.html": `<html><head>${v.html}</head><body><div id="root"></div><script type="module" src="app.js"></script></body></html>`,
        "app/app.js": "console.log(1);",
        "app/styles.css": "body{color:red}",
      });
      expect(`${v.label}: inlined`).toBe(
        `${v.label}: ${srcdoc.includes("color:red") ? "inlined" : "MISSED"}`,
      );
      expect(`${v.label}: script`).toBe(
        `${v.label}: ${/src="data:text\/javascript/.test(srcdoc) ? "script" : "MISSED"}`,
      );
    }
  });

  it("refuses to ship a preview with an unresolvable local reference", () => {
    // Better a loud failure than a white frame the user has to diagnose.
    expect(() =>
      buildPreview({
        "app/index.html":
          '<html><head></head><body><div id="root"></div><script type="module" src="./app.js"></script><iframe src="./other.html"></iframe></body></html>',
        "app/app.js": "console.log(1);",
        // A second page is held but cannot be inlined the way a script, a
        // stylesheet or an image is.
        "app/other.html": "<p>another page</p>",
      }),
    ).toThrow(/Could not rewrite/);
  });

  it("leaves absolute and CDN URLs alone", () => {
    const { srcdoc } = buildPreview({
      "app/index.html":
        '<html><head><link rel="stylesheet" href="https://cdn.example/x.css"></head><body><div id="root"></div><script type="module" src="./app.js"></script></body></html>',
      "app/app.js": "console.log(1);",
    });
    expect(srcdoc).toContain("https://cdn.example/x.css");
  });

  it("honours a custom directory", () => {
    const files = sampleApp("site");
    expect(() => buildPreview(files, "site")).not.toThrow();
  });
});

describe("buildPreview, built output", () => {
  // What Vite writes to dist/: hashed assets in a subdirectory, referenced
  // relatively because the generated vite.config.js sets base: "./".
  const dist = {
    "index.html":
      '<!doctype html><html><head><meta charset="utf-8"><title>Built</title>' +
      '<script type="module" crossorigin src="./assets/index-abc123.js"></script>' +
      '<link rel="stylesheet" crossorigin href="./assets/index-def456.css">' +
      '</head><body><div id="root"></div></body></html>',
    "assets/index-abc123.js": 'document.getElementById("root").textContent = "built";',
    "assets/index-def456.css": "body{background:#111}",
  };

  it("previews a built project with no changes to the linker", () => {
    // The rewriter matches on the attribute rather than the markup, so hashed
    // filenames in a subdirectory need no special handling. Worth a test
    // anyway: this is the path every built app takes to the screen.
    const { srcdoc } = buildPreview(dist, "");
    expect(srcdoc).toContain("<style>");
    expect(srcdoc).toContain("background:#111");
    expect(srcdoc).toMatch(/src="data:text\/javascript/);
  });

  it("gives the app storage before any script of its own runs", () => {
    // The frame has an opaque origin: real localStorage throws there, and an
    // app that keeps its state in it would die before rendering.
    const { srcdoc } = buildPreview(dist, "");
    const shim = srcdoc.indexOf('["localStorage", "sessionStorage"]');
    expect(shim).toBeGreaterThan(-1);
    expect(shim).toBeLessThan(srcdoc.indexOf('src="data:text/javascript'));
  });

  it("leaves nothing pointing at a path the iframe cannot resolve", () => {
    // A srcdoc iframe inherits the host's base URL, so any surviving relative
    // reference 404s against DevStation itself and the app renders blank.
    const { srcdoc } = buildPreview(dist, "");
    const refs = [...srcdoc.matchAll(/(?:src|href)\s*=\s*(["'])([^"']+)\1/gi)]
      .map((m) => m[2])
      .filter((v) => !/^(https?:|data:|#)/i.test(v));
    expect(refs).toEqual([]);
  });

  it("shows the project's images, fonts and icons instead of broken links", () => {
    // A Vite app imports ./assets/hero.png. The build hashes it and the bundle
    // refers to it by URL, which in a srcdoc frame resolves against DevStation
    // and 404s. Built images arrive as base64; an SVG arrives as text.
    const png = "iVBORw0KGgo=";
    const { srcdoc } = buildPreview(
      {
        "index.html":
          '<!doctype html><html><head><link rel="icon" type="image/svg+xml" href="/vite.svg">' +
          '<script type="module" crossorigin src="/assets/index-abc123.js"></script>' +
          '<link rel="stylesheet" crossorigin href="/assets/index-def456.css">' +
          '</head><body><div id="root"></div></body></html>',
        "assets/index-abc123.js":
          'const heroImg = "/assets/hero-9f8e.png"; document.body.append(heroImg);',
        "assets/index-def456.css":
          "body{background:url(./hero-9f8e.png?v=1)} @font-face{src:url('/assets/inter.woff2')}",
        "vite.svg": '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
      },
      "",
      { "assets/hero-9f8e.png": png, "assets/inter.woff2": "d09GMgAB" },
    );
    const entry = /src="(data:text\/javascript[^"]*)"/.exec(srcdoc)?.[1] ?? "";
    const bundle = decodeURIComponent(entry.split(",")[1] ?? "");
    expect(bundle).toContain(`"data:image/png;base64,${png}"`);
    expect(bundle).not.toContain("/assets/hero-9f8e.png");
    expect(srcdoc).toContain(`url(data:image/png;base64,${png})`);
    expect(srcdoc).toContain("url('data:font/woff2;base64,d09GMgAB')");
    expect(srcdoc).toContain('href="data:image/svg+xml;charset=utf-8,');
  });
});
