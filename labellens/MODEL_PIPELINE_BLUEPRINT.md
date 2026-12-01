# LabelLens AI/ML, OCR, Barcode/QR & Network Pipeline Blueprint

**Forensic Read-Only Diagnostic & Ground-Truth Architecture Dump**  
**Workspace Root:** `c:\Users\Prem Pratham\3rd-sem-el\labellens`  
**Git Repository Root:** `c:\Users\Prem Pratham\3rd-sem-el`  
**Verification Status:** `tsc --noEmit` (0 errors) • `vitest run` (5 test files, 32/32 tests passed) • Live Gemini SDK probe executed against `.env.local`

---

## 1. Workspace & Git State Snapshot

### 1.1 `git log -n 8 --stat`

```text
commit c570054942ee611e3b18891b35b663e2378c4af9
Author: prempratham <prempratham00@gmail.com>
Date:   Fri Nov 27 15:23:25 2026 +0530

    feat: add seamless auto-offline OCR, Legal Metrology rules, and isolated role portals

 labellens/package-lock.json                        | 122 ++++
 labellens/package.json                             |   1 +
 labellens/public/tessdata/eng.traineddata.gz       | Bin 0 -> 2952873 bytes
 labellens/public/tesseract/tesseract-core-simd.wasm.js | 281 ++++++++
 labellens/public/tesseract/tesseract-core.wasm.js  | 281 ++++++++
 labellens/public/tesseract/worker.min.js           |   3 +
 labellens/scripts/setup-tesseract-local.ts         |  80 +++
 labellens/src/app/api/extract-direct/route.ts      |  62 +-
 labellens/src/app/capture/page.tsx                 |  21 +-
 labellens/src/app/consumer/page.tsx                |  28 +
 labellens/src/app/dashboard/page.tsx               |  85 +--
 labellens/src/app/inspector/page.tsx               |  28 +
 labellens/src/app/login/page.tsx                   |   5 +-
 labellens/src/app/manufacturer/page.tsx            |  28 +
 labellens/src/app/scan/[id]/page.tsx               |  15 +-
 labellens/src/app/scan/new/page.tsx                | 601 +-----------------
 labellens/src/components/ScanView.tsx              |   2 +
 labellens/src/components/dashboard/CustomerDashboard.tsx | 132 +++-
 labellens/src/components/dashboard/InspectorDashboard.tsx | 124 +++-
 labellens/src/components/dashboard/ManufacturerDashboard.tsx | 85 ++-
 labellens/src/components/layout/PortalShell.tsx    |  34 +
 labellens/src/components/scan/EnhancedScanView.tsx | 365 +++++++++--
 labellens/src/components/scan/LegalMetrologyPanel.tsx | 252 ++++++++
 labellens/src/components/scan/NewScanClient.tsx    | 706 +++++++++++++++++++++
 labellens/src/components/ui/ConnectivityPill.tsx   |  76 +++
 labellens/src/components/ui/DemoRoleSwitcher.tsx   |  10 +-
 labellens/src/components/ui/Navbar.tsx             |  27 +-
 labellens/src/components/ui/OfflineSyncBanner.tsx  | 141 ++++
 labellens/src/core/roleView.test.ts                |  82 +++
 labellens/src/core/roleView.ts                     | 237 +++++++
 labellens/src/core/rules/legalMetrologyOffline.test.ts | 65 ++
 labellens/src/core/rules/legalMetrologyOffline.ts  | 557 ++++++++++++++++
 labellens/src/lib/network/inspectionTransport.ts   | 246 +++++++
 labellens/src/lib/offline/offlineInspectionStore.ts | 285 +++++++++
 labellens/src/lib/offline/tesseractOffline.test.ts |  76 +++
 labellens/src/lib/offline/tesseractOffline.ts      | 604 ++++++++++++++++++
 labellens/src/lib/portalData.ts                    |  58 ++
 37 files changed, 5007 insertions(+), 798 deletions(-)

commit 9f5fc469c006a59f0191532a1887c8db64989e13
Author: prempratham <prempratham00@gmail.com>
Date:   Mon Nov 2 15:17:11 2026 +0530

    feat: check presence of statutory batch number without regex matching and flag missing batch as invalid

 labellens/src/components/scan/AntiCounterfeitShield.tsx | 26 +++++-----
 labellens/src/core/antiCounterfeit.test.ts         | 36 ++++++++++----
 labellens/src/core/antiCounterfeit.ts              | 55 +++++++++-------------
 3 files changed, 63 insertions(+), 54 deletions(-)

commit adf26895331bd25b386141ae06f39b74eb2ce4f0
Author: prempratham <prempratham00@gmail.com>
Date:   Mon Nov 2 14:44:48 2026 +0530

    fix: auto-bind OCR barcode, batch code, and FSSAI to anti-counterfeit checks and restore master SKU list

 labellens/src/app/api/extract-direct/route.ts      |  15 +-
 labellens/src/app/api/manufacturer/templates/route.ts | 5 -
 labellens/src/app/api/scans/[id]/anti-counterfeit/route.ts | 74 ++++++----
 labellens/src/components/dashboard/StateAllocationManager.tsx | 38 ++++--
 labellens/src/components/scan/AntiCounterfeitShield.tsx | 152 +++++++++++++++++++++
 labellens/src/core/antiCounterfeit.test.ts         |  25 ++++
 labellens/src/core/antiCounterfeit.ts              | 150 ++++++++++++++++----
 labellens/src/core/geminiExtractor.ts              |   3 +-
 8 files changed, 393 insertions(+), 69 deletions(-)

commit b231d90a4f733686dff4a0d7eb1b9e5ea0cb7187
Author: prempratham <prempratham00@gmail.com>
Date:   Mon Nov 2 14:08:12 2026 +0530

    feat: use live verified gemini-3.5-flash-lite and gemini-3.1-flash-lite models for active free tier API key

 labellens/src/core/geminiExtractor.ts | 10 +++++-----
 1 file changed, 5 insertions(+), 5 deletions(-)

commit e62676642bdd04ad5e488083121c5e6a9fb24dd4
Author: prempratham <prempratham00@gmail.com>
Date:   Mon Nov 2 13:45:52 2026 +0530

    feat: prioritize gemini-1.5-flash for Google AI Studio Free Tier API keys with automatic flash-8b and pro fallback

 labellens/src/core/geminiExtractor.ts | 12 ++++++++----
 1 file changed, 8 insertions(+), 4 deletions(-)

commit 590b20f5f49a405e658984f342e88e38ee9354fb
Author: prempratham <prempratham00@gmail.com>
Date:   Mon Nov 2 13:38:19 2026 +0530

    fix: replace non-existent gemini-3.8 model names with valid Gemini Vision models (2.5-flash, 2.0-flash, 1.5-flash, 2.5-pro, 1.5-pro)

 labellens/src/core/geminiExtractor.ts | 12 ++++++++++--
 1 file changed, 10 insertions(+), 2 deletions(-)

commit 58bacc73f7515cb638aec84209233ef130583d49
Author: prempratham <prempratham00@gmail.com>
Date:   Mon Nov 2 10:26:01 2026 +0530

    feat: remove NutriChoice Digestive master SKU template across codebase and test suite

 labellens/db/migrations/anti_counterfeit.sql       | 21 ---------
 labellens/src/app/api/manufacturer/templates/route.ts | 4 +-
 labellens/src/app/scan/new/page.tsx                |  2 +-
 labellens/src/components/dashboard/StateAllocationManager.tsx | 4 +-
 labellens/src/core/antiCounterfeit.test.ts         | 55 ++++++++++------------
 labellens/src/core/antiCounterfeit.ts              | 23 ---------
 labellens/supabase/migrations/0002_anti_counterfeit.sql | 21 ---------
 7 files changed, 31 insertions(+), 99 deletions(-)

commit 425296beee0a51330306628b56a92706fe0ab649
Author: prempratham <prempratham00@gmail.com>
Date:   Mon Nov 2 10:18:54 2026 +0530

    fix: always merge custom SKUs with built-in golden master templates in API and UI

 labellens/src/app/api/manufacturer/templates/route.ts | 27 +++++++++++++---------
 labellens/src/components/dashboard/StateAllocationManager.tsx | 16 +++++++++----
 2 files changed, 28 insertions(+), 15 deletions(-)
```

### 1.2 `git status` & `git diff --stat` (Uncommitted Working Tree State)

`git status` shows **58 modified/deleted tracked entries** and **13 untracked files** (`4354 insertions(+), 2485 deletions(-)` across `58 files changed`):

