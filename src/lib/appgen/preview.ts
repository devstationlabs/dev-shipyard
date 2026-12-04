// Making a multi-file ES-module app runnable inside a sandboxed iframe.
//
// The generated app imports its own files by relative path ("./contract.js"),
// which cannot resolve without a real directory to resolve against. Each
// module is therefore turned into a data: URL and every relative import is
// rewritten to point at it, deepest dependency first.
//
// data: URLs rather than blob: URLs, and srcdoc rather than src, because the
// preview iframe runs sandboxed WITHOUT allow-same-origin: it gets an opaque
// origin, and Chrome refuses to load a blob: URL there ("Not allowed to load
// local resource"). Granting allow-same-origin would fix that by making the
// frame same-origin with DevStation, which would let generated code: some of
// it written by the AI: read DevStation's localStorage, including AI provider
// API keys. Not worth it. data: URLs and srcdoc work under a full sandbox,
// verified in Chrome.
//
// This is why the generated app keeps a shallow, acyclic module graph: it can
// be linearised without a bundler.

export interface PreviewBundle {
  /** Full HTML document for the iframe's srcdoc attribute. */
  srcdoc: string;
  /** Kept for API symmetry; data: URLs need no cleanup. */
  revoke: () => void;
}

/** Tag for error reports posted out of the preview. */
export const PREVIEW_ERROR_TAG = "devstation-preview-error";

export interface PreviewError {
  kind: "error" | "unhandledrejection" | "module";
  message: string;
  source?: string;
  line?: number;
  stack?: string;
}

// Injected into every preview. Without it a failed module leaves a white
// frame and nothing else: no console the user can see, no signal the agent can
// act on, and "the preview is blank" as the only available bug report. This
// forwards anything that goes wrong to the host, which surfaces it in the UI
// and feeds it back into the next turn of the conversation.
// The preview frame has an opaque origin, so touching localStorage or
// sessionStorage throws a SecurityError and an app that keeps its state there
// (most do) dies before it renders. In the live sandbox the same app works,
// so the inline preview would show a broken app that is not broken. Each
// frame gets an in-memory stand-in instead: state lasts until the preview
// reloads, and nothing reaches DevStation's own storage.
const STORAGE_SHIM = `<script>
(function () {
  function memory() {
    var data = {};
    return {
      get length() { return Object.keys(data).length; },
      key: function (i) { var k = Object.keys(data); return i >= 0 && i < k.length ? k[i] : null; },
      getItem: function (k) { k = String(k); return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
      setItem: function (k, v) { data[String(k)] = String(v); },
      removeItem: function (k) { delete data[String(k)]; },
      clear: function () { data = {}; }
    };
  }
  ["localStorage", "sessionStorage"].forEach(function (name) {
    try { window[name].getItem("__devstation"); return; } catch (e) { /* opaque origin */ }
    try { Object.defineProperty(window, name, { value: memory(), configurable: true }); } catch (e) { /* left as is */ }
  });
})();
</script>`;

const ERROR_REPORTER = `<script>
(function () {
  var TAG = ${JSON.stringify("devstation-preview-error")};
  function send(payload) {
    try {
      parent.postMessage({ tag: TAG, error: payload }, "*");
    } catch {
      // Nowhere to report a reporting failure to: this runs inside the preview
      // iframe, and the only channel out is the one that just failed. Swallowed
      // deliberately rather than by omission.
    }
  }
  window.addEventListener("error", function (e) {
    // Failed module/script loads surface as an error event on the element.
    if (e.target && e.target !== window && (e.target.src || e.target.href)) {
      send({ kind: "module", message: "Failed to load " + (e.target.src || e.target.href) });
      return;
    }
    send({
      kind: "error",
      message: String(e.message || "Script error"),
      source: e.filename ? String(e.filename).slice(0, 120) : undefined,
      line: e.lineno,
      stack: e.error && e.error.stack ? String(e.error.stack).slice(0, 800) : undefined
    });
  }, true);
  window.addEventListener("unhandledrejection", function (e) {
    var r = e.reason;
    send({
      kind: "unhandledrejection",
      message: r && r.message ? String(r.message) : String(r),
      stack: r && r.stack ? String(r.stack).slice(0, 800) : undefined
    });
  });
  // Nothing mounted after load usually means the entry module threw before
  // render, which produces no error event of its own in some cases.
  window.addEventListener("load", function () {
    setTimeout(function () {
      var root = document.getElementById("root");
      if (root && root.childElementCount === 0 && document.body.innerText.trim() === "") {
        send({ kind: "module", message: "The app loaded but rendered nothing: the entry module probably threw before mounting." });
      }
    }, 2500);
  });
})();
</script>`;

