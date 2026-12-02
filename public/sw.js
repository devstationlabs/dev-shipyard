// DevStation service worker. It exists to make the app installable ("Add to
// Home Screen") and to keep the hashed build files a page needs on hand.
//
// What it caches, and nothing else:
//  - /_ds/* only: Vite's content-hashed build files, which never change
//    under the same name. Successful same-origin responses only; an error,
//    a redirect or an opaque response is never stored.
//  - One cache per build. The page registers /sw.js?v=<build id>, so a new
//    deploy installs a new worker. Activating it keeps this build's cache and
//    the one before it, and deletes the rest: a tab opened before the deploy
//    still asks for the previous build's chunks (which the new deploy no
//    longer has), and finds them here instead of failing to load a page.
//    Older builds' files do not pile up.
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
      .then((keys) => {
        // caches.keys() lists caches in the order they were made, so the last
        // other build's cache is the build just before this one.
        const builds = keys.filter((k) => k.startsWith(PREFIX) && k !== ASSETS);
        const previous = builds[builds.length - 1];
        // Everything else goes: older builds, and the shell/asset caches of
        // the worker before this scheme ("devstation-v2-...").
        return Promise.all(
          keys.filter((k) => k !== ASSETS && k !== previous).map((k) => caches.delete(k)),
        );
      })
      .then(() => self.clients.claim()),
  );
});

function isHashedAsset(url) {
  return url.origin === self.location.origin && url.pathname.startsWith("/_ds/");
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (!isHashedAsset(url)) return; // the network, untouched

  // Any kept build's copy will do (the name is a hash of the content); a
  // miss is fetched, and kept under this build.
  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request).then((resp) => {
          if (resp.status === 200 && !resp.redirected && !resp.type.startsWith("opaque")) {
            const copy = resp.clone();
            caches
              .open(ASSETS)
              .then((cache) => cache.put(request, copy))
              .catch(() => undefined);
          }
          return resp;
        }),
    ),
  );
});