- **Modified tracked files (52):** `.env.example`, `package.json`, `scripts/setup-tesseract-local.ts`, `src/app/api/extract-direct/route.ts`, `src/app/api/manufacturer/templates/route.ts`, `src/app/api/rulesets/route.ts`, `src/app/api/scans/[id]/anti-counterfeit/route.ts`, `src/app/api/scans/[id]/chat/route.ts`, `src/app/api/scans/[id]/compare/route.ts`, `src/app/api/scans/[id]/extract/route.ts`, `src/app/api/scans/[id]/fields/[fid]/route.ts`, `src/app/api/scans/[id]/images/route.ts`, `src/app/api/scans/route.ts`, `src/app/capture/page.tsx`, `src/app/globals.css`, `src/app/layout.tsx`, `src/app/login/page.tsx`, `src/app/scan/[id]/page.tsx`, `src/components/LiveScanList.tsx`, `src/components/dashboard/CustomerChatDrawer.tsx`, `src/components/dashboard/CustomerDashboard.tsx`, `src/components/dashboard/InspectorDashboard.tsx`, `src/components/dashboard/InternationalComparison.tsx`, `src/components/dashboard/ManufacturerDashboard.tsx`, `src/components/dashboard/StateAllocationManager.tsx`, `src/components/layout/PortalShell.tsx`, `src/components/scan/AntiCounterfeitShield.tsx`, `src/components/scan/EnhancedScanView.tsx`, `src/components/scan/NewScanClient.tsx`, `src/components/ui/ConnectivityPill.tsx`, `src/components/ui/DemoRoleSwitcher.tsx`, `src/components/ui/Navbar.tsx`, `src/components/ui/OfflineSyncBanner.tsx`, `src/core/antiCounterfeit.test.ts`, `src/core/antiCounterfeit.ts`, `src/core/core.test.ts`, `src/core/geminiExtractor.ts`, `src/core/roleView.ts`, `src/core/rules/legalMetrologyOffline.test.ts`, `src/core/rules/legalMetrologyOffline.ts`, `src/core/uploadValidation.ts`, `src/lib/auth.ts`, `src/lib/network/inspectionTransport.ts`, `src/lib/offline/offlineInspectionStore.ts`, `src/lib/offline/tesseractOffline.test.ts`, `src/lib/offline/tesseractOffline.ts`, `src/lib/portalData.ts`, `src/lib/scanStorage.ts`, `src/lib/supabaseServer.ts`, `src/middleware.ts`, `tests/e2e/live-sync.spec.ts`.
- **Deleted tracked files (6):** `apps/web/app/capture/page.tsx`, `apps/web/components/shaders/ConstellationScene.tsx`, `db/migrations/anti_counterfeit.sql`, `src/components/SignOut.tsx`, `src/components/shaders/ConstellationScene.tsx`, `src/core/anti-counterfeit/index.ts`, `src/core/stubExtractor.ts` (7 deleted entries in `git status`).
- **Untracked files (in `labellens/` + parent):** `../labellens.zip`, `AUDIT_REPORT.md`, `public/icon.png`, `public/sw.js`, `public/tesseract/tesseract-core-lstm.wasm`, `public/tesseract/tesseract-core-lstm.wasm.js`, `public/tesseract/tesseract-core-simd-lstm.wasm`, `public/tesseract/tesseract-core-simd-lstm.wasm.js`, `public/tesseract/tesseract-core-simd.wasm`, `public/tesseract/tesseract-core.wasm`, `src/app/api/scans/[id]/fields/route.ts`, `src/components/ui/ServiceWorkerRegister.tsx`, `supabase/migrations/0003_security_and_full_pack.sql`.

**Critical observation from uncommitted diff:** Despite commit `b231d90` previously switching `geminiExtractor.ts` to `gemini-3.5-flash-lite` first, the uncommitted working tree changes in `src/core/geminiExtractor.ts:348` re-inserted `"gemini-3.8-flash"` at index 0 of `candidateModels` (and `"gemini-3-flash-preview"` at index 1), ahead of `gemini-3.5-flash-lite` and `gemini-3.1-flash-lite`.

### 1.3 Pipeline File Inventory

| Layer | File Path | Role in Pipeline |
| :--- | :--- | :--- |
| **UI Capture & Routing** | `src/app/scan/new/page.tsx` | Server page checking `getSession()` (`lines 7-20`), renders `NewScanClient` |
| | `src/app/capture/page.tsx` | Redirects `/capture` -> `/scan/new` (`lines 1-5`) |
| | `src/components/scan/NewScanClient.tsx` | Multi-panel/quick file selection, base64 encoding, online/offline dispatch, IndexedDB/localStorage save |
| | `src/components/ui/Navbar.tsx` | Renders `<ConnectivityPill />` (`line 94`) and scan link |
| | `src/components/ui/ConnectivityPill.tsx` | Subscribes to `inspectionTransport.ts` and shows Online / Auto-Offline / Checking pill |
| | `src/components/ui/OfflineSyncBanner.tsx` | Displays pending unsynced offline scans and POSTs `offlineSync: true` to `/api/extract-direct` |
| | `src/components/ui/ServiceWorkerRegister.tsx` | Registers `/sw.js` (`lines 5-14`), mounted in `src/app/layout.tsx:38` |
| **Network Router** | `src/lib/network/inspectionTransport.ts` | `probeConnectivity()` (`HEAD /api/extract-direct`), `transportFetch()`, `OfflineFallbackError` |
| **Server Preprocessing & API** | `next.config.mjs` | Marks `sharp` in `serverComponentsExternalPackages` (`line 3`) |
| | `src/core/uploadValidation.ts` | `MAX_UPLOAD_BYTES` (8 MB), `ALLOWED_MIME`, `PANELS`, `normalizePanelForDb`, `validateUpload`, `looksLikeImage` |
| | `src/app/api/extract-direct/route.ts` | Primary extraction + offline sync + `sharp` optimization + Supabase persistence endpoint |
| | `src/app/api/scans/[id]/extract/route.ts` | Secondary extraction endpoint (downloads from Supabase Storage -> `extractWithGemini`, currently uncalled) |
| | `src/app/api/scans/route.ts` | Legacy scan creation (`POST /api/scans`) |
| | `src/app/api/scans/[id]/images/route.ts` | Legacy single-image upload + `sharp` optimization (`POST /api/scans/:id/images`) |
| | `src/app/api/scans/[id]/fields/route.ts` | `GET` extracted fields for a scan |
| | `src/app/api/scans/[id]/fields/[fid]/route.ts` | `PATCH` field value correction + `field_edits` / `audit_events` |
| | `src/app/api/scans/[id]/anti-counterfeit/route.ts` | `GET`/`POST` anti-counterfeit re-evaluation & `counterfeit_detection_logs` persistence |
| | `src/app/api/scans/[id]/compare/route.ts` | `POST` Open Food Facts lookup by `barcode` or `brand + product_name` |
| | `src/app/api/scans/[id]/chat/route.ts` | `POST` Gemini-grounded consumer chat with deterministic fallback |
| | `src/app/api/manufacturer/templates/route.ts` | `GET`/`POST` `product_master_templates` merged with `DEFAULT_MASTER_TEMPLATES` |
| | `src/app/api/rulesets/route.ts` | `GET`/`POST` `compliance_rulesets` with `INSPECTOR_STEPUP_PASSWORD` |
| | `src/app/api/audit/route.ts` | `GET` `audit_events` for inspectors |
| **Online AI Extraction** | `src/core/geminiExtractor.ts` | `@google/genai` client, `SYSTEM_INSTRUCTION`, `candidateModels`, retry loop, Zod validation & normalizer |
| **Offline OCR & Storage** | `src/lib/offline/tesseractOffline.ts` | Canvas preprocessing, WASM SIMD/non-SIMD worker, rotation probe, regex parser, bbox matching |
| | `src/lib/offline/offlineInspectionStore.ts` | IndexedDB `labellens_offline_inspections` (v2) CRUD + photo blobs + `sync_queue` |
| | `src/lib/scanStorage.ts` | IndexedDB `labellens_db` (v1) photo offload + `localStorage` pruning (`labellens_scan_*`) |
| | `scripts/setup-tesseract-local.ts` | Copies worker, WASM cores, and `eng.traineddata.gz` into `public/` |
| | `public/sw.js` | Offline service worker precaching Tesseract assets and app pages |
| | `public/tesseract/*` & `public/tessdata/*` | Local worker, 8 WASM/JS cores, and `eng.traineddata.gz` |
| **Rules & Anti-Counterfeit** | `src/core/antiCounterfeit.ts` | `evaluateAntiCounterfeit`, `verifyBarcode`, `verifyFssaiLicense`, `verifyBatchNumber`, `verifyGeoRouting`, `verifyBrandName`, `verifyGoldenFields` |
| | `src/core/rules/legalMetrologyOffline.ts` | `runLegalMetrologyChecks` (8 deterministic Legal Metrology PC Rules 2011 checks) |
| | `src/core/roleView.ts` | Role portal paths, capability flags, `filterScansForRole`, `projectScanFieldsForRole` |
| | `src/core/roles.ts` & `src/core/scanStatus.ts` | RBAC matrix (`can`, `isRole`) and scan lifecycle state machine |
| **Result Views** | `src/app/scan/[id]/page.tsx` | Server-loads scan, `image_assets`, `extracted_fields`, signed URLs |
| | `src/components/scan/EnhancedScanView.tsx` | Hydrates server + `localStorage` + IndexedDB, renders bboxes, fields, Metrology, Anti-Counterfeit |
| | `src/components/scan/AntiCounterfeitShield.tsx` | Displays verdict, score, 6 check cards, interactive Geo/Barcode/Batch drawers |
| | `src/components/scan/LegalMetrologyPanel.tsx` | Displays `LegalMetrologyReport` findings |
| | `src/components/dashboard/CustomerDashboard.tsx` | Consumer scan list, pack summary, Chat & UK/EU Comparison triggers |
| | `src/components/dashboard/PlainLanguageNutrition.tsx` | Deterministic sugar tsp & sodium-to-salt cards |
| | `src/components/dashboard/InternationalComparison.tsx` | Modal calling `/api/scans/:id/compare` |
| **Auth, Middleware & DB** | `src/middleware.ts` | Session refresh, demo role cookie, asset bypass matcher |
| | `src/lib/auth.ts` & `src/lib/supabaseServer.ts` | Supabase user/admin clients and `labellens_demo_role` resolution |
| | `supabase/migrations/0001_init.sql`, `0002_anti_counterfeit.sql`, `0003_security_and_full_pack.sql` | Postgres tables, enums, triggers, RLS, storage bucket, Realtime |

