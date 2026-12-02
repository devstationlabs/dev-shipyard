// DevStation service worker. It exists to make the app installable ("Add to
// Home Screen") and to keep the hashed build files a page needs on hand.
//
// What it caches, and nothing else:
//  - /assets/* only: Vite's content-hashed build files, which never change
//    under the same name. Successful same-origin responses only; an error,
//    a redirect or an opaque response is never stored.
//  - One cache per build. The page registers /sw.js?v=<build id>, so a new
//    deploy installs a new worker, and activating it deletes every older
//    cache: files from previous builds do not pile up.
//
// Never cached: pages (HTML), /api/*, anything cross-origin (RPC, explorer,
// AI), unhashed files (icons, manifest, sw.js itself). Those always go to the
// network, so a deploy is seen at once and live data is always fresh.

const BUILD = new URL(self.location.href).searchParams.get("v") || "dev";
const PREFIX = "devstation-assets-";
const ASSETS = `${PREFIX}${BUILD}`;

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      // Every cache that is not this build's: older builds, and the
      // shell/asset caches of the previous worker ("devstation-v2-...").
      .then((keys) => Promise.all(keys.filter((k) => k !== ASSETS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function isHashedAsset(url) {
  return url.origin === self.location.origin && url.pathname.startsWith("/assets/");
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (!isHashedAsset(url)) return; // the network, untouched

  event.respondWith(
    caches.open(ASSETS).then((cache) =>
      cache.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((resp) => {
            if (resp.status === 200 && !resp.redirected && !resp.type.startsWith("opaque")) {
              cache.put(request, resp.clone()).catch(() => undefined);
            }
            return resp;
          }),
      ),
    ),
  );
});
