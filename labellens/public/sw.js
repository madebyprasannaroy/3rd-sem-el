// LabelLens India Edition — Offline Service Worker
// Caches local Tesseract worker, WASM cores, traineddata, manifest, icon, and visited pages
// so offline inspector workflows work reliably even on cold page loads.

const CACHE_NAME = "labellens-offline-v4";

const PRECACHE_ASSETS = [
  "/manifest.json",
  "/icon.png",
  "/ocr-models/det.onnx",
  "/ocr-models/rec.onnx",
  "/ocr-models/dict.txt",
  "/ort/ort.all.min.mjs",
  "/ort/ort-wasm-simd-threaded.mjs",
  "/ort/ort-wasm-simd-threaded.wasm",
  "/ort/ort-wasm-simd-threaded.jsep.mjs",
  "/ort/ort-wasm-simd-threaded.jsep.wasm",
  "/tesseract/worker.min.js",
  "/tesseract/tesseract-core-simd.wasm.js",
  "/tesseract/tesseract-core-simd.wasm",
  "/tesseract/tesseract-core.wasm.js",
  "/tesseract/tesseract-core.wasm",
  "/tesseract/tesseract-core-simd-lstm.wasm.js",
  "/tesseract/tesseract-core-simd-lstm.wasm",
  "/tesseract/tesseract-core-lstm.wasm.js",
  "/tesseract/tesseract-core-lstm.wasm",
  "/tessdata/eng.traineddata.gz",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(
        PRECACHE_ASSETS.map((url) =>
          fetch(url, { cache: "no-store" })
            .then((res) => {
              if (res && res.ok && !res.redirected) {
                return cache.put(url, res);
              }
            })
            .catch(() => {})
        )
      )
    )
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  // Cache-first for local ONNX models, ORT WASM, Tesseract assets, tessdata, manifest, icon, and immutable Next static bundles
  if (
    url.pathname.startsWith("/ocr-models/") ||
    url.pathname.startsWith("/ort/") ||
    url.pathname.startsWith("/tesseract/") ||
    url.pathname.startsWith("/tessdata/") ||
    url.pathname.startsWith("/_next/static/") ||
    url.pathname === "/manifest.json" ||
    url.pathname === "/icon.png"
  ) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((res) => {
            if (res && res.ok && !res.redirected) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
            }
            return res;
          })
      )
    );
    return;
  }

  // Network-first with dynamic page caching & offline fallback for app navigations
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res && res.ok && !res.redirected) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return res;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) return cached;
          return (
            (await caches.match("/scan/new")) ||
            (await caches.match("/inspector")) ||
            (await caches.match("/consumer")) ||
            Response.error()
          );
        })
    );
  }
});
