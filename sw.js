// オフラインで使うための仕組み（Service Worker）。
// アプリの全ファイルを端末に保存し、通信がなくても開けるようにする。
// ファイルを更新したら VERSION を上げる（上げると、次に開いたときに新しいファイルに入れ替わる）
// 読み方：通信できるときはいつも最新のファイルを取りに行き（取れたら保存し直す）、通信できないときだけ保存したファイルを使う。
//   （以前は保存を先に使っていたため、古いファイルと新しいファイルが混ざって画面が出なくなることがあった）
const VERSION = "v30";
const FILES = [
  "./", "index.html", "manifest.webmanifest", "css/app.css",
  "js/main.js", "js/model.js", "js/view3d.js", "vendor/three.bundle.js", "js/figs.js", "js/explain.js", "js/glossary.js", "js/worker.js",
  "js/engine/steel.js", "js/engine/fromxml.js", "js/engine/xml.js", "js/engine/expr.js", "js/engine/javafmt.js",
  "data/sections.json", "data/template.xml",
  "icons/icon-192.png", "icons/icon-512.png", "icons/icon-180.png", "icons/icon-maskable.png",
];
self.addEventListener("install", (e) => {
  // cache: "reload"：ブラウザの一時保存（HTTP キャッシュ）を通さず、必ずサーバーから取る
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: "no-cache" })
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match("index.html")))
  );
});