---

## 2. End-to-End Call Graph & Data Flow Map (With File:Line Citations)

### 2.1 Step 1: Frontend Capture & Upload (`NewScanClient.tsx`)

1. **Page Entry:** `src/app/scan/new/page.tsx:7-19` verifies `getSession()` (redirects to `/login` if null) and mounts `<NewScanClient role={session.role} userEmail={session.email} isDemo={session.isDemo} />`.
2. **Capture Modes & File Inputs (`src/components/scan/NewScanClient.tsx`):**
   - `PANELS` constant (`lines 40-65`) defines 4 panel keys: `"front"`, `"ingredients"`, `"nutrition"`, `"declaration"`.
   - `mode` state (`line 94`) defaults to `"multi"` (`"quick" | "multi"`).
   - Quick mode uses `<input type="file" accept="image/*" capture="environment" />` mapped to key `"full_pack"` (`lines 591-598`).
   - Multi mode renders 4 `<input type="file" accept="image/*" capture="environment" />` mapped to `PANELS` keys (`lines 667-675`).
   - `handleFileSelect(key, file)` (`lines 121-129`) stores the raw `File` object in `files` state and creates a `data:...;base64,...` data URL via `FileReader.readAsDataURL(file)` in `previews`.
   - **Important:** **Zero client-side resizing, compression, or canvas downscaling occurs before upload.**
3. **Submission & Encoding (`submit()` at `NewScanClient.tsx:144-342`):**
   - Collects `activeKeys` (`["full_pack"]` or `["front", "ingredients", "nutrition", "declaration"]`) into `filledEntries` (`lines 150-159`).
   - Generates a provisional local ID `scanId = \`scan-\${Date.now()}\`` (`line 161`).
   - Converts every `File` to raw base64 via `fileToBase64(entry.file)` (`lines 67-78`, `164-172`), pushing `{ panel: entry.panel, base64, mimeType: entry.file.type || "image/jpeg" }` into `imagePayloads`.
   - Copies `previews[key]` data URLs into `photoData` (`lines 174-180`).
4. **Online Request Dispatch (`NewScanClient.tsx:189-201`):**
   - Calls `transportFetch("/api/extract-direct", ...)` with:
     - **Method:** `"POST"`
     - **Headers:** `{ "Content-Type": "application/json" }`
     - **Timeout:** `timeoutMs: 45_000` (45 seconds)
     - **JSON Body:**
       ```json
       {
         "images": [{ "panel": "front|ingredients|nutrition|declaration|full_pack", "base64": "...", "mimeType": "image/jpeg" }],
         "title": "<optional trimmed title>",
         "scanType": "product | draft_label",
         "barcode": "<optional manualBarcode>",
         "batchNumber": "<optional manualBatch>",
         "geoLocation": { "city": "<scanCity>" }
       }
       ```
5. **Response Check & Catch Branch (`NewScanClient.tsx:203-303`):**
   - Parses `extractionData = await directRes.json().catch(() => null)` (`line 203`).
   - If `!directRes.ok || !extractionData?.ok`, extracts `rawError` (unwrapping nested JSON `parsed.error.message` if present) and throws `new Error(rawError)` (`lines 205-215`).
   - In `catch (onlineErr: any)` (`lines 216-303`):
     - Checks `if (onlineErr instanceof OfflineFallbackError || isOffline())` (`line 217`).
     - If **true**: sets `usedOffline = true`, runs `runOfflineOCR(photoData)` (`line 221`), runs `runLegalMetrologyChecks(...)` (`lines 228-237`), runs `evaluateAntiCounterfeit(...)` against `DEFAULT_MASTER_TEMPLATES` (`lines 239-247`), saves to IndexedDB via `saveOfflineInspection(...)` (`lines 272-297`), `saveInspectionPhotos(scanId, photoData)` (`line 298`), and `enqueueForSync(scanId)` (`line 299`).
     - If **false**: rethrows `onlineErr`, displaying the error banner in UI (`line 338`).
6. **Post-Extraction Save & Navigation (`NewScanClient.tsx:307-336`):**
   - `finalScanId = extractionData?.scan_id || scanId` (`line 307`).
   - `resolvedTitle = title.trim() || extractionData.product_summary?.product_name || "New Package Scan"` (`lines 308-311`).
   - Calls `await safeSaveScan(finalScanId, scanData, photoData)` (`line 333` -> `src/lib/scanStorage.ts:109-169`).
   - Waits `300ms` (`line 335`) and navigates via `window.location.href = \`/scan/\${finalScanId}\`` (`line 336`).

### 2.2 Step 2: Network & Fallback Router (`inspectionTransport.ts` & `ConnectivityPill.tsx`)

1. **Module-Load Initialization (`src/lib/network/inspectionTransport.ts:33-41, 115-143`):**
   - Initializes `currentState.status` from `navigator.onLine` (`"offline"` if false, else `"online"`).
   - On browser `load` (or immediately if `document.readyState === "complete"`), `setupBrowserListeners()` (`lines 115-135`):
     - Registers `window` `"online"` -> `checkConnectivity()` and `"offline"` -> `setOffline(false)`.
     - Calls `checkConnectivity()` immediately (`line 126`).
     - Starts a `setInterval` every `RECHECK_INTERVAL_MS = 15_000` (`lines 28, 128-134`) that calls `checkConnectivity()` whenever `currentState.status === "offline"`.
2. **Active Probe (`probeConnectivity()` at `inspectionTransport.ts:81-99`):**
   - Returns `false` immediately if `!navigator.onLine` (`line 82`).
   - Sends `fetch("/api/extract-direct", { method: "HEAD", signal: controller.signal, cache: "no-store" })` with `HEALTH_CHECK_TIMEOUT_MS = 4_000` (`lines 27, 86-92`).
   - Note: `/api/extract-direct/route.ts` only exports `POST`, so Next.js returns `405 Method Not Allowed`.
   - Line 95 treats any status other than `502`, `503`, `504` as reachable (`return res.status !== 502 && res.status !== 503 && res.status !== 504;`). Any exception/abort returns `false` (`lines 96-98`).
3. **`transportFetch()` Decision Tree (`inspectionTransport.ts:178-220`):**
   - Default `timeoutMs = 12_000` (overridden to `45_000` by `NewScanClient.tsx:200`).
   - Condition A (`lines 184-187`): `if (typeof navigator !== "undefined" && !navigator.onLine)` -> `setOffline(true)` -> throws `OfflineFallbackError`.
   - Executes `fetch(url, { ...fetchOpts, signal: controller.signal })` (`line 193`).
   - Condition B (`lines 196-201`): `if (res.status === 502 || res.status === 503 || res.status === 504)` -> `setOffline(true)` -> throws `OfflineFallbackError`.
   - Otherwise (`lines 204-207`): calls `setOnline()` if not already `"online"`, and returns `res` (including `4xx` and `500` responses).
   - Condition C (`lines 208-219`): Any `fetch()` exception (`AbortError` timeout or `TypeError` network/CORS/connection reset) -> `setOffline(true)` -> throws `OfflineFallbackError`.
4. **UI Status Indicator (`src/components/ui/ConnectivityPill.tsx:16-76`):**
   - Rendered inside `Navbar.tsx:94` across all pages. Subscribes via `subscribeTransport(...)` (`line 25`) and renders `"Online"`, `"Auto-Offline: Local OCR & Rules Active"`, or `"Checking"` (spinning loader).

### 2.3 Step 3: Backend API Routes

#### A. `POST /api/extract-direct` (`src/app/api/extract-direct/route.ts:225-459`)
1. **Auth (`lines 227-230`):** Calls `getSession()` (`src/lib/auth.ts:22-54`). Returns `401 { error: "Not signed in", fields: [] }` if null.
2. **JSON Body Parse & Owner Resolution (`lines 232-275`):**
   - Parses `images, title, scanType, barcode, batchNumber, geoLocation, offlineSync, offlineRecord`.
   - Resolves `ownerId`: uses `session.userId` if it matches UUID regex, else `await getOrCreateDefaultUserId()`.
3. **Offline Sync Branch (`lines 278-367`):**
   - Triggered when `offlineSync && offlineRecord` (called by `OfflineSyncBanner.tsx:75-98`).
   - Inserts `scans` row (`status: "needs_review"`), optionally runs `optimizeIncomingImages(images)` (`lines 307-311`), loads merged templates (`loadMergedTemplates()`, lines 24-62), evaluates anti-counterfeit if absent (`lines 326-332`), persists storage images + `image_assets` + `extracted_fields` + `counterfeit_detection_logs` via `persistScanAssetsAndFields(...)` (`lines 334-342`), inserts `audit_events` (`action: "scan.offline_synced"`, lines 344-356), returns `{ ok: true, synced: true, scan_id }`.
4. **Online Extraction Validation & `sharp` Preprocessing (`lines 369-376`, `64-116`):**
   - Returns `400` if `images` is empty (`lines 369-374`).
   - `optimizeIncomingImages(images)` (`lines 64-116`) loops over each image:
     - Checks non-empty `base64` (`422` `GeminiConfigError` if missing).
     - `stripDataUrlPrefix` (`lines 16-22`), decodes `Buffer.from(base64, "base64")` (`line 79`).
     - Enforces `MAX_UPLOAD_BYTES` (8 MB) (`lines 81-83`).
     - Calls `validateUpload({ mime, size, panel, head: rawBuffer.subarray(0, 12) })` (`src/core/uploadValidation.ts:20-27`; checks `PANELS`, `ALLOWED_MIME`, size, and JPEG/PNG/WebP magic bytes; throws `422` `GeminiConfigError` on failure).
     - Runs `sharp(rawBuffer).rotate().resize({ width: 1600, withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer({ resolveWithObject: true })` (`lines 97-101`), catching decode errors as `422` `GeminiConfigError`.