/** Relative import specifiers in a module, e.g. "./contract.js". */
function relativeImports(source: string): string[] {
  const out = new Set<string>();
  // Covers `from "./x.js"`, `import "./x.js"` and `import("./x.js")`.
  for (const m of source.matchAll(/(?:from|import)\s*\(?\s*["'](\.\/[^"']+)["']/g)) {
    out.add(m[1]);
  }
  return [...out];
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

const ASSET_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  svg: "image/svg+xml",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  eot: "application/vnd.ms-fontobject",
  mp4: "video/mp4",
  webm: "video/webm",
  ogg: "audio/ogg",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  wasm: "application/wasm",
};

function assetType(name: string): string | null {
  return ASSET_TYPES[name.slice(name.lastIndexOf(".") + 1).toLowerCase()] ?? null;
}

/** A quoted or url(...) reference to a file with an asset's extension, such as
 *  "/assets/hero-abc.png" in a built bundle or url(./font.woff2?v=2) in CSS.
 *  A ?query or #hash is matched too, so it is dropped with the path: left on a
 *  data: URL it would corrupt the data. */
const ASSET_REF = new RegExp(
  `(["'\`(])((?:\\.{0,2}/)?(?:[\\w@.-]+/)*[\\w@.-]+\\.(?:${Object.keys(ASSET_TYPES).join("|")}))((?:[?#][^"'\`)\\s]*)?)(?=["'\`)])`,
  "gi",
);

/**
 * Build a runnable preview from a generated app's files.
 *
 * `files` is keyed by workspace path; only the app's own directory is used.
 * Throws if the module graph cannot be linearised (a cycle), rather than
 * silently producing a page that fails at runtime with an opaque error.
 */
export function buildPreview(
  files: Record<string, string>,
  dir = "app",
  /** Images, fonts and other files that are not text, as base64. */
  assets: Record<string, string> = {},
): PreviewBundle {
  const prefix = dir ? `${dir}/` : "";
  const own: Record<string, string> = {};
  for (const [path, content] of Object.entries(files)) {
    if (path.startsWith(prefix)) own[baseName(path)] = content;
  }

  // Images, fonts and icons become data: URLs too, for the reason modules do:
  // "/assets/hero-abc.png" in a srcdoc frame resolves against DevStation itself
  // and 404s, and the app shows a broken image.
  const assetUrls = new Map<string, string>();
  for (const [path, base64] of Object.entries(assets)) {
    const type = assetType(path);
    if (path.startsWith(prefix) && type) {
      assetUrls.set(baseName(path), `data:${type};base64,${base64}`);
    }
  }
  for (const [name, content] of Object.entries(own)) {
    const type = assetType(name);
    if (type && !assetUrls.has(name)) {
      assetUrls.set(name, `data:${type};charset=utf-8,${encodeURIComponent(content)}`);
    }
  }
  const withAssets = (source: string): string =>
    assetUrls.size === 0
      ? source
      : source.replace(ASSET_REF, (whole: string, open: string, path: string) => {
          const url = assetUrls.get(baseName(path));
          return url ? `${open}${url}` : whole;
        });

  const html = own["index.html"];
  if (!html) throw new Error(`No index.html found in "${dir}".`);

  const urlFor = new Map<string, string>();
  // encodeURIComponent rather than btoa: the generated sources contain
  // non-ASCII characters (em dashes in comments), which btoa cannot encode.
  const moduleUrl = (content: string) =>
    `data:text/javascript;charset=utf-8,${encodeURIComponent(content)}`;
  const revoke = () => {};

  {
    const modules = Object.keys(own).filter((n) => n.endsWith(".js"));
    const linked = linkModules(own, modules, withAssets, moduleUrl);
    // Built apps that load code on demand (Vite chunks) import each other both
    // ways, which data: URLs alone cannot express. Then every module gets a
    // name in an import map instead, and imports go through the names.
    const mapped = linked ? null : mapModules(own, modules, withAssets, moduleUrl);
    if (linked) for (const [k, v] of linked) urlFor.set(k, v);

    // Rewrite every src/href that names one of our own files.
    //
    // This is attribute-driven rather than markup-matching on purpose. The
    // earlier version required exactly `href="./styles.css"`, and the model
    // rewrites index.html freely: `href="styles.css"`, single quotes, a
    // different attribute order all failed to match. An unrewritten relative
    // URL then resolves against the PARENT page (a srcdoc iframe inherits the
    // host's base URL), 404s, and the app renders blank with no clue why.
    let page = withAssets(html);
    const resolveLocal = (raw: string): string | null => {
      const name = baseName(raw.trim().replace(/^\.\//, "").split(/[?#]/)[0]);
      return own[name] !== undefined ? name : null;
    };

    // Stylesheets are inlined: one fewer request, no flash of unstyled content.
    // A build's preload hints for its own modules are dropped: the modules
    // are already on the page.
    const inlined = new Set<string>();
    page = page.replace(/<link\b[^>]*>/gi, (tag) => {
      const href = /href\s*=\s*(["'])([^"']+)\1/i.exec(tag)?.[2];
      if (!href) return tag;
      const name = resolveLocal(href);
      if (name?.endsWith(".js") && /rel\s*=\s*["']?modulepreload/i.test(tag)) return "";
      if (!name || !name.endsWith(".css")) return tag;
      inlined.add(name);
      return `<style>\n${withAssets(own[name])}\n</style>`;
    });

    // Scripts point at the module's data: URL, or import it by its mapped name.
    page = page.replace(/<script\b[^>]*>/gi, (tag) => {
      const m = /src\s*=\s*(["'])([^"']+)\1/i.exec(tag);
      if (!m) return tag;
      const name = resolveLocal(m[2]);
      if (name && mapped?.has(name)) {
        return `<script type="module">import ${JSON.stringify(mappedName(name))};`;
      }
      const target = name ? urlFor.get(name) : undefined;
      return target ? tag.replace(m[0], `src="${target}"`) : tag;
    });

    // Stylesheets a module loads later (a Vite chunk's CSS) are fetched by
    // path, which a srcdoc frame cannot resolve: put them on the page now.
    const later = Object.keys(own).filter(
      (n) => n.endsWith(".css") && !inlined.has(n) && modules.some((m) => own[m].includes(n)),
    );
    if (later.length > 0) {
      const styles = later.map((n) => `<style>\n${withAssets(own[n])}\n</style>`).join("\n");
      page = /<\/head>/i.test(page)
        ? page.replace(/<\/head>/i, `${styles}\n</head>`)
        : `${styles}\n${page}`;
    }

    if (mapped) page = withImportMap(page, mapped);

    // Anything still pointing at a file we hold would 404 against the host
    // page. Fail loudly here rather than shipping a blank preview.
    const leftover = [...page.matchAll(/(?:src|href)\s*=\s*(["'])([^"']+)\1/gi)]
      .map((m) => m[2])
      .filter((v) => !/^(https?:|data:|blob:|#|\/\/)/i.test(v))
      .filter((v) => resolveLocal(v) !== null);
    if (leftover.length > 0) {
      throw new Error(
        `Could not rewrite these references for the preview: ${[...new Set(leftover)].join(", ")}.`,
      );
    }

    // Storage stand-in and error reporter first, ahead of any script of the
    // app's own, so the app finds storage and its failures are caught.
    const shims = `${STORAGE_SHIM}\n${ERROR_REPORTER}\n${preloadShim(Object.keys(own))}`;
    const head = /<head\b[^>]*>/i.exec(page);
    page = head
      ? `${page.slice(0, head.index + head[0].length)}\n${shims}${page.slice(head.index + head[0].length)}`
      : `${shims}\n${page}`;

    return { srcdoc: page, revoke };
  }
}

const MAPPED_PREFIX = "@devstation-preview/";
const mappedName = (name: string) => `${MAPPED_PREFIX}${name}`;

/** Each module as a data: URL with its imports already pointing at data:
 *  URLs, deepest dependency first. Null when the graph has a cycle. */
function linkModules(
  own: Record<string, string>,
  modules: string[],
  withAssets: (s: string) => string,
  moduleUrl: (s: string) => string,
): Map<string, string> | null {
  const urlFor = new Map<string, string>();
  let remaining = [...modules];
  while (remaining.length > 0) {
    const next: string[] = [];
    for (const name of remaining) {
      const deps = relativeImports(own[name]).map(baseName);
      if (deps.some((d) => own[d] !== undefined && !urlFor.has(d))) {
        next.push(name); // a dependency is not ready yet
        continue;
      }
      urlFor.set(
        name,
        moduleUrl(rewriteImports(withAssets(own[name]), own[name], (b) => urlFor.get(b))),
      );
    }
    if (next.length === remaining.length) return null; // nothing resolved: a cycle
    remaining = next;
  }
  return urlFor;
}

/** Each module as a data: URL whose imports of the app's own files go through
 *  names an import map resolves, so modules may import each other both ways. */
function mapModules(
  own: Record<string, string>,
  modules: string[],
  withAssets: (s: string) => string,
  moduleUrl: (s: string) => string,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const name of modules) {
    const source = rewriteImports(withAssets(own[name]), own[name], (b) =>
      own[b] !== undefined && b.endsWith(".js") ? mappedName(b) : undefined,
    );
    out.set(name, moduleUrl(source));
  }
  return out;
}

/** `source` with each relative import found in `original` replaced. */
function rewriteImports(
  source: string,
  original: string,
  target: (base: string) => string | undefined,
): string {
  for (const spec of relativeImports(original)) {
    const to = target(baseName(spec));
    if (to) source = source.split(`"${spec}"`).join(`"${to}"`).split(`'${spec}'`).join(`'${to}'`);
  }
  return source;
}

/** The page with the app's modules added to its import map (made if absent).
 *  A document takes one import map before its first module, so an app's own
 *  map is extended rather than joined by a second. */
function withImportMap(page: string, mapped: Map<string, string>): string {
  const imports: Record<string, string> = {};
  for (const [name, url] of mapped) imports[mappedName(name)] = url;
  const existing = /<script\b[^>]*type\s*=\s*["']importmap["'][^>]*>([\s\S]*?)<\/script>/i.exec(
    page,
  );
  if (existing) {
    let map: { imports?: Record<string, string> } = {};
    try {
      map = JSON.parse(existing[1]) as typeof map;
    } catch {
      map = {};
    }
    const merged = JSON.stringify({ ...map, imports: { ...(map.imports ?? {}), ...imports } });
    return (
      page.slice(0, existing.index) +
      `<script type="importmap">${merged}</script>` +
      page.slice(existing.index + existing[0].length)
    );
  }
  const tag = `<script type="importmap">${JSON.stringify({ imports })}</script>`;
  const head = /<head\b[^>]*>/i.exec(page);
  return head
    ? `${page.slice(0, head.index + head[0].length)}\n${tag}${page.slice(head.index + head[0].length)}`
    : `${tag}\n${page}`;
}

/** A built app's loader (Vite's preload) adds <link> tags for the files a
 *  lazy chunk needs, by path, and waits for them. The page already holds
 *  those files, and a path cannot load in a srcdoc frame, so such a link is
 *  answered at once instead of being added. */
function preloadShim(names: string[]): string {
  const list = JSON.stringify(names).replace(/</g, "\\u003c");
  return `<script>
(function () {
  var own = ${list};
  var add = Node.prototype.appendChild;
  Node.prototype.appendChild = function (el) {
    if (el && el.tagName === "LINK") {
      var name = String(el.getAttribute("href") || "").split(/[?#]/)[0].split("/").pop();
      if (own.indexOf(name) >= 0) {
        setTimeout(function () { el.dispatchEvent(new Event("load")); }, 0);
        return el;
      }
    }
    return add.call(this, el);
  };
  window.addEventListener("vite:preloadError", function (e) { e.preventDefault(); });
})();
</script>`;
}
