/* ファイル工房 オフライン用キャッシュ */
const CACHE = "pdfkit-v3-2026-12-21-navi";
const ASSETS = [
  "./", "./index.html", "./style.css", "./js/app.js",
  "./vendor/pdf-lib.min.js", "./vendor/jszip.min.js",
  "./vendor/pdf.min.mjs", "./vendor/pdf.worker.min.mjs",
  "./manifest.webmanifest", "./icon.svg",
  "./advanced.html", "./workflow.html", "./pdf-extract.html",
  "https://raw.githubusercontent.com/TT-sensei/navi-character-/main/assets/web/characters/kai/expressions/01-normal-smile.webp",
  "https://raw.githubusercontent.com/TT-sensei/navi-character-/main/assets/web/characters/kai/expressions/07-encouraging.webp",
];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) =>
    Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
  ).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((cached) => {
      const network = fetch(e.request).then((res) => {
        if (res.ok && (new URL(e.request.url).origin === location.origin || e.request.url.includes("navi-character-"))) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