5. **Gemini Vision Call (`line 377`):**
   - Calls `await extractWithGemini(imageInputs, title || undefined)` (`src/core/geminiExtractor.ts:307-520`).
6. **Anti-Counterfeit Evaluation (`lines 378-384`):**
   - Calls `loadMergedTemplates()` (`product_master_templates` table merged with `DEFAULT_MASTER_TEMPLATES`, lines 24-62) and `evaluateAntiCounterfeit(extraction.fields, { barcode, batchNumber, geoLocation }, templates)`.
7. **Supabase Persistence (`lines 386-430`, `118-223`):**
   - Requires valid `ownerId` (else returns `500`, lines 386-395).
   - Computes `resolvedTitle = title?.trim() || extraction.product_summary?.product_name || "New Package Scan"` (`lines 397-398`).
   - Inserts into `scans` (`status: "needs_review"`); on insert error returns `500` (`lines 400-420`).
   - Calls `persistScanAssetsAndFields(...)` (`lines 118-223`):
     - Uploads each JPEG to private bucket `scan-images` at `${ownerId}/${scanId}/panel-${idx}.jpg` (`lines 146-148`).
     - Inserts row in `image_assets` with `panel: normalizePanelForDb(img.panelHint)` (`full_pack` -> `front`), `storage_key`, `width`, `height` (`lines 157-168`).
     - Batch inserts `extracted_fields` (`scan_id`, `key`, `value`, `unit`, `confidence`, `status`, `source_asset_id`) (`lines 186-206`).
     - Inserts `counterfeit_detection_logs` (`scan_id`, `authenticity_score`, `verdict`, `flags`, `geo_location`) (`lines 208-220`).
     - **Note on partial persistence errors:** Storage/asset/field/log errors inside `persistScanAssetsAndFields` are caught into `warnings: string[]` and returned as `persistence_warnings` with HTTP `200` rather than failing the request (`lines 150-222, 441`).
8. **Error Handling (`lines 443-458`):**
   - `GeminiConfigError` -> HTTP `err.statusCode` (`400` or `422`).
   - Any other error matching `/API_KEY_INVALID|API key not valid|authentication failed|GEMINI_API_KEY/i` -> HTTP `422`.
   - All other errors (e.g., Gemini 503 overload, 429 rate limit, non-JSON output) -> HTTP `500 { error: msg, fields: [] }`.

#### B. `POST /api/scans/[id]/extract` (`src/app/api/scans/[id]/extract/route.ts:14-193`)
- Checks `getSession()` (`401`) and `can(session.role, "scan.extract")` (`403`).
- Fetches `scans` row (`404` if missing or not owner/inspector), transitions status to `"processing"` (`lines 45-51`), downloads `image_assets` from `scan-images` bucket (`lines 54-83`), calls `extractWithGemini(imageInputs, scan.title || undefined)` (`line 86`), deletes prior `extracted_fields` and inserts new rows (`lines 104-116`), runs `evaluateAntiCounterfeit` and inserts `counterfeit_detection_logs` (`lines 119-163`), updates `scans.status = "needs_review"` (`lines 166-172`). On error, sets `scans.status = "failed"` and returns `err.statusCode` (`GeminiConfigError`) or `500` (`lines 181-192`).
- **Call-site audit:** Searching `src/` confirms **zero client or server callers** currently invoke `/api/scans/[id]/extract` (or the legacy `/api/scans` + `/api/scans/[id]/images` two-step upload); all active scans go through `POST /api/extract-direct`.

#### C. Scan View Hydration (`src/app/scan/[id]/page.tsx` & `src/components/scan/EnhancedScanView.tsx`)
- `ScanPage` (`src/app/scan/[id]/page.tsx:14-122`) queries `scans`, `image_assets`, `extracted_fields`, and creates 600s signed URLs from `scan-images`, passing `roleScopedFields = projectScanFieldsForRole(fields, session.role)` (`line 88`) into `<ScanView />` (re-exporting `EnhancedScanView`).
- `EnhancedScanView` (`src/components/scan/EnhancedScanView.tsx:119-258`) hydrates from `localStorage.getItem(\`labellens_scan_\${scanId}\`)`, `getPhotosFromIndexedDB(scanId)` (`labellens_db`), and `getOfflineInspection(scanId)` + `getInspectionPhotos(scanId)` (`labellens_offline_inspections`), merging bounding boxes (`toBboxPct`, converting `[ymin, xmin, ymax, xmax]` 0–1000 into percentage `{ x, y, w, h }`, `lines 73-85`) while preserving Postgres field UUIDs (`lines 177-194`).

---

## 3. Gemini Vision Model Configuration, Verbatim Prompts & Live Probe Result

### 3.1 SDK, Client Initialization & Environment Credentials

- **Package Version (`package.json:18`):** `"@google/genai": "^2.32.0"`
- **Client Initialization (`src/core/geminiExtractor.ts:2, 311-325`):**
  ```ts
  import { GoogleGenAI } from "@google/genai";
  ...
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  ...
  const ai = new GoogleGenAI({ apiKey });
  ```
- **API Target Verification:** Running `new GoogleGenAI({ apiKey: 'test' })` confirms `vertexai: false` and `baseUrl: https://generativelanguage.googleapis.com/` (Gemini Developer API, not Vertex AI).
- **Masked `.env.local` Audit:**
  - `NEXT_PUBLIC_SUPABASE_URL`: Set (`40` chars, prefix `https://jbyhvmrxtowjyafcv...`)
  - `NEXT_PUBLIC_SUPABASE_ANON_KEY`: Set (`sb_p...`, `46` chars)
  - `SUPABASE_SERVICE_ROLE_KEY`: Set (`sb_s...`, `41` chars)
  - `SEED_CUSTOMER_PASSWORD`: Set (`chan...`, `18` chars)
  - `SEED_MANUFACTURER_PASSWORD`: Set (`chan...`, `22` chars)
  - `SEED_INSPECTOR_PASSWORD`: Set (`chan...`, `19` chars)
  - `GEMINI_API_KEY`: Set (`AQ.A...`, `53` chars) — **Note:** Uses `AQ.A...` token format rather than a classic `AIza...` key, and **is accepted** by `generativelanguage.googleapis.com` in the live probe below.
  - `GEMINI_MODEL`: **Unset** in `.env.local` (even though `.env.example:15` sets `GEMINI_MODEL=gemini-3.8-flash`).
  - `INSPECTOR_STEPUP_PASSWORD`: **Unset** in `.env.local` (documented in `.env.example:12`, required by `POST /api/rulesets` at `src/app/api/rulesets/route.ts:142-151`, which returns `503` when unset).

### 3.2 Model Selection, Parameters, Retry Loop & Error Handling (`src/core/geminiExtractor.ts:327-449`)

- **Contents Assembly (`lines 327-342`):**
  ```ts
  const parts: any[] = [];
  for (const img of images) {
    parts.push({
      inlineData: {
        mimeType: img.mimeType || "image/jpeg",
        data: img.buffer.toString("base64"),
      },
    });
  }
  parts.push({
    text: `${SYSTEM_INSTRUCTION}\n\nContext Hint / Title: "${titleHint || "Packaged Food Product"}".\n\nThoroughly inspect every corner of the packaging image(s) attached above. Read all visible printed text, product names, nutrition table rows, ingredients, and declarations. Return ONLY the fields that are actually visible and printed on the packaging.`,
  });
  const contents = [{ role: "user", parts }];
  ```
- **Candidate Models (`lines 344-353`):**
  ```ts
  const userModel = process.env.GEMINI_MODEL?.trim();
  const candidateModels = Array.from(
    new Set([
      ...(userModel ? [userModel] : []),
      "gemini-3.8-flash",
      "gemini-3-flash-preview",
      "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite",
    ])
  );
  ```
  *(Note: `src/app/api/scans/[id]/chat/route.ts:244-253` duplicates this exact `candidateModels` array, also putting `"gemini-3.8-flash"` first.)*
- **`generateContent` Call & Retry Loop (`lines 361-428`):**
  - Outer loop over `candidateModels`, inner loop `for (let attempt = 1; attempt <= 2; attempt++)`:
  - Call parameters (`lines 364-372`):
    ```ts
    const response = await ai.models.generateContent({
      model: modelName,
      contents,
      config: {
        responseMimeType: "application/json",
        temperature: 0.1,
        maxOutputTokens: 8192,
      },
    });
    ```
  - Fail-fast on `status === 401 || status === 403 || /API_KEY_INVALID|API key not valid|PERMISSION_DENIED|UNAUTHENTICATED/i` -> throws `GeminiConfigError(..., 422)` (`lines 385-394`).
  - Transient detection (`lines 396-402`): `status === 503 || status === 429 || errMsg.includes("503") || errMsg.includes("429") || errMsg.includes("high demand") || errMsg.includes("UNAVAILABLE")`. If `isTransient && attempt < 2`, sleeps `1200ms` (`line 415`) and retries the same model once, then moves to the next candidate model.
  - If all models fail (`lines 430-449`):
    - `sawInvalidArg && primaryError?.status === 400` -> `GeminiConfigError(..., 422)`
    - `sawRateLimit && !sawOverload` -> `Error("Gemini Free Tier rate limit reached...")` (mapped to HTTP `500`)
    - `sawOverload` -> `Error("Gemini Vision models are temporarily overloaded...")` (mapped to HTTP `500`)
    - Otherwise -> `Error("Gemini Vision extraction failed: ...")` (mapped to HTTP `500`).

