// LabelLens India Edition — Offline Service Worker
// Caches self-hosted RapidOCR ONNX models, ORT WASM runtimes, manifest, icon, and visited pages
// so offline inspector workflows work reliably even on cold page loads.

const CACHE_NAME = "labellens-offline-v5";

const PRECACHE_ASSETS = [
  "/manifest.json",
  "/icon.png",
  "/rapidocr/ch_PP-OCRv4_det_infer.onnx",
  "/rapidocr/ch_ppocr_mobile_v2.0_cls_infer.onnx",
  "/rapidocr/en_PP-OCRv4_rec_infer.onnx",
  "/rapidocr/en_dict.txt",
  "/ort/ort.all.min.mjs",
  "/ort/ort-wasm-simd-threaded.mjs",
  "/ort/ort-wasm-simd-threaded.wasm",
  "/ort/ort-wasm-simd-threaded.jsep.mjs",
  "/ort/ort-wasm-simd-threaded.jsep.wasm",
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

  // Cache-first for local RapidOCR ONNX models, ORT WASM, manifest, icon, and immutable Next static bundles
  if (
    url.pathname.startsWith("/rapidocr/") ||
    url.pathname.startsWith("/ort/") ||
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
