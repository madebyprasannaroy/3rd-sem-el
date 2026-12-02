// LabelLens India Edition — Offline Service Worker
// Caches self-hosted RapidOCR ONNX models, ORT WASM runtimes, manifest, icon, and visited pages
// so offline inspector workflows work reliably even on cold page loads.

const CACHE_NAME = "labellens-offline-v7";

const SESSION_CACHE="labellens-session-v1";
async function activeOwner(){const cache=await caches.open(SESSION_CACHE);const record=await cache.match(new URL("/__ll_account",self.location.origin).href);return record?(await record.json()).ownerId:null;}
self.addEventListener("message",event=>{if(event.data?.type!=="LL_ACCOUNT")return;event.waitUntil((async()=>{const previous=await activeOwner();const next=typeof event.data.ownerId==="string"?event.data.ownerId:null;if(previous!==next){for(const key of await caches.keys())if(key.startsWith("labellens-pages-"))await caches.delete(key);}const cache=await caches.open(SESSION_CACHE);await cache.put(new URL("/__ll_account",self.location.origin).href,new Response(JSON.stringify({ownerId:next}),{headers:{"content-type":"application/json"}}));})());});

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
          .filter((key) => key.startsWith("labellens-offline-") && key !== CACHE_NAME)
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

  // Network-first (with cache fallback for offline) on Next.js static bundles in dev/localhost
  // so git pulls / HMR never hydrate new SSR HTML with stale cached dev chunks.
  if (url.pathname.startsWith("/_next/static/")) {
    const isDevHost =
      self.location.hostname === "localhost" ||
      self.location.hostname === "127.0.0.1" ||
      self.location.hostname === "0.0.0.0";
    if (isDevHost) {
      event.respondWith(
        fetch(request)
          .then((res) => {
            if (res && res.ok && !res.redirected) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
            }
            return res;
          })
          .catch(() => caches.match(request))
      );
      return;
    }
  }

  // Cache-first for local RapidOCR ONNX models, ORT WASM, manifest, icon, and immutable prod Next static bundles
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

  // Account-bound navigation snapshots preserve offline capture without sharing
  // authenticated HTML between device accounts. API responses are never cached.
  if(request.mode==="navigate")event.respondWith((async()=>{
    const owner=await activeOwner();const name=owner?`labellens-pages-${owner}`:"labellens-pages-public";const cache=await caches.open(name);
    try{const response=await fetch(request);if(response.ok&&!response.redirected&&(owner||url.pathname==="/login"))await cache.put(request,response.clone());return response;}
    catch{const exact=await cache.match(request);if(exact)return exact;if(owner)return (await cache.match("/scan/new"))||(await cache.match("/inspector"))||(await cache.match("/consumer"))||Response.error();return Response.error();}
  })());
});