### 3.3 Verbatim Prompts Sent to Gemini

**`SYSTEM_INSTRUCTION` (`src/core/geminiExtractor.ts:64-138`):**

```text
You are an expert AI Food Packaging OCR Specialist and Compliance Analyst specializing in packaged food products under Indian FSSAI regulations and Legal Metrology (Packaged Commodities) Rules, 2011.

Your task is to perform thorough optical character recognition (OCR) on the uploaded food packaging image(s) and extract EVERY visible declaration, nutrition value, and packaging field with exact bounding box coordinates.

RULES:
1. ONLY return fields that are ACTUALLY VISIBLE AND READABLE in the uploaded packaging image(s).
2. DO NOT invent or output placeholder fields or keys with null or "missing" values. If a field or panel is not visible in the image, simply omit it.
3. Extract ALL visible fields using these exact canonical keys whenever present:
   - Product Identity ("front"):
     * "product_name": Full commercial product name as printed.
     * "brand": Brand or trademark name.
     * "category": Food category or proprietary food description if printed.
     * "veg_non_veg": "veg" (green dot in green square) or "non_veg" (brown triangle in brown square).
     * "net_quantity": Net weight / volume / count as printed (e.g. "58 g", "500 ml").
   - Statutory Declarations ("declaration"):
     * "mrp": Maximum Retail Price including currency symbol and tax note if printed (e.g. "₹25.00 (incl. of all taxes)").
     * "unit_sale_price": Unit Sale Price / USP if printed (e.g. "₹0.43 per g").
     * "fssai_license": Primary 14-digit FSSAI license number.
     * "unit_fssai_license_n3": Secondary/plant 14-digit FSSAI license number (explicitly matching multi-plant license codes such as N1/N2/N3/N4/N5 against the batch code plant prefix, e.g. "N3 Lic. No. 10012031000120" when batch contains "N3") if printed.
     * "batch_number": Batch or lot number exactly as printed (e.g. "2.9/N3 270926◊", "PEP10294", "LOT 4421").
     * "mfg_date": Manufacturing / packing / import date (e.g. "27/09/26", "Oct 2026").
     * "expiry_date": Expiry / Use By date if printed.
     * "best_before": Best before duration or date if printed.
     * "country_of_origin": Country of origin if printed (e.g. "India").
     * "barcode": Printed GS1 / EAN-13 / UPC barcode digits beneath the barcode lines (e.g. "8901491101813").
     * "manufacturer_name": Manufacturer / marketer company name.
     * "manufacturer_address": Manufacturer / marketer full address.
     * "packer_name": Packer company name if separately declared.
     * "packer_address": Packer address if separately declared.
     * "importer_name": Importer company name if declared.
     * "importer_address": Importer address if declared.
     * "customer_care": Consumer care phone, toll-free number, email, or feedback address.
   - Ingredients & Allergens ("ingredients"):
     * "ingredients": Complete ingredient sequence as printed.
     * "allergens": Allergen declaration / "Contains ..." statement if printed.
   - Nutrition Facts ("nutrition") — extract declared numbers as printed (per 100g or per serving):
     * "energy_kcal": Energy in kcal (number, unit: "kcal").
     * "protein_g": Protein (number, unit: "g").
     * "carbohydrates_g": Total Carbohydrates (number, unit: "g").
     * "total_sugar_g": Total Sugars / Sugars (number, unit: "g").
     * "added_sugar_g": Added Sugars (number, unit: "g").
     * "total_fat_g": Total Fat (number, unit: "g").
     * "saturated_fat_g": Saturated Fat (number, unit: "g").
     * "trans_fat_g": Trans Fat (number, unit: "g").
     * "sodium_mg": Sodium (number, unit: "mg").
     * "cholesterol_mg": Cholesterol (number, unit: "mg").
     * "dietary_fiber_g": Dietary Fiber (number, unit: "g").

4. For EVERY extracted field, include:
   - "bounding_box": Normalized [ymin, xmin, ymax, xmax] coordinates on a 0 to 1000 scale relative to the source image where the text appears.
   - "panel_source": One of "front", "ingredients", "nutrition", "declaration", "unknown".
   - "confidence": Number between 0 and 1 (>= 0.85 if clearly readable; 0.5-0.74 if partially cut off or blurry).
   - "status": "ok" if clearly readable, or "uncertain" if partially cut off / low legibility.

5. Return ONLY a single valid JSON object matching this schema:
{
  "detected_panels": ["front", "ingredients", "nutrition", "declaration"],
  "product_summary": {
    "product_name": "Product Name or null",
    "brand": "Brand Name or null",
    "category": "Category or null",
    "veg_non_veg": "veg"
  },
  "fields": [
    {
      "key": "product_name",
      "value": "Exact text from label",
      "unit": null,
      "confidence": 0.95,
      "status": "ok",
      "panel_source": "front",
      "bounding_box": [120, 180, 210, 820]
    }
  ]
}
```

**User Prompt Text Appended After `inlineData` Parts (`src/core/geminiExtractor.ts:339`):**

```text
${SYSTEM_INSTRUCTION}

Context Hint / Title: "${titleHint || "Packaged Food Product"}".

Thoroughly inspect every corner of the packaging image(s) attached above. Read all visible printed text, product names, nutrition table rows, ingredients, and declarations. Return ONLY the fields that are actually visible and printed on the packaging.
```

*(Note: `SYSTEM_INSTRUCTION` is concatenated into the `user` role text part rather than passed via `config.systemInstruction`, and `img.panelHint` is omitted from `parts`.)*

### 3.4 Live Read-Only Model Probe Result (Executed Against `.env.local`)

Running an inline Node.js ESM check with `@google/genai` and `.env.local`'s `GEMINI_API_KEY` (`AQ.A...`, 53 chars) returned verbatim:

```text
GEMINI_API_KEY prefix: AQ.A len: 53
GEMINI_MODEL: (unset)
ai.models.list() SUCCESS: ["models/gemini-2.5-flash","models/gemini-2.5-pro","models/gemini-2.5-flash-preview-tts","models/gemini-2.5-pro-preview-tts","models/gemma-4-26b-a4b-it","models/gemma-4-31b-it","models/gemini-flash-latest","models/gemini-flash-lite-latest","models/gemini-pro-latest","models/gemini-2.5-flash-lite","models/gemini-2.5-flash-image","models/gemini-3-flash-preview","models/gemini-3.1-pro-preview","models/gemini-3.1-pro-preview-customtools","models/gemini-3.1-flash-lite-preview","models/gemini-3.1-flash-lite","models/gemini-3-pro-image-preview","models/gemini-3-pro-image","models/nano-banana-pro-preview","models/gemini-3.1-flash-image-preview","models/gemini-3.1-flash-image","models/gemini-3.1-flash-lite-image","models/gemini-nano-banana-2.1","models/gemini-3.5-flash","models/gemini-3.5-flash-lite","models/gemini-omni-flash-preview","models/gemini-omni-1.1-flash","models/gemini-omni-1.2-flash","models/gemini-3.5-transcribe","models/gemini-3.6-flash","models/gemini-3.7-flash","models/gemini-3.8-flash","models/gemini-4-argon","models/gemini-4-carbon","models/gemini-4-hydrogen","models/gemini-4-neon","models/lyria-3-clip-preview","models/lyria-3-pro-preview","models/lyria-3.5","models/gemini-3.1-flash-tts-preview"]
generateContent ERROR gemini-3.8-flash -> {"status":503,"name":"ApiError","message":"{\"error\":{\"code\":503,\"message\":\"This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.\",\"status\":\"UNAVAILABLE\"}}"}
generateContent SUCCESS gemini-3-flash-preview -> "OK"
generateContent SUCCESS gemini-3.5-flash-lite -> "OK"
generateContent SUCCESS gemini-3.1-flash-lite -> "OK"
generateContent ERROR gemini-2.5-flash -> {"status":404,"name":"ApiError","message":"{\"error\":{\"code\":404,\"message\":\"This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.8-flash for the latest features and improvements. We recommend you to use the Interactions API (https://aistudio.google.com/docs/get-started).\",\"status\":\"NOT_FOUND\"}}"}
```

**Key Takeaway:** The `.env.local` key is valid and active, **but `candidateModels[0]` (`gemini-3.8-flash`) fails live with `HTTP 503 UNAVAILABLE` ("currently experiencing high demand")**, while `gemini-3-flash-preview`, `gemini-3.5-flash-lite`, and `gemini-3.1-flash-lite` all succeed immediately.

---

## 4. Root Cause Analysis: Why Online Scans Shift Directly to Tesseract

Tracing `NewScanClient.tsx` + `inspectionTransport.ts` + `extract-direct/route.ts` + `geminiExtractor.ts` reveals both **committed-HEAD causes** and **current working-tree causes**:

### 4.1 Historical / Committed-HEAD Cause (`HEAD` `c570054` Prior to Uncommitted Diff)
In commit `c570054` (what is currently checked into git `HEAD`), three conditions caused **any** backend/Gemini error to silently hijack the scan into Tesseract:
1. `inspectionTransport.ts` (old line 224): `if (res.status >= 500)` threw `OfflineFallbackError` and called `setOffline(true)`. Thus, Gemini `503` / `429` / `400` / missing-key errors mapped to HTTP `500` by `/api/extract-direct` immediately flipped the client to `"offline"`!
2. `inspectionTransport.ts` (old lines 208-210): Sticky in-memory fast-path `if (isOffline() && currentState.fellBackToOffline) throw new OfflineFallbackError(...)` blocked all subsequent online attempts for up to 15 seconds (`RECHECK_INTERVAL_MS`) without even calling `fetch()`.
3. `NewScanClient.tsx` (old line 217): `if (onlineErr instanceof OfflineFallbackError || isOffline() || onlineErr.message?.includes("fetch"))` fell back to Tesseract on any error message containing the substring `"fetch"`.

### 4.2 Active Causes in the Current Working Tree (Even After the Uncommitted Diff)
Although the uncommitted diff in `inspectionTransport.ts` narrowed `res.status >= 500` to `502 || 503 || 504` and removed the sticky fast-path, **online scans still prematurely fall back to Tesseract for 4 concrete reasons**:

1. **45-Second Client Timeout (`NewScanClient.tsx:200`) Exhausted by `gemini-3.8-flash` 503 Retries + Uncompressed Multi-Panel Upload:**
   - `NewScanClient.tsx:200` passes `timeoutMs: 45_000` to `transportFetch()`.
   - `NewScanClient.tsx:164-172` uploads **uncompressed, unresized** camera photos as base64 inside a single JSON POST (up to 4 panels × 8 MB = ~32 MB binary -> ~43 MB JSON).
   - Server runs `sharp` sequentially on all panels (`extract-direct/route.ts:70-113`), then `geminiExtractor.ts:348,361-428` **first hits `gemini-3.8-flash`** (which fails with `503 UNAVAILABLE`), waits `1200ms`, **retries `gemini-3.8-flash` a second time** (still `503`), then uploads all panels + `8192` token JSON extraction to `gemini-3-flash-preview` (and potentially `gemini-3.5-flash-lite`), then uploads to Supabase Storage and inserts Postgres rows.
   - Whenever total upload + `503` retries + vision inference + storage upload exceeds `45,000 ms`, `AbortController.abort()` (`inspectionTransport.ts:190`) fires `AbortError` -> `catch` block (`lines 208-219`) calls `setOffline(true)` and throws `OfflineFallbackError` -> `NewScanClient.tsx:217` runs `runOfflineOCR(photoData)` (Tesseract).
2. **Cold-Start 4-Second Health Probe Timeout (`inspectionTransport.ts:27, 81-99, 126`):**
   - On page load, `setupBrowserListeners()` immediately runs `checkConnectivity()`, firing `HEAD /api/extract-direct` with `HEALTH_CHECK_TIMEOUT_MS = 4_000`.
   - In `next dev`, compiling `/api/extract-direct/route.ts` (importing `sharp`, `@google/genai`, `@supabase/ssr`, `zod`) often exceeds 4 seconds on a cold start, causing `probeConnectivity()` to abort and call `setOffline(false)` (`currentState.status = "offline"`).
   - While `currentState.status === "offline"` (until the `15_000 ms` `RECHECK_INTERVAL_MS` probe succeeds or `transportFetch` receives a non-gateway HTTP response), **`ConnectivityPill` falsely displays `"Auto-Offline: Local OCR & Rules Active"`**, and in `NewScanClient.tsx:217`, `if (onlineErr instanceof OfflineFallbackError || isOffline())` means if `transportFetch` fails or any error is thrown while `isOffline()` is still true, it routes to Tesseract.
3. **Gateway `502` / `503` / `504` Mapping (`inspectionTransport.ts:196-201`):**
   - Behind a reverse proxy, tunnel, or serverless runtime (Vercel/Edge/Nginx) whose function timeout or payload limit triggers before 45s, a `502`, `503`, or `504` response explicitly triggers `setOffline(true)` + `OfflineFallbackError` -> Tesseract, even though the user's device has full internet connectivity.
4. **Oversized Raw Base64 JSON Payload Network Errors (`NewScanClient.tsx:164-172, 192-199`):**
   - Because `NewScanClient.tsx` does zero client-side canvas downscaling (unlike `tesseractOffline.ts`, which resizes to `MAX_DIMENSION = 2000`), modern 12MP–48MP phone camera photos easily create a 10–40 MB JSON POST body, causing connection resets / `TypeError: Failed to fetch` / proxy 413/502 errors that `inspectionTransport.ts:208-219` catches and converts into `OfflineFallbackError`.

*(Note: There are no `localStorage` sticky offline flags in `inspectionTransport.ts`; the sticky state in `HEAD` was an in-memory singleton `{ status, fellBackToOffline }`, and in the working tree `currentState.status === "offline"` only persists until a non-502/503/504 `transportFetch` response or the 15s `RECHECK_INTERVAL_MS` timer.)*

---

## 5. Root Cause Analysis: Why Brand/Product Names Misidentify ("Lay's" vs. "Potato Fritters")

Tracing extraction, normalization, template matching, and rendering across all files explains exactly how a clear photo of a **Lay's** packet ends up displaying **"Potato Fritters"** (or similar middle/back-of-pack descriptive copy):

### 5.1 Failure in Offline Tesseract Path (`src/lib/offline/tesseractOffline.ts:299-328, 760-774`)

When a scan hits Tesseract (see Section 4), `extractFieldsFromText(combinedText, avgConfidence)` extracts `product_name` and `brand` using regexes over `combinedText` (which concatenates `--- FRONT ---`, `--- INGREDIENTS ---`, `--- NUTRITION ---`, `--- DECLARATION ---`):

1. **Stylized Front-Pack Logo Blindness:**
   - The `"Lay's"` brand logo (yellow circle + red cursive ribbon) and curved flavor banner (`"American Style Cream & Onion"`) are stylized graphic typography on glossy/curved foil. Standard Tesseract LSTM (`eng.traineddata.gz`) frequently fails to read stylized cursive/curved text or produces garbled tokens (e.g., `rs REY`), whereas flat rectangular black-on-white text on the back/middle of the packet (e.g., `"PROPRIETARY FOOD: POTATO FRITTERS"` or `"Seasoned Potato Fritters"` / `"Potato Chips"`) reads cleanly.
2. **Back-of-Pack Category Regex Hijacks `product_name` (`lines 300-318`):**
   ```ts
   const proprietaryMatch = text.match(
     /(?:PROPRIETARY\s+FOOD|PRODUCT\s+NAME)[:\-\s]+([A-Z0-9][A-Za-z0-9\s,&()\-]{3,60})/i
   );
   const creamStyleMatch = text.match(
     /((?:AMERICAN\s+STYLE|CLASSIC|MAGIC\s+MASALA|SPANISH|HOT\s+'?N'?\s+SWEET)[A-Za-z0-9\s&'\-]{3,50}|[A-Z][A-Za-z]{2,}\s+CHIPS\b(?:\s*\([^)]+\))?)/i
   );
   const meaningfulLine = lines.find(
     (l) =>
       l.length >= 10 &&
       (l.match(/[A-Za-z]{4,}/g) || []).length >= 2 &&
       !/^(?:for\s+feedback|or\s+call|or\s+email|ingredients|allergen|nutritional|match\s+the|to\s+know)/i.test(l)
   );
   const detectedProductName =
     proprietaryMatch?.[1]?.trim() ||
     creamStyleMatch?.[1]?.trim() ||
     meaningfulLine ||
     null;
   ```
   - **Priority bug #1:** `proprietaryMatch` has **highest priority** (`proprietaryMatch?.[1]`), BEFORE `creamStyleMatch` and BEFORE front-panel lines! So if the back panel prints `"PROPRIETARY FOOD - Potato Fritters"` (or any category label after `PROPRIETARY FOOD`), `proprietaryMatch` **unconditionally overwrites** the front-of-pack product name.
   - **Priority bug #2:** If `proprietaryMatch` and `creamStyleMatch` do not match (note `"Potato Fritters"` does not match `CHIPS`), `meaningfulLine` picks the **first** line anywhere in `combinedText` with `length >= 10` and `>= 2` 4-letter words that isn't in the short exclude list — readily grabbing descriptive/marketing/category lines like `"Potato Fritters"` or `"Crispy Potato Fritters"` from the middle/back of the pack.
3. **Brand Extraction Limitations (`lines 322-328`):**
   - `brandMatch` matches `/\b(LAY'?S|PEPSICO|BRITANNIA|PARLE|ITC|HALDIRAM'?S?|NESTLE|AMUL|DABUR|MARICO|KURKURE|BINGO|SUNFEAST|TATA)\b/i`.
   - If the stylized `"LAY'S"` logo wasn't OCR'd on the front, `brandMatch` either returns `null` or matches `"PEPSICO"` from the back-panel address (`PEPSICO INDIA HOLDINGS PVT. LTD.`).

### 5.2 Weaknesses in Online Gemini Prompt & Panel Ordering (`src/core/geminiExtractor.ts`)

1. **`panelHint` Is Never Sent to Gemini (`geminiExtractor.ts:329-336`):**
   - `ImageInput` carries `panelHint?: string` (`front`, `ingredients`, `nutrition`, `declaration`, `full_pack`), and `NewScanClient.tsx:168` sends `panel` in every payload.
   - However, `extractWithGemini` loops `for (const img of images)` and pushes ONLY `{ inlineData: { mimeType, data } }` without any preceding text label identifying which image is `front` vs `ingredients`/`declaration`. Gemini cannot tell which image is the user-designated Front of Pack, nor which image a `bounding_box` corresponds to when multiple panels are uploaded.
2. **No Front-Pack Logo / Trademark Disambiguation in `SYSTEM_INSTRUCTION` (`geminiExtractor.ts:72-75`):**
   - `SYSTEM_INSTRUCTION` defines:
     - `"product_name": Full commercial product name as printed.`
     - `"brand": Brand or trademark name.`
     - `"category": Food category or proprietary food description if printed.`
   - It does **not** instruct Gemini to prioritize prominent stylized/graphic front-of-pack brand logos and flavor titles over back-of-pack proprietary food descriptors (e.g., `"Potato Fritters"`, `"Namkeen"`, `"Salted Snacks"`).

### 5.3 UI Title & Anti-Counterfeit Mapping Discards `brand`

1. **`product_summary.brand` Is Dropped From Scan Title (`NewScanClient.tsx:274, 308-311` & `extract-direct/route.ts:397-398`):**
   - Both client and server compute:
     `resolvedTitle = title?.trim() || extraction.product_summary?.product_name || "New Package Scan"`
   - `extraction.product_summary?.brand` is **never prepended or merged** into `resolvedTitle`, even when `brand` was accurately extracted as `"Lay's"` and `product_name` was extracted without the brand (e.g., `"Potato Fritters"` or `"American Style Cream & Onion"`).
2. **Display Components Render `scan.title` Alone:**
   - `EnhancedScanView.tsx:126-130, 541`: Renders `<h1>{title}</h1>` directly from `scan.title` (falling back to `product_summary.product_name`, never `brand`).
   - `CustomerDashboard.tsx:277, 383`: Renders `{selectedScan.title}` / `{scan.title}` directly.
   - `AntiCounterfeitShield.tsx:166-170`: Displays `Brand Spec: {matched_brand}` **only** if `evaluateAntiCounterfeit()` matched a `MasterTemplate`.
3. **Template Matching Fails When `product_name = "Potato Fritters"` (`src/core/antiCounterfeit.ts:514-548`):**
   - In `evaluateAntiCounterfeit` step 1C, if barcode and FSSAI did not match (e.g., front/middle photo without declaration panel), template matching compares `detectedProductName` (`"potato fritters"`) and `detectedBrand` (`""` or `"pepsico"`) against `DEFAULT_MASTER_TEMPLATES` (`"Lay's" / "American Style Cream & Onion (58g)"`). Neither substring nor `stringSimilarity` reaches the `>= 0.4` threshold, so `matchedTemplate` is `undefined` and `matched_brand` is omitted.

---

## 6. Root Cause Analysis: QR Code & Barcode Scanning Pipeline

### 6.1 Codebase & Dependency Audit

Searching `package.json` and `src/` for `BarcodeDetector`, `zxing`, `jsqr`, `html5-qrcode`, `quagga`, `qr_code`, `qrcode`, `QrCode`, and `barcode` confirms:
- **Zero optical barcode or QR code decoding libraries exist in `package.json` or `src/`.**
- Every `QrCode` and `Barcode` import (`LiveScanList.tsx:6`, `CustomerDashboard.tsx:7`, `Navbar.tsx:5`, `StateAllocationManager.tsx:7`, `AntiCounterfeitShield.tsx:12`) is strictly a `lucide-react` UI icon.
- Neither the Web `BarcodeDetector` API nor any WASM/JS decoder (`@zxing/browser`, `jsqr`, `quagga2`, `html5-qrcode`) is invoked anywhere on client `<canvas>` or server `sharp` buffers.

### 6.2 How `barcode` & QR Payloads Are Currently Handled

| Stage | Current Behavior | Exact Source Location |
| :--- | :--- | :--- |
| **Manual Input** | Optional text input `"Physical Barcode (EAN-13)"` (`manualBarcode`) in Inspector drawer; also interactive drawer in scan view | `NewScanClient.tsx:100,521-531` • `AntiCounterfeitShield.tsx:330-387` |
| **Online AI Extraction** | Relies entirely on Gemini visually reading the human-readable digits printed *underneath* the bars (`"barcode": Printed GS1 / EAN-13 / UPC barcode digits beneath the barcode lines`) | `src/core/geminiExtractor.ts:88` |
| **Offline OCR Extraction** | Strips `Lic. No.` / `FSSAI` / `10[03]\d{10,11}` lines, then runs two regexes over raw Tesseract text: `/\b(8[ ]*90\d{3,4}[ ]*\d{6})\b/` or `/\b([2-9][ ]*\d{6}[ ]*\d{6})\b/` and keeps only the first 12- or 13-digit match | `src/lib/offline/tesseractOffline.ts:413-425` |
| **QR Code Extraction** | **Completely absent.** Not requested in Gemini `SYSTEM_INSTRUCTION`, no regex or QR decoder in `tesseractOffline.ts`, no field key in `roleView.ts` or `antiCounterfeit.ts` | N/A |
| **Validation** | `verifyBarcode(scannedBarcode, template)` strips non-digits, checks EAN-13 modulo-10 check digit when length is 13, and compares against `template.official_barcode` | `src/core/antiCounterfeit.ts:155-195, 463-476, 598-608` |
| **Open Food Facts Lookup** | `POST /api/scans/[id]/compare` reads `barcode`/`ean_13`/`ean13` from `extracted_fields` (falling back to client `fields`) and queries `https://world.openfoodfacts.org/api/v2/product/${cleanBarcode}.json` | `src/app/api/scans/[id]/compare/route.ts:42-62, 147, 170` |
| **Persistence** | Stored as a row in `extracted_fields` (`key = "barcode"`) if OCR extracted it; `manualBarcode` is stored in IndexedDB `OfflineInspectionRecord.manualBarcode` (`offlineInspectionStore.ts:56`) | `extract-direct/route.ts:186-206` • `NewScanClient.tsx:295` |

### 6.3 Specific Gaps Explaining Why Barcode & QR Decoding Fails

1. **No Bar-Geometry or 2D Matrix Decoder:** QR codes encode URLs/GS1 Digital Links/batch authentication tokens purely in 2D modules—neither Gemini prompt nor Tesseract OCR can decode QR matrices reliably without a dedicated QR decoder (`jsqr` / `zxing` / `BarcodeDetector`). Similarly, 1D EAN-13/UPC barcodes cannot be decoded from bar widths when the small digits underneath are slightly blurry, angled, low-contrast, or cropped, because the pipeline never decodes the bars themselves.
2. **Tesseract Barcode Regex Blind Spots (`tesseractOffline.ts:417-425`):**
   - Only matches 13-digit Indian `890...` prefixes or `[2-9]\d{6}\d{6}` (exactly 6+6 digits after leading digit). Fails on EAN-8, UPC-A starting with `0` or `1`, barcodes with spaces in non-standard positions (e.g. `8 901491 10181 3`), or when Tesseract misreads a digit (`O` for `0`, `I` for `1`, `S` for `5`).
   - Uses `.match(...)` (single match) rather than `.matchAll(...)`, so any stray 13-digit phone/reference number starting with `2–9` shadows the real barcode.
3. **Manual Barcode Not Persisted into `extracted_fields` or Shared With `compare`:**
   - In `NewScanClient.tsx:196,242` and `extract-direct/route.ts:382`, `manualBarcode` is passed into `evaluateAntiCounterfeit` context only—it is **not** written into `extracted_fields`. Consequently, `/api/scans/[id]/compare` (`compare/route.ts:147`) only inspects `extracted_fields` (`findField(fields, "barcode", "ean_13", "ean13")`) and never receives a manually entered barcode if OCR missed it.
4. **Online `extract-direct` Missing `barcode` -> `verifyBarcode` Check When `clean.length !== 13`:**
   - `verifyBarcode` (`antiCounterfeit.ts:163`) only computes the GS1 checksum when `clean.length === 13`; 8-digit EAN-8, 12-digit UPC-A, or truncated OCR strings bypass checksum validation silently (only failing if `template.official_barcode` is present).

---

## 7. Tesseract Offline Engine, Storage & What Is Already Working Well

### 7.1 Tesseract Offline OCR Engine (`src/lib/offline/tesseractOffline.ts`)

1. **Worker Initialization (`lines 173-242`):**
   - `detectWasmSimd()` (`lines 176-190`) validates a minimal SIMD WASM module via `WebAssembly.validate(...)`.
   - `createTesseractWorker(useSimd)` (`lines 192-206`) imports `"tesseract.js"` (`^5.1.1`) and calls:
     ```ts
     Tesseract.createWorker("eng", 1, {
       workerPath: "/tesseract/worker.min.js",
       corePath: useSimd
         ? "/tesseract/tesseract-core-simd.wasm.js"
         : "/tesseract/tesseract-core.wasm.js",
       langPath: "/tessdata",
       workerBlobURL: false,
       cacheMethod: "write",
       gzip: true,
     });
     ```
   - `getWorker()` (`lines 213-232`) caches a singleton `workerInstance` and falls back to non-SIMD (`createTesseractWorker(false)`) if SIMD init or `recognize()` (`lines 612-623`) throws.
2. **Image Preprocessing (`preprocessImageWithDims` at `lines 58-157`):**
   - Constants: `MAX_DIMENSION = 2000`, `MIN_TARGET_WIDTH = 1200`.
   - Upscales narrow images (`origW < 1200`) up to `MIN_TARGET_WIDTH` capped by `MAX_DIMENSION`, or downscales oversized images to `MAX_DIMENSION`.
   - Draws onto an HTML `<canvas>` with `imageSmoothingQuality = "high"`, optional `rotationDeg` (`0 | 90 | 180 | 270`), applies grayscale luminance (`0.299R + 0.587G + 0.114B`) + contrast boost (`contrast = 1.22`), and exports `"image/png"` `Blob`.
3. **Orientation Probing (`lines 559-644`):**
   - Scores OCR output via `scoreOcrResult`: `goodWords.length * 10 + data.confidence` (counting words matching `/[a-zA-Z0-9]{2,}/` with `confidence >= 45`).
   - Runs at `0°` first; if `bestScore < 850 || initialConf < 58`, probes `270°` and `90°`, keeping any candidate where `candidateScore > bestScore * 1.1`.
4. **Regex Parsing & Confidence Scoring (`extractFieldsFromText` at `lines 259-555`):**
   - `baseConf = avgConfidence <= 0 ? 0 : Math.max(0, Math.min(avgConfidence / 100, 0.95))`, `confThreshold = 0.6`. Fields with `!value` -> `"missing"`, `conf < 0.6` -> `"uncertain"`, else `"ok"`.
   - Extracts: `product_name` (`lines 300-319`), `brand` (`lines 322-328`), `mrp` (`lines 331-350`), `unit_sale_price` (`lines 353-367`), `net_quantity` (`lines 370-382`), `serving_size` (`lines 384-387`), `unit_fssai_license_n3` (`lines 390-395`), `fssai_license` (`lines 397-411`), `barcode` (`lines 414-425`), `manufacturer_address` (`lines 428-441`), `customer_care` (`lines 444-455`), `date_of_manufacture` & `best_before` (`lines 458-479`), `batch_number` (`lines 482-487`), `ingredients` (`lines 490-499`), `allergens` (`lines 502-508`), `energy_kcal` (`lines 512-517`), `total_sugar_g` (`lines 520-525`), and 9 nutrition patterns (`total_fat_g`, `saturated_fat_g`, `trans_fat_g`, `carbohydrates_g`, `added_sugar_g`, `protein_g`, `sodium_mg`, `dietary_fiber_g`, `cholesterol_mg` at `lines 527-544`), plus `vegStatus` (`lines 547-552`).
5. **Bounding-Box Normalization (`findFieldBBox` at `lines 703-758`):**
   - Tokenizes up to 4 alphanumeric tokens (`length >= 2`) from `f.value`, searches the matching `PanelOcrRecord` (or all panels if `"unknown"`), matches `rec.words`, computes `[ymin, xmin, ymax, xmax]` scaled to `0–1000` using `bestPanel.width` & `bestPanel.height`, and refines per-field confidence from the matched words' average confidence.

### 7.2 Local Assets, Middleware, Service Worker & IndexedDB Storage

- **Verified Assets on Disk (`public/tesseract/` & `public/tessdata/`):**
  - `public/tessdata/eng.traineddata.gz` (`2,952,873` bytes)
  - `public/tesseract/worker.min.js` (`123,724` bytes)
  - `public/tesseract/tesseract-core.wasm` (`3,457,035` bytes) & `tesseract-core.wasm.js` (`4,734,777` bytes)
  - `public/tesseract/tesseract-core-simd.wasm` (`3,457,317` bytes) & `tesseract-core-simd.wasm.js` (`4,735,153` bytes)
  - `public/tesseract/tesseract-core-lstm.wasm` (`2,859,424` bytes) & `tesseract-core-lstm.wasm.js` (`3,938,277` bytes)
  - `public/tesseract/tesseract-core-simd-lstm.wasm` (`2,859,709` bytes) & `tesseract-core-simd-lstm.wasm.js` (`3,938,657` bytes)
- **Middleware (`src/middleware.ts:66-67`):**
  - `matcher: ["/((?!_next/static|_next/image|favicon.ico|sw.js|manifest.json|tesseract/|tessdata/|icon.png).*)"]` explicitly bypasses auth/redirect checks for `/sw.js`, `/manifest.json`, `/tesseract/`, `/tessdata/`, and `/icon.png`.
- **Service Worker (`public/sw.js` & `src/components/ui/ServiceWorkerRegister.tsx`):**
  - Registered globally in `src/app/layout.tsx:38` (`<ServiceWorkerRegister />` -> `navigator.serviceWorker.register("/sw.js")`).
  - `sw.js` (`CACHE_NAME = "labellens-offline-v3"`) precaches all 9 Tesseract files, `eng.traineddata.gz`, `/manifest.json`, `/icon.png`, serves cache-first for `/tesseract/*`, `/tessdata/*`, `/_next/static/*`, and uses network-first with cached fallback (`/scan/new`, `/inspector`, `/consumer`) for page navigations while bypassing `/api/*`.
- **Offline Persistence & Sync (`src/lib/offline/offlineInspectionStore.ts`, `src/components/ui/OfflineSyncBanner.tsx`, `src/lib/scanStorage.ts`):**
  - `offlineInspectionStore.ts`: IndexedDB `"labellens_offline_inspections"` (v2) with 3 object stores: `"inspections"`, `"inspection_photos"`, `"sync_queue"`. Uses cursor-based `.filter(rec => !rec.synced)` (`lines 153-156`) to avoid invalid boolean `IDBKeyRange`.
  - `OfflineSyncBanner.tsx`: Subscribes to `subscribeTransport`, auto-runs `syncPending()` when `transport.status === "online" && unsyncedCount > 0` (`lines 42-47`), POSTs `offlineSync: true` + `offlineRecord` + photos to `/api/extract-direct`, marks `synced: true`, and dequeues from `sync_queue`.
  - `scanStorage.ts`: IndexedDB `"labellens_db"` (v1, `"scan_photos"`) stores full photo data URLs while `pruneLocalStorage` keeps only the 3 newest `labellens_scan_*` entries in `localStorage` (stripped of large data URLs) to prevent `QuotaExceededError`.

### 7.3 Inventory of What Is Already Working Properly ("The Good Parts")

1. **Deterministic Legal Metrology Rules Engine (`src/core/rules/legalMetrologyOffline.ts`):**
   - Pure, zero-network verification across 8 statutory checks (`LM-PC-R5-MFG`, `LM-PC-R5-CC`, `LM-PC-R6A-NAME`, `LM-PC-R6-NETQTY`, `LM-PC-R6-DATE`, `LM-PC-R6-BB`, `LM-PC-R6-MRP`, `LM-PC-R6-USP`), handling prohibited qualifiers, conflicting MRP tamper detection, USP exclusion from MRP conflict checks, date validation, and preliminary disclaimer (`5/5` tests passing in `legalMetrologyOffline.test.ts`).
2. **Deterministic Anti-Counterfeit Engine (`src/core/antiCounterfeit.ts`):**
   - Solid implementation of Levenshtein brand typosquatting (`verifyBrandName`), GS1 EAN-13 modulo-10 checksum (`verifyBarcode`), 14-digit FSSAI check (`verifyFssaiLicense`), batch presence + regex check (`verifyBatchNumber`), state & city geo-routing diversion (`verifyGeoRouting`), and golden formulation discrepancy checks (`verifyGoldenFields`), plus resilient `evaluateAntiCounterfeit` orchestration (`11/11` tests passing in `antiCounterfeit.test.ts`).
3. **Role-Based Isolation & Projection (`src/core/roles.ts`, `src/core/roleView.ts`, `src/core/scanStatus.ts`):**
   - Strict separation between Consumer (`/consumer`), Manufacturer (`/manufacturer`), and Inspector (`/inspector`) UI capabilities, scan-type filtering (`product` vs `draft_label`), and field key projection (`4/4` tests passing in `roleView.test.ts`, `9/9` core tests passing in `core.test.ts`).
4. **Image Validation & Server-Side `sharp` Optimization (`src/core/uploadValidation.ts`, `src/app/api/extract-direct/route.ts`):**
   - Magic-byte signature checks (`JPEG`/`PNG`/`WebP`), 8 MB limit, EXIF auto-rotation, 1600px resize, JPEG quality 85 re-encoding, and panel normalization (`full_pack` -> `front`).
5. **Offline WASM Tesseract Bundle & Regex Parser (`src/lib/offline/tesseractOffline.ts`, `scripts/setup-tesseract-local.ts`):**
   - Complete local WASM + `eng.traineddata.gz` hosting with SIMD/non-SIMD fallback, rotation probing (`0°`/`270°`/`90°`), clean nutrition/FSSAI/MRP/USP/date/batch extraction (`3/3` tests passing in `tesseractOffline.test.ts`), and 0–1000 normalized bounding boxes.
6. **Consumer Intelligence Features (`PlainLanguageNutrition.tsx`, `InternationalComparison.tsx`, `CustomerChatDrawer.tsx`, `/api/scans/[id]/compare`, `/api/scans/[id]/chat`):**
   - Deterministic sugar-to-teaspoon (`÷ 4.0`) and sodium-to-salt (`× 0.00254`) conversions, live Open Food Facts UK/EU comparison API, and grounded consumer chat with deterministic fallback when Gemini is unavailable.
7. **Supabase Schema, Triggers, RLS & Realtime (`supabase/migrations/0001_init.sql`, `0002_anti_counterfeit.sql`, `0003_security_and_full_pack.sql`):**
   - Proper relational schema (`profiles`, `scans`, `image_assets`, `extracted_fields`, `field_edits`, `audit_events`, `product_master_templates`, `counterfeit_detection_logs`, `compliance_rulesets`), immutable audit triggers, hardened RLS policies, private `scan-images` bucket, and Realtime publication.
8. **TypeScript & Unit Test Baseline:**
   - `tsc --noEmit` passes with 0 errors and all 5 Vitest suites (`32/32` tests) pass cleanly.
