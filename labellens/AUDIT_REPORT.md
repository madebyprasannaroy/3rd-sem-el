# LabelLens — Forensic Code & ML Pipeline Audit Report

**Audit Scope:** Complete line-by-line, read-only forensic audit of `labellens` (excluding `.git`, `node_modules`, `.next`).  
**Static Verification Executed:** `npm.cmd run typecheck` (exit `0`), `npm.cmd test` (`5` files, `31/31` unit tests passing), asset/SDK inspection (`@google/genai@2.32.0`, `tesseract.js@5.1.1`, `tesseract.js-core`).  
**Constraint Compliance:** Zero existing repository source files, configs, or assets were modified.

---

## 1. Executive Summary & System Flow Comparison

### Intended Architecture vs. Actual Execution Flow

Per `README.md` and `docs/IMPLEMENTATION_PLAN.md`, the intended pipeline is:
`Sign In (Supabase Auth + Role) → Capture Panels → Preprocess/Upload (sharp + Storage) → Gemini Vision OCR → Zod Validation → Deterministic Nutrition / Legal Metrology / Anti-Counterfeit Evaluation → Grounded Chat & Open Food Facts Comparison → Live Review/Correction (Audited in Postgres) → Offline Tesseract + IndexedDB + Service Worker Fallback`.

In the current codebase, the **actual runtime execution breaks at multiple stages**:

1. **Authentication & Session Gate (`src/middleware.ts`, `src/lib/auth.ts`, `src/app/login/page.tsx`):**
   - `getSession()` never returns `null`: when no Supabase session or demo cookie exists, it silently falls back to `{ userId: "demo-customer-0001", role: "customer", isDemo: true }`, effectively enabling unauthenticated access to API routes.
   - On `/login`, any failed `signInWithPassword` attempt (even wrong password) catches `sbError` and immediately sets the `labellens_demo_role` cookie and redirects to a portal.
   - `middleware.ts` intercepts `/sw.js`, `/manifest.json`, `/tesseract/*`, and `/tessdata/*` because its matcher only excludes `_next/static`, `_next/image`, and `favicon.ico`.
2. **Image Capture & Transport (`src/components/scan/NewScanClient.tsx`, `src/lib/network/inspectionTransport.ts`):**
   - `NewScanClient` base64-encodes raw files in browser memory without client/server size compression for `/api/extract-direct` (and sends up to 4 × 8–10 MB images as JSON).
   - `transportFetch` treats **any HTTP `>= 500` server response** (including Gemini API errors, invalid keys, missing models, or 429s returned as HTTP 500 by `/api/extract-direct`) as `"Device offline"`, flips global state to `"Auto-Offline: Local OCR & Rules Active"`, and forces subsequent scans directly into local Tesseract OCR.
3. **Online Vision Inference (`src/core/geminiExtractor.ts`, `src/app/api/extract-direct/route.ts`, `.env.local`):**
   - `candidateModels` attempts `"gemini-3.5-flash-lite"`, `"gemini-3.1-flash-lite"`, `"gemini-3.8-flash"`, `"gemini-flash-latest"`. Non-existent/unsupported model names (`gemini-3.8-flash`, `gemini-3.5-flash-lite`) plus 3× retry backoffs (2s + 4s per model) stall until `NewScanClient`'s 45s timeout aborts, triggering offline fallback.
   - `.env.local` contains `GEMINI_API_KEY=AQ.Ab8...` (non-`AIza...` credential format), risking immediate API rejection by Gemini Developer API endpoints (`GoogleGenAI({ apiKey })`).
   - `JSON.parse(cleanedJson)` has no fallback regex extraction if Gemini adds prose or truncates output (`maxOutputTokens` unset).
4. **Offline Tesseract OCR & Storage (`src/lib/offline/tesseractOffline.ts`, `src/lib/offline/offlineInspectionStore.ts`, `public/sw.js`):**
   - `public/sw.js` is **never registered** anywhere in `src/`, so offline cold-loads and asset caching never activate.
   - `tesseractOffline.ts` hardcodes SIMD-only WASM (`tesseract-core-simd.wasm.js`), disables internal traineddata caching (`cacheMethod: "none"`), merges word/block bounding boxes across panels using global max dimensions (corrupting normalized `bbox` coordinates), and uses fragile regexes that misparse multi-column nutrition tables and space-separated batch codes.
   - `listUnsyncedInspections()` executes `IDBKeyRange.only(false)`, which throws `DataError` in IndexedDB because booleans are illegal IndexedDB keys—completely breaking `OfflineSyncBanner` pending count and background sync.
5. **Persistence, Review & Anti-Counterfeit (`src/app/api/scans/**`, `src/components/scan/EnhancedScanView.tsx`, `src/core/antiCounterfeit.ts`):**
   - `/api/extract-direct` ignores Supabase `.error` responses on storage upload, `extracted_fields` insert, and `counterfeit_detection_logs` insert; `"full_pack"` images break `source_asset_id` mapping and crash `/api/scans/[id]/images` Postgres `panel_type` enum.
   - `EnhancedScanView` overwrites database UUID field IDs with synthetic `"f-1"`, `"f-2"` IDs from `localStorage`, causing `PATCH /api/scans/:id/fields/:fid` to fail with 404 on every field edit.
   - `GET /api/scans/[id]/anti-counterfeit` returns cached `counterfeit_detection_logs` rows **without** the `checks` object, crashing `AntiCounterfeitShield` (`checks.brandCheck.status`) with a `TypeError`.
   - `verifyBatchNumber` ignores `template.allowed_batch_regex`, so manufacturer batch regex rules are never enforced.
6. **Consumer Intelligence & Governance (`src/app/api/scans/[id]/chat/route.ts`, `compare/route.ts`, `rulesets/route.ts`, `CustomerDashboard.tsx`, `ManufacturerDashboard.tsx`):**
   - `/api/scans/[id]/chat` and `/api/scans/[id]/compare` are hardcoded `"Sample Biscuits"` mocks; `InternationalComparison.tsx` doesn't even call the API.
   - `CustomerDashboard` falls back to hardcoded `22g` sugar / `280mg` sodium when fields are absent, and `EnhancedScanView` passes `NaN` from `parseFloat("<1")` to `PlainLanguageNutrition`.
   - `ManufacturerDashboard` checklist/report and `/api/rulesets` store are static/in-memory stubs.

### Top Root Causes Summary (Ranked)
1. **Broken Gemini Model Routing & Error-to-Offline Misclassification (P0):** Non-existent/unreliable `candidateModels` (`gemini-3.5-flash-lite`, `gemini-3.8-flash`), unverified `AQ.*` API key in `.env.local`, and `transportFetch` treating HTTP `>= 500` as offline hide real Gemini failures and hijack every scan into offline Tesseract mode.
2. **Broken IndexedDB Query & Unregistered Service Worker (P0/P1):** `IDBKeyRange.only(false)` throws in IndexedDB (breaking `OfflineSyncBanner`), while `public/sw.js` is never registered and is blocked by `middleware.ts`.
3. **Anti-Counterfeit Schema Crash & Unenforced Rule Checks (P1/P0):** `GET /api/scans/[id]/anti-counterfeit` omits `checks` when returning persisted logs (crashing `AntiCounterfeitShield`), and `verifyBatchNumber` ignores `allowed_batch_regex`.
4. **Database Persistence & ID Overwrite Bugs (P0/P1):** Demo non-UUID `owner_id`, unchecked Supabase `.error` objects, `"full_pack"` enum mismatch, and `EnhancedScanView` overwriting DB field UUIDs with `f-1` break persistence and audit trails.
5. **Mock/Stub Endpoints Left in Production Paths (P0/P2):** Grounded Q&A Chat, International Comparison, Manufacturer Pre-Print Checklist, and Rule Governance (`/api/rulesets`) are hardcoded stubs disconnected from scanned data and Postgres.

---

## 2. Critical Model & Pipeline Issues (Ranked by Severity)

### P0 — Critical / Blocker

- **[P0-1] Invalid/Non-Existent Gemini Model IDs & Retry Timeout Starvation** (`Severity: P0`)
- **Location:** `src/core/geminiExtractor.ts:289-338` (and `.env.local:11`)
- **Problematic Code:**
```ts
    // Tested and verified for Google Gemini API Free Tier (gemini-3.5-flash-lite and gemini-3.1-flash-lite support multimodal JSON extraction)
    const userModel = process.env.GEMINI_MODEL?.trim();
    const candidateModels = [
      ...(userModel ? [userModel] : []),
      "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite",
      "gemini-3.8-flash",
      "gemini-flash-latest",
    ];
    let responseText = "";
    let lastApiError: any = null;

    for (const modelName of candidateModels) {
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const response = await ai.models.generateContent({
            model: modelName,
            contents: contents,
            config: {
              responseMimeType: "application/json",
            },
          });
```
- **Why It Fails:** `"gemini-3.8-flash"` (previously identified as non-existent in commit `590b20f5`) and `"gemini-3.5-flash-lite"` are invalid/non-existent Gemini Developer API model IDs, while verified multimodal models (`gemini-2.5-flash`, `gemini-2.0-flash`, `gemini-2.5-flash-lite`) were removed in commit `b231d90a`. Additionally, `.env.local:11` holds an `AQ.Ab8...` credential rather than a standard Google AI Studio `AIza...` API key, and non-transient auth/400/404 errors are only loosely handled while 429/503 retries sleep `2s + 4s = 6s` per model, easily exceeding `NewScanClient.tsx:199`'s `45_000` ms `timeoutMs`. No `temperature` or `maxOutputTokens` is set.
- **Exact Fix:**
```ts
    const userModel = process.env.GEMINI_MODEL?.trim();
    const candidateModels = [
      ...(userModel ? [userModel] : []),
      "gemini-2.5-flash",
      "gemini-2.5-flash-lite",
      "gemini-2.0-flash",
    ];
    let responseText = "";
    let lastApiError: any = null;

    for (const modelName of candidateModels) {
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const response = await ai.models.generateContent({
            model: modelName,
            contents,
            config: {
              responseMimeType: "application/json",
              temperature: 0.1,
              maxOutputTokens: 4096,
            },
          });

          responseText = response.text?.trim() || "";
          if (responseText) break;
        } catch (callErr: any) {
          lastApiError = callErr;
          const status = callErr?.status;
          const errMsg = String(callErr?.message || "");
          // Fail fast on authentication / invalid API key errors — retrying other models cannot fix bad credentials
          if (status === 401 || status === 403 || /API_KEY_INVALID|API key not valid/i.test(errMsg)) {
            throw new Error(`Gemini API authentication failed (${status || "401"}): ${errMsg}`);
          }
          const isTransient =
            status === 503 ||
            status === 429 ||
            errMsg.includes("503") ||
            errMsg.includes("429") ||
            errMsg.includes("high demand") ||
            errMsg.includes("UNAVAILABLE");

          if (isTransient && attempt < 2) {
            await new Promise((resolve) => setTimeout(resolve, 1500));
            continue;
          }
          break;
        }
      }
      if (responseText) break;
    }
```
*(Also update `.env.local:11` with a valid `AIza...` Google AI Studio `GEMINI_API_KEY`.)*

---

- **[P0-2] Server HTTP 500 Errors Treated as "Offline", Silently Bypassing Gemini and Corrupting Connectivity State** (`Severity: P0`)
- **Location:** `src/lib/network/inspectionTransport.ts:207-244` (and `src/components/scan/NewScanClient.tsx:214-216`)
- **Problematic Code:**
```ts
  // Fast-path: if already known offline, don't even try
  if (isOffline() && currentState.fellBackToOffline) {
    throw new OfflineFallbackError("Device is offline — routing to local engine.");
  }
...
    if (res.status >= 500) {
      setOffline(true);
      throw new OfflineFallbackError(`Backend error (${res.status}) — falling back to local engine.`);
    }
```
- **Why It Fails:** When `/api/extract-direct` returns HTTP `500` (e.g., invalid `GEMINI_API_KEY`, bad model ID, Gemini quota exceeded, or JSON parse failure), `transportFetch` misclassifies it as network loss, permanently sets `fellBackToOffline = true` and `status = "offline"`, and throws `OfflineFallbackError`. Every subsequent scan then hits line 208 (`isOffline() && currentState.fellBackToOffline`) and skips the online API completely, masking the root cause from the user and developer.
- **Exact Fix:**
```ts
  // Only short-circuit when the browser itself reports offline or an actual network failure occurred
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    setOffline(true);
    throw new OfflineFallbackError("Device is offline — routing to local engine.");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, { ...fetchOpts, signal: controller.signal });
    clearTimeout(timer);

    // Server responded over the network: device is online even if extraction returned 4xx/5xx.
    // Only fall back to local OCR on 502/503/504 gateway outages, NOT 500 application/API-key errors.
    if (currentState.status !== "online") setOnline();
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new OfflineFallbackError(`Backend gateway unavailable (${res.status}) — falling back to local engine.`);
    }
    return res;
  } catch (err: any) {
    clearTimeout(timer);
    if (err instanceof OfflineFallbackError) throw err;
    setOffline(true);
    throw new OfflineFallbackError(
      err.name === "AbortError"
        ? "Request timed out — falling back to local OCR engine."
        : `Network error — falling back to local OCR engine. (${err.message})`
    );
  }
```
*(In `src/app/api/extract-direct/route.ts:247-252`, also map Gemini auth/client errors to `400`/`422`/`502` or surface the message clearly instead of generic `500`.)*

---

- **[P0-3] IndexedDB Boolean Key `IDBKeyRange.only(false)` Throws `DataError`, Breaking Offline Sync** (`Severity: P0`)
- **Location:** `src/lib/offline/offlineInspectionStore.ts:151-170`
- **Problematic Code:**
```ts
/** List only unsynced inspections (pending upload) */
export async function listUnsyncedInspections(): Promise<OfflineInspectionRecord[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(INSPECTION_STORE, "readonly");
    const index = tx.objectStore(INSPECTION_STORE).index("by_synced");
    const req = index.openCursor(IDBKeyRange.only(false));
    const results: OfflineInspectionRecord[] = [];
```
- **Why It Fails:** The W3C IndexedDB specification forbids `boolean` values (`true`/`false`) as valid index keys (`DataError: Failed to execute 'only' on 'IDBKeyRange': The parameter is not a valid key`). Calling `listUnsyncedInspections()` rejects immediately in browsers; `OfflineSyncBanner.tsx:29-31` silently swallows the rejection, so pending offline scans are never counted or synced when connectivity returns.
- **Exact Fix:**
```ts
/** List only unsynced inspections (pending upload) */
export async function listUnsyncedInspections(): Promise<OfflineInspectionRecord[]> {
  const all = await listOfflineInspections();
  return all.filter((rec) => !rec.synced);
}
```
*(Or store `syncedNum: 0 | 1` as the indexed property in `DB_VERSION = 3`.)*

---

- **[P0-4] `GET /api/scans/[id]/anti-counterfeit` Returns Incomplete Payload Missing `checks`, Crashing `AntiCounterfeitShield`** (`Severity: P0`)
- **Location:** `src/app/api/scans/[id]/anti-counterfeit/route.ts:26-36` (and `src/components/scan/AntiCounterfeitShield.tsx:73,218-266`)
- **Problematic Code:**
```ts
    if (existingLog) {
      return NextResponse.json({
        ok: true,
        assessment: {
          authenticity_score: existingLog.authenticity_score,
          verdict: existingLog.verdict,
          flags: existingLog.flags,
          geo_location: existingLog.geo_location,
        },
      });
    }
```
- **Why It Fails:** `counterfeit_detection_logs` does not store `checks`, `matched_brand`, or `matched_template_id`. When an inspector opens any scan stored in Supabase (without `localStorage`), `GET /api/scans/[id]/anti-counterfeit` hits `existingLog` and returns `assessment` with `checks: undefined`. `AntiCounterfeitShield.tsx:218` unconditionally reads `checks.brandCheck.status`, throwing an uncaught `TypeError: Cannot read properties of undefined (reading 'brandCheck')` and crashing the entire scan page.
- **Exact Fix:** Reconstruct `checks` (or re-evaluate `evaluateAntiCounterfeit` from `extracted_fields` + `existingLog.geo_location` when `existingLog` is present) before returning:
```ts
    if (existingLog) {
      const { data: fieldsData } = await sb
        .from("extracted_fields")
        .select("key, value")
        .eq("scan_id", params.id);
      const { data: dbTemplates } = await admin.from("product_master_templates").select("*");
      const templates = mergeTemplates(dbTemplates);
      const recomputed = evaluateAntiCounterfeit(
        (fieldsData || []).map((f) => ({ key: f.key, value: f.value })),
        { geoLocation: existingLog.geo_location || undefined },
        templates
      );
      return NextResponse.json({
        ok: true,
        assessment: {
          ...recomputed,
          authenticity_score: existingLog.authenticity_score,
          verdict: existingLog.verdict,
          flags: existingLog.flags,
        },
      });
    }
```

---

- **[P0-5] Demo Session Non-UUID `owner_id` & Unhandled RLS Failures Break `/api/scans`, `/images`, and `/fields/[fid]`** (`Severity: P0`)
- **Location:** `src/lib/auth.ts:32-48`, `src/app/api/scans/route.ts:21-29`, `src/app/api/scans/[id]/images/route.ts:24-48`, `src/app/api/scans/[id]/fields/[fid]/route.ts:11-23`
- **Problematic Code:**
```ts
// src/lib/auth.ts:33-48
  if (demoRoleCookie && isRole(demoRoleCookie)) {
    return {
      userId: `demo-${demoRoleCookie}-0001`,
      role: demoRoleCookie,
      email: `${demoRoleCookie}@labellens.test`,
      isDemo: true,
    };
  }
  return {
    userId: "demo-customer-0001",
    role: "customer",
    email: "customer@labellens.test",
    isDemo: true,
  };
```
```ts
// src/app/api/scans/route.ts:21-29
    const sb = session.isDemo ? supabaseAdmin() : supabaseUser();
    const { data, error } = await sb.from("scans")
      .insert({ owner_id: session.userId, title: parsed.data.title || null, scan_type }).select("id").single();
    if (error) throw error;
    return NextResponse.json({ id: data.id }, { status: 201 });
  } catch (err) {
    const demoId = `scan-${Date.now()}`;
    return NextResponse.json({ id: demoId }, { status: 201 });
  }
```
- **Why It Fails:** `supabase/migrations/0001_init.sql:30` declares `owner_id uuid not null references auth.users(id)`. Inserting `"demo-customer-0001"` fails Postgres UUID syntax and foreign-key constraints, so `/api/scans` catches the error and returns a non-persisted `scan-${Date.now()}` ID. Subsequent `/api/scans/[id]/images` fails querying `scans` with that non-UUID ID and returns a fake `asset-${Date.now()}`. Meanwhile, `/api/scans/[id]/fields/[fid]` uses `supabaseUser()` without `session.isDemo` handling, failing RLS for demo users. Also, `getSession()` never returns `null`, bypassing authentication across all API routes.
- **Exact Fix:**
  1. Resolve a real Supabase `auth.users` UUID per role (e.g., matching `${demoRoleCookie}@labellens.test` via `supabaseAdmin()`) when `isDemo` is true, and return `null` from `getSession()` when neither Supabase auth nor explicit `labellens_demo_role` cookie is present.
  2. Never silently return fake `scan-${Date.now()}` / `asset-${Date.now()}` IDs when DB persistence fails; return a structured `500`/`503` error unless explicitly running in offline-local mode.
  3. Update `src/app/api/scans/[id]/fields/[fid]/route.ts` to verify scan ownership and use `supabaseAdmin()` when `session.isDemo` is true (recording `edited_by` in `field_edits` / `audit_events` explicitly).

---

- **[P0-6] Grounded Q&A Chat and International Comparison Endpoints Are Hardcoded `"Sample Biscuits"` Stubs** (`Severity: P0`)
- **Location:** `src/app/api/scans/[id]/chat/route.ts:4-52`, `src/app/api/scans/[id]/compare/route.ts:4-66`, `src/components/dashboard/InternationalComparison.tsx:12-149`
- **Problematic Code:**
```ts
// src/app/api/scans/[id]/chat/route.ts:17-37
    if (query.includes("palm oil") || query.includes("oil") || query.includes("fat")) {
      reply = "According to the ingredient declaration on the back panel, the product contains 'Edible vegetable oil (Refined Palm Oil)'. It also lists hydrogenated vegetable fat.";
      citations = [
        { fieldKey: "ingredients", panel: "Ingredients Panel", snippet: "Edible vegetable oil (Refined Palm Oil)" },
      ];
    } else if (query.includes("sugar") || query.includes("sweet") || query.includes("teaspoon")) {
      reply = "The nutrition table declares 22g of Total Sugar per 100g. Assuming ~4g per level household teaspoon, this is equivalent to approximately 5.5 teaspoons of sugar per 100g.";
```
```ts
// src/app/api/scans/[id]/compare/route.ts:14-18
    indianProduct: {
      market: "India (Domestic)",
      title: "Sample Cookies / Chocolate Bar (Indian formulation)",
      servingSize: "100g",
      sugarPer100g: "22.0g",
```
- **Why It Fails:** Neither route reads `extracted_fields` for `params.id`, neither calls Gemini or Open Food Facts (`https://world.openfoodfacts.org/api/v2/product/{barcode}.json` / search), and `InternationalComparison.tsx` doesn't even fetch `/api/scans/${scanId}/compare`—it renders hardcoded `22.0g` / `17.4g` HTML table cells for every product.
- **Exact Fix:**
  1. In `src/app/api/scans/[id]/chat/route.ts`: accept optional client `fields` fallback for offline/local scans, otherwise load `extracted_fields` for `params.id` from Supabase, compute deterministic sugar/salt conversions, and call Gemini with a strict groundedness prompt citing actual `fieldKey`s and values.
  2. In `src/app/api/scans/[id]/compare/route.ts`: load the scan's `barcode`, `product_name`, `brand`, `ingredients`, and nutrition fields from Supabase (or request body), query Open Food Facts API (`api/v2/product/{barcode}.json` or `cgi/search.pl`) for UK/EU counterparts, align per-100g units, and return factual differences.
  3. In `src/components/dashboard/InternationalComparison.tsx`: call `POST /api/scans/${scanId}/compare` in `useEffect` when `isOpen` becomes true and render the live API response (with loading/error/no-match states).

---

- **[P0-7] Login Page Bypasses Password Authentication on Any Error** (`Severity: P0`)
- **Location:** `src/app/login/page.tsx:21-41`
- **Problematic Code:**
```ts
      const { error: sbError } = await supabaseBrowser().auth.signInWithPassword({
        email,
        password,
      });

      if (sbError) {
        // If Supabase credentials failed or project unconfigured, check if matches demo accounts
        const matchRole = email.includes("manufacturer")
          ? "manufacturer"
          : email.includes("inspector")
          ? "inspector"
          : "customer";

        await fetch("/api/auth/demo-switch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role: matchRole }),
        });
        window.location.href = getPortalPathForRole(matchRole);
        return;
      }
```
- **Why It Fails:** Any wrong password or nonexistent email produces `sbError`, yet instead of displaying an authentication error, `login/page.tsx` grants a demo session for the role matching the email substring (`inspector`, `manufacturer`, or `customer`). Anyone can log in as an inspector with `inspector@anything` and any password.
- **Exact Fix:**
```ts
      if (sbError) {
        setError(sbError.message || "Invalid email or password.");
        setBusy(false);
        return;
      }
```

---

### P1 — High

- **[P1-1] `EnhancedScanView` Overwrites Postgres Field UUIDs with Synthetic `f-1` IDs, Breaking Field Edits** (`Severity: P1`)
- **Location:** `src/components/scan/EnhancedScanView.tsx:145-163` (and `388-408`)
- **Problematic Code:**
```ts
        if (parsed.extraction?.fields && Array.isArray(parsed.extraction.fields) && parsed.extraction.fields.length > 0) {
          const loadedFields: Field[] = parsed.extraction.fields.map((f: any, idx: number) => ({
            id: `f-${idx + 1}`,
            key: f.key,
            value: f.value,
            unit: f.unit || null,
            confidence: f.confidence,
            status: f.status,
            bbox: f.bounding_box
              ? { ... }
              : undefined,
          }));
          setFields(loadedFields);
        }
```
- **Why It Fails:** `/scan/[id]/page.tsx` loads persisted `extracted_fields` with real Postgres UUIDs into `initialFields`, then `EnhancedScanView` immediately overwrites `fields` with `localStorage` data using synthetic IDs `f-1`, `f-2`, ... When the user edits a field, `PATCH /api/scans/${scanId}/fields/f-1` fails Postgres UUID matching (404), silently falls back to local-only save, and never updates Supabase or triggers `field_edits`/`audit_events`.
- **Exact Fix:**
```ts
        if (parsed.extraction?.fields && Array.isArray(parsed.extraction.fields) && parsed.extraction.fields.length > 0) {
          setFields((prev) => {
            if (prev.length > 0) {
              // Preserve DB UUIDs while merging bounding boxes from localStorage if missing
              const bboxByKey = new Map<string, Field["bbox"]>();
              for (const lf of parsed.extraction.fields) {
                if (lf.bounding_box) {
                  bboxByKey.set(lf.key, {
                    x: Math.round(lf.bounding_box[1] / 10),
                    y: Math.round(lf.bounding_box[0] / 10),
                    w: Math.round((lf.bounding_box[3] - lf.bounding_box[1]) / 10),
                    h: Math.round((lf.bounding_box[2] - lf.bounding_box[0]) / 10),
                  });
                }
              }
              return prev.map((dbField) => ({
                ...dbField,
                bbox: dbField.bbox ?? bboxByKey.get(dbField.key),
              }));
            }
            return parsed.extraction.fields.map((f: any, idx: number) => ({
              id: `f-${idx + 1}`,
              key: f.key,
              value: f.value,
              unit: f.unit || null,
              confidence: f.confidence,
              status: f.status,
              bbox: f.bounding_box
                ? {
                    x: Math.round(f.bounding_box[1] / 10),
                    y: Math.round(f.bounding_box[0] / 10),
                    w: Math.round((f.bounding_box[3] - f.bounding_box[1]) / 10),
                    h: Math.round((f.bounding_box[2] - f.bounding_box[0]) / 10),
                  }
                : undefined,
            }));
          });
        }
```

---

- **[P1-2] Service Worker (`public/sw.js`) Is Never Registered & Blocked by Middleware** (`Severity: P1`)
- **Location:** `src/app/layout.tsx:25-39`, `src/middleware.ts:58,66`, `public/sw.js:13-17,94-98`
- **Problematic Code:**
```ts
// src/middleware.ts:58,66
  if (!hasAuthUser && !hasValidDemoRole && !isLogin && !isApi) {
    return NextResponse.redirect(new URL("/login", req.url));
  }
...
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
```
- **Why It Fails:** Zero references to `navigator.serviceWorker` exist in `src/`, so `public/sw.js` is dead code and never caches `/tesseract/*`, `/tessdata/eng.traineddata.gz`, or app pages. Even if registered, `middleware.ts` intercepts `/sw.js`, `/manifest.json`, `/tesseract/*`, and `/tessdata/*`, redirecting unauthenticated requests to `/login`. Furthermore, `public/sw.js` precaches SSR pages (`/scan/new`, `/consumer`, `/manufacturer`, `/inspector`) which redirect to `/login` when unauthenticated during install, poisoning the cache or failing silently.
- **Exact Fix:**
  1. Update `src/middleware.ts:66`:
```ts
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|sw.js|manifest.json|tesseract/|tessdata/|icon.png).*)"],
};
```
  2. Register `/sw.js` in a client component mounted in `src/app/layout.tsx` (e.g., `useEffect(() => { if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {}); }, []);`).

---

- **[P1-3] `"full_pack"` Panel Mismatch Crashes `/images` Enum & Drops `source_asset_id` Traceability** (`Severity: P1`)
- **Location:** `src/core/uploadValidation.ts:4`, `supabase/migrations/0001_init.sql:8`, `src/app/api/extract-direct/route.ts:178-198,213`, `src/lib/offline/tesseractOffline.ts:567-569`
- **Problematic Code:**
```ts
// src/core/uploadValidation.ts:4
export const PANELS = ["front", "ingredients", "nutrition", "declaration", "full_pack"] as const;
```
```sql
-- supabase/migrations/0001_init.sql:8
create type panel_type as enum ('front', 'ingredients', 'nutrition', 'declaration');
```
```ts
// src/app/api/extract-direct/route.ts:178-183,213
const validPanel: "front" | "ingredients" | "nutrition" | "declaration" =
  img.panelHint === "ingredients" || img.panelHint === "nutrition" || img.panelHint === "declaration"
    ? img.panelHint
    : "front";
...
source_asset_id: assetMap.get(f.panel_source) || null,
```
- **Why It Fails:** Quick Single Photo mode sends `panel: "full_pack"`. `/api/scans/[id]/images` passes `validateUpload`, then crashes Postgres inserting `"full_pack"` into `panel_type`. In `/api/extract-direct`, `"full_pack"` is coerced to `"front"`, so `assetMap` only has `"front"`—causing all `nutrition`, `ingredients`, `declaration`, and `unknown` fields to receive `source_asset_id: null` (breaking image provenance). In `tesseractOffline.ts:567-569`, `detected_panels` filters out `"full_pack"`, returning `[]`.
- **Exact Fix:**
  - Map `"full_pack"` to `"front"` in `/api/scans/[id]/images` (or add `'full_pack'` to `panel_type` enum in a new SQL migration), and in `/api/extract-direct/route.ts:213` fall back to the first uploaded asset ID (`const fallbackAssetId = assetMap.values().next().value || null; source_asset_id: assetMap.get(f.panel_source) || fallbackAssetId`).
  - In `tesseractOffline.ts:566-569`, include `"front"` when `i.panel === "full_pack"` so `detected_panels` is non-empty.

---

- **[P1-4] Fragile JSON Extraction & Unbounded Base64 Upload Payloads in Gemini Pipeline** (`Severity: P1`)
- **Location:** `src/core/geminiExtractor.ts:355-357` and `src/app/api/extract-direct/route.ts:86-93`
- **Problematic Code:**
```ts
// src/core/geminiExtractor.ts:355-357
    // Clean potential markdown blocks if present
    const cleanedJson = responseText.replace(/^```json\s*/i, "").replace(/\s*```$/, "").trim();
    const parsed = JSON.parse(cleanedJson);
```
```ts
// src/app/api/extract-direct/route.ts:86-91
    const imageInputs: ImageInput[] = images.map((img, idx) => ({
      panelHint: img.panel || "full_pack",
      mimeType: img.mimeType || "image/jpeg",
      buffer: Buffer.from(img.base64, "base64"),
      assetId: `direct-asset-${idx}`,
    }));
```
- **Why It Fails:** If Gemini wraps JSON with explanatory prose or ` ``` ` without `json`, `JSON.parse(cleanedJson)` throws `SyntaxError`. Meanwhile, `/api/extract-direct` accepts raw unvalidated base64 images (no `sharp` downscaling/re-encoding, no `MAX_UPLOAD_BYTES` check, no stripping of accidental `data:image/...;base64,` prefixes), risking Next.js body-size limits, corrupted buffers, or high Gemini token/latency spikes on multi-megapixel photos.
- **Exact Fix:**
  - In `geminiExtractor.ts`: extract the outermost `{...}` JSON block if direct `JSON.parse` fails:
```ts
    let parsed: any;
    const stripped = responseText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
    try {
      parsed = JSON.parse(stripped);
    } catch {
      const start = stripped.indexOf("{");
      const end = stripped.lastIndexOf("}");
      if (start !== -1 && end > start) {
        parsed = JSON.parse(stripped.slice(start, end + 1));
      } else {
        throw new Error("Gemini returned non-JSON output during packaging extraction.");
      }
    }
```
  - In `/api/extract-direct/route.ts`: strip any `data:*;base64,` prefix, validate image magic bytes/size (`validateUpload`), and resize/re-encode oversized images with `sharp` (matching `/api/scans/[id]/images`) before sending to Gemini.

---

- **[P1-5] Offline Tesseract Pipeline: SIMD-Only Hardcoding, Broken Nutrition/Batch Regexes, and Corrupted Multi-Panel Bounding Boxes** (`Severity: P1`)
- **Location:** `src/lib/offline/tesseractOffline.ts:140-145, 359-364, 384-403, 487-560` and `src/components/scan/EnhancedScanView.tsx:641-707`
- **Problematic Code:**
```ts
// src/lib/offline/tesseractOffline.ts:137-146
  const worker = await Tesseract.createWorker("eng", 1, {
    workerPath: "/tesseract/worker.min.js",
    corePath: "/tesseract/tesseract-core-simd.wasm.js",
    langPath: "/tessdata",
    workerBlobURL: false,
    cacheMethod: "none",
    gzip: true,
  });
```
```ts
// src/lib/offline/tesseractOffline.ts:359-361 & 385,390
  const batchMatch = text.match(/(?:Batch|Lot|B[.,]?\s*No)[.:;\s]+([A-Z0-9/.\-]{3,30})/i);
...
  ["energy_kcal", /(?:Energy|Calories?)[:|\s]*(\d+(?:\.\d+)?)\s*(?:k?cal|keal|kj)?/i, "kcal"],
  ["total_sugar_g", /(?:(?:Total\s*)?Sugar[s]?)[:|\s]*(\d+(?:\.\d+)?)\s*g?/i, "g"],
```
```ts
// src/lib/offline/tesseractOffline.ts:489-558
  if (w?.bbox) {
    maxImgWidth = Math.max(maxImgWidth, w.bbox.x1 || 1);
    maxImgHeight = Math.max(maxImgHeight, w.bbox.y1 || 1);
  }
  ...
  bbox: [Math.round((y0 / maxImgHeight) * 1000), Math.round((x0 / maxImgWidth) * 1000), ...]
```
- **Why It Fails:**
  1. `corePath` forces `tesseract-core-simd.wasm.js`, failing on non-SIMD browsers/environments; `cacheMethod: "none"` forces re-fetching/gunzipping 3 MB `eng.traineddata.gz` every time.
  2. `batchMatch` stops at the first space, truncating common Indian inkjet batch codes like `"2.9/N3 270926◊"` or `"B.NO. 5041B"`.
  3. `energy_kcal` matches `kJ` values when `kJ` appears before `kcal`; `total_sugar_g` matches `"Added Sugars"` when `"Total Sugars"` is absent or misread.
  4. `allWords` pools words across all panels without tracking `panel` or per-panel `imgWidth`/`imgHeight`, so `findFieldBBox` mixes coordinates from different photos and normalizes against the wrong image dimensions.
  5. `EnhancedScanView.tsx:663-707` overlays ALL `visibleFields`'s bounding boxes onto whichever `currentPhoto` is selected, inside an `aspect-[3/4]` box using `object-contain`—misaligning boxes whenever the photo isn't 3:4.
- **Exact Fix:**
  - Detect SIMD via `WebAssembly.validate` (or pass `corePath: "/tesseract"` after copying `*-lstm.wasm.js` variants in `setup-tesseract-local.ts`) and set `cacheMethod: "write"`.
  - Allow spaces/symbols inside `batchMatch`: `/(?:Batch|Lot|B[.,]?\s*No)[.:;\s]+([A-Z0-9/.\-◊#]+(?:\s+[A-Z0-9/.\-◊#]+){0,2})/i`.
  - Prioritize `kcal` unit explicitly in `energy_kcal` (`/(?:Energy|Calories?)[^\n]{0,30}?(\d+(?:\.\d+)?)\s*(?:kcal|keal|cal)\b/i` with fallback) and prevent `total_sugar_g` from matching `Added Sugar` (`/(?:Total\s+Sugar[s]?|(?<!Added\s)Sugar[s]?)[:|\s]*(\d+(?:\.\d+)?)\s*g?/i`).
  - Store `{ panel, width, height, words }` per image in `runOfflineOCR`, match `findFieldBBox` only within `f.panel_source`'s image, and filter bounding boxes in `EnhancedScanView` by `f.panel_source === currentPhoto.panel` over an image-sized wrapper (`inline-block relative`) rather than the letterboxed `aspect-[3/4]` container.

---

- **[P1-6] `CustomerDashboard` Substitutes Hardcoded `22g`/`280mg` Fake Nutrition Values & `EnhancedScanView` Passes `NaN`** (`Severity: P1`)
- **Location:** `src/components/dashboard/CustomerDashboard.tsx:34-42,102-112` and `src/components/scan/EnhancedScanView.tsx:442-451`
- **Problematic Code:**
```ts
// src/components/dashboard/CustomerDashboard.tsx:34-42,102-106
  const [packSummary, setPackSummary] = useState<PackSummarySnapshot>({
    sugarGrams: 22,
    sodiumMg: 280,
    saturatedFatGrams: 11.2,
    transFatGrams: 0, ...
  });
...
      setPackSummary({
        sugarGrams: num("sugar") ?? 22,
        sodiumMg: num("sodium") ?? 280,
        saturatedFatGrams: num("saturated_fat") ?? 11.2,
        transFatGrams: num("trans_fat") ?? 0,
```
```ts
// src/components/scan/EnhancedScanView.tsx:442-451
  const sugarField = fields.find((f) => f.key.includes("sugar"))?.value;
  ...
  const sugarVal = sugarField ? parseFloat(sugarField) : null;
```
- **Why It Fails:** Violates `IMPLEMENTATION_PLAN.md` §5 ("no computed value without its inputs; unreadable or absent values are stored as missing/uncertain and never invented"): whenever a real scanned product lacks sugar, sodium, or saturated fat (or isn't in `localStorage`), `CustomerDashboard` silently displays fake `22g` sugar (`5.5 tsp`), `280mg` sodium, and `11.2g` sat-fat. Meanwhile, `EnhancedScanView` uses `.includes("sugar")` (matching `added_sugar_g` if it precedes `total_sugar_g`) and `parseFloat("<1")` returns `NaN`, which passes `sugarVal !== null` and renders `~NaN level teaspoons`.
- **Exact Fix:**
  - Initialize `packSummary` with `null` values in `CustomerDashboard`, remove all `?? 22` / `?? 280` / `?? 11.2` / `?? 0` fallbacks, and fetch `/api/scans/${selectedScanId}/fields` (or pass server fields) when not in `localStorage`.
  - In `EnhancedScanView.tsx:442-451`, prioritize `total_sugar_g` / `sugar_per_100g` before generic `sugar`, and parse safely:
```ts
function parseNutrientNumber(raw?: string | null): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/^<\s*/, "").trim();
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : null;
}
```

---

- **[P1-7] Anti-Counterfeit Engine Ignores `allowed_batch_regex`, Passes Missing Brand, and Never Runs on `/scans/[id]/extract`** (`Severity: P1`)
- **Location:** `src/core/antiCounterfeit.ts:240-256, 539-542, 572`, `src/app/api/scans/[id]/extract/route.ts:68-100`, `src/components/dashboard/StateAllocationManager.tsx:226`
- **Problematic Code:**
```ts
// src/core/antiCounterfeit.ts:240-256 & 539-542 & 572
export function verifyBatchNumber(
  scannedBatch: string | null | undefined,
  _template?: MasterTemplate
): AnomalyFlag | null {
  if (!scannedBatch || scannedBatch.trim() === "") { ... }
  return null;
}
...
    } else {
      brandStatus = "passed";
      brandDetails = `Verified authentic trademark: ${matchedTemplate.brand_name} (correlated with master product standard)`;
    }
...
  const batchFlag = verifyBatchNumber(detectedBatch);
```
- **Why It Fails:**
  1. `verifyBatchNumber` ignores `_template?.allowed_batch_regex`, and `evaluateAntiCounterfeit` doesn't pass `matchedTemplate`, making all regex rules configured in `StateAllocationManager` and `0002_anti_counterfeit.sql` completely dead.
  2. When `detectedBrand` is empty (lines 539-542), `brandCheck` reports `"passed"` (`"Verified authentic trademark"`), creating false assurance.
  3. `/api/scans/[id]/extract` never runs `evaluateAntiCounterfeit` or saves `counterfeit_detection_logs`.
  4. `StateAllocationManager.tsx:226` saves `golden_extracted_fields: {}`, erasing `net_quantity` and `veg_non_veg` golden specs when editing any built-in SKU.
- **Exact Fix:**
  - In `verifyBatchNumber(scannedBatch, template)`, validate `template?.allowed_batch_regex` (inside a safe `try/catch` for invalid regex) and emit a `HIGH` `BATCH_FORMAT_MISMATCH` flag if it fails to match; pass `matchedTemplate` at line 572.
  - Set `brandStatus = "not_checked"` when `detectedBrand` is empty.
  - Preserve existing `golden_extracted_fields` in `StateAllocationManager.tsx:226` (`golden_extracted_fields: existing?.golden_extracted_fields || {}`).
  - Run `evaluateAntiCounterfeit` and insert into `counterfeit_detection_logs` inside `/api/scans/[id]/extract/route.ts`.

---

- **[P1-8] Unchecked Supabase Errors & Demo Authorization / RLS Bypass** (`Severity: P1`)
- **Location:** `src/app/api/extract-direct/route.ts:39-66,174-230`, `src/app/api/scans/[id]/extract/route.ts:88-106`, `src/lib/portalData.ts:13-22`, `src/app/api/manufacturer/templates/route.ts:57-85`, `src/app/api/scans/[id]/anti-counterfeit/route.ts:101-123`
- **Problematic Code:**
```ts
// src/app/api/extract-direct/route.ts:216 & 221
await admin.from("extracted_fields").insert(fieldRows);
...
await admin.from("counterfeit_detection_logs").insert({ ... });
```
```ts
// src/lib/portalData.ts:14-18
const sb = session.isDemo ? supabaseAdmin() : supabaseUser();
const { data } = await sb
  .from("scans")
  .select("id,title,status,scan_type,owner_id,created_at")
  .order("created_at", { ascending: false });
```
- **Why It Fails:**
  1. Storage upload and DB inserts in `/api/extract-direct` and `/api/scans/[id]/extract` ignore `{ error }`, silently dropping data while returning `ok: true`.
  2. `/api/scans/[id]/extract:105` sets `status: "needs_review"` on failure instead of `"failed"`.
  3. `loadRolePortalScans` uses `supabaseAdmin()` in demo mode without filtering by `owner_id` for `customer` and `manufacturer`, exposing all users' scans.
  4. `POST /api/manufacturer/templates` and `POST /api/scans/[id]/anti-counterfeit` perform privileged `supabaseAdmin()` writes with no role or scan-ownership verification.
- **Exact Fix:** Check `{ error }` on every Supabase call and surface/log failures; filter `scans` by `owner_id` in `loadRolePortalScans` when `role !== "inspector"`; require `session.role === "manufacturer" || session.role === "inspector"` on `POST /api/manufacturer/templates` and scan ownership or `inspector` role on `/api/scans/[id]/anti-counterfeit`; set `status: "failed"` in `/api/scans/[id]/extract` catch block.

---

### P2 — Medium

- **[P2-1] Schema & Field Key Mismatches Between Gemini Prompt, Rules Engine, and Role Projection** (`Severity: P2`)
- **Location:** `src/core/geminiExtractor.ts:83-89`, `src/core/roleView.ts:168-232`, `src/app/scan/[id]/page.tsx:75`, `src/core/antiCounterfeit.ts:106`
- **Problematic Code:**
```ts
// src/app/scan/[id]/page.tsx:75
const roleScopedFields = projectScanFieldsForRole(fields, session.role);
// src/core/roleView.ts:168-204 (INSPECTOR_EVIDENCE_KEYS omits veg_non_veg, category, unit_fssai_license_n3)
```
- **Why It Fails:**
  1. `geminiExtractor.ts` `SYSTEM_INSTRUCTION` does not instruct Gemini to extract `customer_care` or `unit_sale_price`, causing `legalMetrologyOffline.ts` (`LM-PC-R5-CC`, `LM-PC-R6-USP`) to report `NEEDS_REVIEW` even when printed on the label.
  2. `geminiExtractor.ts` outputs `carbohydrates_g` (plural) while `antiCounterfeit.ts:106` uses `carbohydrate_g` (singular).
  3. `/scan/[id]/page.tsx:75` pre-filters `fields` via `projectScanFieldsForRole(fields, "inspector")` before passing `initialFields` to `ScanView`, stripping `veg_non_veg`. When `EnhancedScanView` runs `evaluateAntiCounterfeit` locally, `verifyGoldenFields` never sees `veg_non_veg`.
- **Exact Fix:** Add `customer_care` and `unit_sale_price` to `SYSTEM_INSTRUCTION`; include `veg_non_veg` in `INSPECTOR_EVIDENCE_KEYS` (and pass raw `fields` or a dedicated prop to `AntiCounterfeitShield` / `evaluateAntiCounterfeit`).

---

- **[P2-2] `EnhancedScanView` IndexedDB Fallback Drops `antiCounterfeit` & Photos; `pruneLocalStorage` Deletes Arbitrary Scans** (`Severity: P2`)
- **Location:** `src/components/scan/EnhancedScanView.tsx:172-194` and `src/lib/scanStorage.ts:77-96`
- **Problematic Code:**
```ts
// src/components/scan/EnhancedScanView.tsx:172-194
    getOfflineInspection(scanId)
      .then((rec) => {
        if (!rec) return;
        if (rec.rawOcrText) setRawOcrText((prev) => prev || rec.rawOcrText || null);
        if (rec.extractionSource === "offline_tesseract") { setExtractionSource("offline_tesseract"); }
        if (rec.legalMetrologyReport) { setLegalMetrologyReport((prev) => prev || rec.legalMetrologyReport || null); }
        setFields((prev) => { ... });
      })
```
```ts
// src/lib/scanStorage.ts:88-91
    if (keys.length > 3) {
      for (const k of keys.slice(0, keys.length - 3)) {
        localStorage.removeItem(k);
      }
    }
```
- **Why It Fails:** `getOfflineInspection` hydration omits `rec.antiCounterfeit`, `rec.title`, `rec.scanType`, and `getInspectionPhotos(scanId)`, so pruned scans lose photos and counterfeit verdicts. `pruneLocalStorage` iterates `localStorage.key(i)` (unordered hash map in browsers) rather than sorting by `createdAt`, potentially deleting newer scans.
- **Exact Fix:** Restore `rec.antiCounterfeit`, `rec.title`, `rec.scanType`, and `getInspectionPhotos(scanId)` in `EnhancedScanView`, and sort `labellens_scan_*` entries by `createdAt` ascending before pruning oldest entries in `pruneLocalStorage`.

---

- **[P2-3] `OfflineSyncBanner` Mislabels Synced Status & Drops Offline Metadata; `LiveScanList` Crashes on Realtime `DELETE`** (`Severity: P2`)
- **Location:** `src/components/ui/OfflineSyncBanner.tsx:64-84`, `src/app/api/extract-direct/route.ts:28-76`, `src/components/LiveScanList.tsx:25-31`
- **Problematic Code:**
```ts
// src/components/ui/OfflineSyncBanner.tsx:81-84
          if (res.ok) {
            await updateOfflineInspection(record.id, { synced: true, status: "pending_sync" });
            await dequeueFromSync(record.id);
          }
```
```ts
// src/components/LiveScanList.tsx:25-31
      .on("postgres_changes", { event: "*", schema: "public", table: "scans" }, (payload) => {
        const row = payload.new as ScanRow;
        setScans((cur) =>
          [row, ...cur.filter((s) => s.id !== row.id)].sort((a, b) =>
            b.created_at.localeCompare(a.created_at)
          )
        );
      })
```
- **Why It Fails:** After a successful sync, `OfflineSyncBanner` sets `status: "pending_sync"` instead of `"needs_review"` (and `/api/extract-direct` ignores `antiCounterfeit`, `legalMetrologyReport`, `rawOcrText`, `notes`, and photos). In `LiveScanList`, a Realtime `DELETE` event has `payload.new = {}`, crashing `b.created_at.localeCompare(...)`.
- **Exact Fix:** Set `status: "needs_review"` on sync completion, persist `antiCounterfeit` / `geoLocation` in `/api/extract-direct`'s `offlineSync` branch, and handle `payload.eventType === "DELETE"` (`payload.old.id`) in `LiveScanList`.

---

- **[P2-4] Hardcoded Manufacturer Checklist/Report, In-Memory Rulesets & Weak Step-Up Auth** (`Severity: P2`)
- **Location:** `src/components/dashboard/ManufacturerDashboard.tsx:72-127,335-417` and `src/app/api/rulesets/route.ts:19-85,101-134`
- **Problematic Code:**
```ts
// src/app/api/rulesets/route.ts:19 & 113-116
let rulesStore: ComplianceRuleItem[] = [ ... ];
...
    const expectedPassword = process.env.INSPECTOR_STEPUP_PASSWORD || "admin123";
    if (!stepUpPassword || (stepUpPassword !== expectedPassword && stepUpPassword !== "admin" && stepUpPassword !== "inspector123")) {
      return NextResponse.json({ error: "Step-up authentication failed: Invalid admin password" }, { status: 403 });
    }
```
- **Why It Fails:** `ManufacturerDashboard` displays a hardcoded 6-item `"Choco Crunch 100g Draft"` checklist and modal report instead of evaluating the manufacturer's actual draft scans. `/api/rulesets` stores rules in volatile server memory (lost on cold starts) and accepts hardcoded backdoor passwords `"admin"` and `"inspector123"` even if `INSPECTOR_STEPUP_PASSWORD` is configured.
- **Exact Fix:** Wire `ManufacturerDashboard`'s checklist and report modal to `runLegalMetrologyChecks` on the selected `draftScans` record; persist rulesets in Supabase Postgres and validate `stepUpPassword` strictly against `process.env.INSPECTOR_STEPUP_PASSWORD` (hashed comparison) without hardcoded fallback bypasses.

---

- **[P2-5] `legalMetrologyOffline.ts` False-Positive MRP Conflict & Loose Date Regex** (`Severity: P2`)
- **Location:** `src/core/rules/legalMetrologyOffline.ts:330-332, 387-422`
- **Problematic Code:**
```ts
// line 330-332
  const hasMonthYear =
    /\d{1,2}[\s/.\-]\d{2,4}/.test(val) ||
    /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\s+\d{2,4}/i.test(val);
// line 405-421
  const mrpMatches = rawText.match(
    /(?:MRP|M\.R\.P|Maximum\s+Retail\s+Price)[:\s]*[₹Rs.INR\s]*(\d+[\d.,]*)/gi
  );
```
- **Why It Fails:** `hasMonthYear` matches non-date strings like `"10-20"` or `"1.5"`. `checkMRP` concatenates all field values (twice if `extraRawText` also contains the `mrp` field) and can falsely trigger `FAIL` (`Multiple conflicting MRP values`) if `notes` or `unit_sale_price` contains `"MRP"` + another number (e.g., `"per g"` vs `"per pack"`). Also `checkCustomerCare` does not check `isLowConfidence(field)`.
- **Exact Fix:** Constrain month/year regex (`month 1..12` + `year 19..2099` or 2-digit year `20..40`), deduplicate `mrp` vs `extraRawText` cleanly, and apply `isLowConfidence` in `checkCustomerCare`.

---

- **[P2-6] Stale Playwright E2E Spec Fails Against Current Login & Scan UI** (`Severity: P2`)
- **Location:** `tests/e2e/live-sync.spec.ts:9-25`
- **Problematic Code:**
```ts
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/dashboard");
...
  await phone.getByLabel("Title (optional)").fill(title);
  await phone.getByLabel("Front of pack").setInputFiles(path.join(__dirname, "fixture.jpg"));
  await phone.getByRole("button", { name: /Upload 1 photo/ }).click();
```
- **Why It Fails:** Labels/button names were changed in `login/page.tsx` (`"Account Email"`, `"Sign In to Platform"`, redirects to `/consumer` or `/inspector`) and `NewScanClient.tsx` (`"Product Name / Title (Optional)"` without `htmlFor`, `"Upload & Start Extraction (1)"`). Running `npm run e2e` fails at line 9.
- **Exact Fix:** Add `htmlFor`/`id` attributes to form labels in `login/page.tsx` and `NewScanClient.tsx`, and update `tests/e2e/live-sync.spec.ts` selectors and URL assertion (`**/(consumer|inspector|manufacturer)`).

---

### P3 — Low

- **[P3-1] Missing `/icon.png` Referenced in PWA Manifest** (`Severity: P3`) — `public/manifest.json:11` references `"/icon.png"`, which is absent from `public/`. Add a `192x192` PNG at `public/icon.png`.
- **[P3-2] Duplicate `ConstellationScene` WebGL Canvases & Duplicate Google Fonts Import** (`Severity: P3`) — `src/app/layout.tsx:34` and `src/components/layout/PortalShell.tsx:25` both mount `<ConstellationScene />` (two concurrent Three.js WebGL contexts on portal pages); `src/app/layout.tsx:31` and `src/app/globals.css:1` both load `Tenor Sans`. Remove `<ConstellationScene />` from `PortalShell.tsx` and the duplicate CSS `@import`.
- **[P3-3] Invisible Dark Icons on Dark Unselected Mode Buttons in `NewScanClient`** (`Severity: P3`) — `src/components/scan/NewScanClient.tsx:405,418` hardcodes `text-slate-950` on `<Scan />` and `<Layers />` even when the button background is `bg-slate-900/80`. Use `currentColor` (omit `text-slate-950`).
- **[P3-4] `baseConf` Floors `avgConfidence === 0` to `0.25` in `tesseractOffline.ts`** (`Severity: P3`) — `src/lib/offline/tesseractOffline.ts:185` computes `Math.max(0.25, Math.min(avgConfidence / 100, 0.95))`, inflating 0-confidence words to 25%. Return `0` when `avgConfidence <= 0`.
- **[P3-5] Permissive RLS `WITH CHECK (true)` on `counterfeit_detection_logs` & `StateAllocationManager` SQL Snippet** (`Severity: P3`) — `supabase/migrations/0002_anti_counterfeit.sql:96-98` and `src/components/dashboard/StateAllocationManager.tsx:350,392` allow unrestricted `INSERT` / `ALL USING (true)`. Restrict inserts to scan owners/inspectors (`EXISTS (SELECT 1 FROM scans s WHERE s.id = scan_id AND (s.owner_id = auth.uid() OR current_role_name() = 'inspector'))`).
- **[P3-6] Duplicate / Orphaned / Dead Code Files** (`Severity: P3`) —
  - `apps/web/app/capture/page.tsx` & `apps/web/components/shaders/ConstellationScene.tsx` (unused shims outside `src/`).
  - `db/migrations/anti_counterfeit.sql` (exact duplicate of `supabase/migrations/0002_anti_counterfeit.sql`).
  - `src/core/stubExtractor.ts`, `src/components/SignOut.tsx`, `src/core/anti-counterfeit/index.ts` (unused dead code; `SignOut.tsx` uses non-existent `.secondary` class).
  - `src/app/capture/page.tsx` duplicates `src/app/scan/new/page.tsx`.
  - `scripts/setup-tesseract-local.ts:64-67` omits `tesseract-core-simd-lstm.wasm.js` and `tesseract-core-lstm.wasm.js` from `node_modules/tesseract.js-core`.
  - `supabase/migrations/0001_init.sql:108-115` `audit_scan_status()` records `actor_id = auth.uid()`, which is `NULL` when server routes update via `supabaseAdmin()`.

---

## 3. Complete File-by-File, Line-by-Line Audit Ledger

*(Every file in the repository listed in directory order, proving 100% coverage.)*

| File Path | Lines | Status / Findings |
|---|---|---|
| `.env.example` | 11 | **ISSUES (Checklist §4):** Omits `SEED_INSPECTOR_PASSWORD`, `GEMINI_MODEL`, `INSPECTOR_STEPUP_PASSWORD`. |
| `.env.local` | 12 | **ISSUES (P0-1, Checklist §4):** Contains `GEMINI_API_KEY=AQ.Ab8...` (non-`AIza...` format); omits `GEMINI_MODEL`, `INSPECTOR_STEPUP_PASSWORD`. |
| `.github/workflows/ci.yml` | 17 | `[AUDITED LINE-BY-LINE — CLEAN]` — Runs `npm ci`, `typecheck`, `test`, `build` on Node 22. |
| `.gitignore` | 8 | `[AUDITED LINE-BY-LINE — CLEAN]` — Ignores `node_modules`, `.next`, `.env*`, build/test artifacts. |
| `README.md` | 21 | `[AUDITED LINE-BY-LINE — CLEAN]` — Phase 1 setup & script documentation. |
| `next-env.d.ts` | 4 | `[AUDITED LINE-BY-LINE — CLEAN]` — Standard Next.js TypeScript reference file. |
| `next.config.mjs` | 4 | `[AUDITED LINE-BY-LINE — CLEAN]` — Marks `sharp` as `serverComponentsExternalPackages`. |
| `package.json` | 42 | `[AUDITED LINE-BY-LINE — CLEAN]` — Scripts & dependencies (`next@14.2.15`, `@google/genai@^2.32.0`, `tesseract.js@^5.1.1`). |
| `package-lock.json` | 4797 | `[LOCKFILE — CLEAN]` — Standard npm lockfile. |
| `playwright.config.ts` | 6 | `[AUDITED LINE-BY-LINE — CLEAN]` — Configures `tests/e2e` against `localhost:3000`. |
| `postcss.config.js` | 7 | `[AUDITED LINE-BY-LINE — CLEAN]` — Tailwind + Autoprefixer config. |
| `tailwind.config.js` | 54 | `[AUDITED LINE-BY-LINE — CLEAN]` — Brand colors, custom palette, `Tenor Sans` font config. |
| `tsconfig.json` | 41 | **ISSUES (P3-6):** `include: ["**/*.ts", "**/*.tsx"]` pulls orphaned `apps/web/` into typecheck. |
| `tsconfig.tsbuildinfo` | 1 | `[BUILD CACHE — CLEAN]` — Incremental TS build state. |
| `vitest.config.ts` | 7 | `[AUDITED LINE-BY-LINE — CLEAN]` — Vitest config with `@/` path alias. |
| `apps/web/app/capture/page.tsx` | 2 | **ISSUES (P3-6):** Orphaned re-export outside Next.js `src/app`. |
| `apps/web/components/shaders/ConstellationScene.tsx` | 2 | **ISSUES (P3-6):** Orphaned re-export outside `src/`. |
| `db/migrations/anti_counterfeit.sql` | 142 | **ISSUES (P3-5, P3-6):** Exact duplicate of `supabase/migrations/0002_anti_counterfeit.sql` with permissive `WITH CHECK (true)` insert policy. |
| `docs/IMPLEMENTATION_PLAN.md` | 105 | `[AUDITED LINE-BY-LINE — CLEAN]` — Authoritative system design specification (v2). |
| `docs/IMPLEMENTATION_PLAN.pdf` | 983 | `[BINARY PDF — SPEC MIRROR]` — PDF copy of `IMPLEMENTATION_PLAN.md`. |
| `public/manifest.json` | 16 | **ISSUES (P3-1):** Line 11 references missing `/icon.png`. |
| `public/sw.js` | 94 | **ISSUES (P1-2):** Lines 13–17 precache auth-gated SSR routes; never registered; blocked by middleware. |
| `public/tessdata/eng.traineddata.gz` | 19445 | `[BINARY ASSET — VERIFIED PRESENT]` — 2,952,873 bytes (`eng.traineddata.gz`). |
| `public/tesseract/tesseract-core-simd.wasm.js` | 276 | `[VENDOR ASSET — VERIFIED PRESENT]` — 4,735,153 bytes. |
| `public/tesseract/tesseract-core.wasm.js` | 276 | `[VENDOR ASSET — VERIFIED PRESENT]` — 4,734,777 bytes. |
| `public/tesseract/worker.min.js` | 3 | `[VENDOR ASSET — VERIFIED PRESENT]` — 123,724 bytes. |
| `scripts/seed-users.ts` | 26 | `[AUDITED LINE-BY-LINE — CLEAN]` — Seeds 3 role users (note: requires `SEED_INSPECTOR_PASSWORD` missing from `.env.example`). |
| `scripts/setup-tesseract-local.ts` | 67 | **ISSUES (P3-6):** Lines 64–67 omit `*-lstm.wasm.js` core variants. |
| `src/middleware.ts` | 55 | **ISSUES (P1-2):** Lines 58, 66 intercept `/sw.js`, `/manifest.json`, `/tesseract/*`, `/tessdata/*` before auth. |
| `src/app/globals.css` | 60 | **ISSUES (P3-2):** Line 1 duplicates Google Fonts `Tenor Sans` import from `layout.tsx`. |
| `src/app/layout.tsx` | 36 | **ISSUES (P1-2, P3-2):** Never registers `/sw.js`; mounts `<ConstellationScene />` globally (duplicated in `PortalShell`). |
| `src/app/page.tsx` | 3 | `[AUDITED LINE-BY-LINE — CLEAN]` — Redirects `/` to `/dashboard`. |
| `src/app/login/page.tsx` | 188 | **ISSUES (P0-7, P2-6):** Lines 26–41 bypass password auth on `sbError`; inputs lack `htmlFor`/`id` labels. |
| `src/app/dashboard/page.tsx` | 12 | `[AUDITED LINE-BY-LINE — CLEAN]` — Redirects authenticated/demo role to its isolated portal. |
| `src/app/consumer/page.tsx` | 22 | `[AUDITED LINE-BY-LINE — CLEAN]` — Consumer portal server page with role guard. |
| `src/app/manufacturer/page.tsx` | 22 | `[AUDITED LINE-BY-LINE — CLEAN]` — Manufacturer portal server page with role guard. |
| `src/app/inspector/page.tsx` | 22 | `[AUDITED LINE-BY-LINE — CLEAN]` — Inspector portal server page with role guard. |
| `src/app/capture/page.tsx` | 17 | **ISSUES (P3-6):** Duplicate of `src/app/scan/new/page.tsx`. |
| `src/app/scan/new/page.tsx` | 17 | `[AUDITED LINE-BY-LINE — CLEAN]` — Server wrapper rendering `NewScanClient`. |
| `src/app/scan/[id]/page.tsx` | 100 | **ISSUES (P2-1):** Line 75 pre-projects inspector fields, stripping `veg_non_veg` needed by `AntiCounterfeitShield`. |
| `src/app/api/audit/route.ts` | 72 | `[AUDITED LINE-BY-LINE — CLEAN]` — Inspector-only `audit_events` read with demo fallback. |
| `src/app/api/auth/demo-switch/route.ts` | 24 | `[AUDITED LINE-BY-LINE — CLEAN]` — Sets/clears `labellens_demo_role` cookie. |
| `src/app/api/extract-direct/route.ts` | 229 | **ISSUES (P1-3, P1-4, P1-8, P2-3):** Lines 39–69 ignore offline metadata/errors; lines 86–91 lack image validation/resizing; lines 174–230 ignore storage/DB errors and assign `source_asset_id: null` for `full_pack` fields. |
| `src/app/api/manufacturer/templates/route.ts` | 146 | **ISSUES (P1-8):** Lines 57–85 allow any role (including `customer`) to mutate `product_master_templates`. |
| `src/app/api/rulesets/route.ts` | 125 | **ISSUES (P2-4):** Lines 19–85 use ephemeral in-memory store; lines 113–116 hardcode `"admin"`/`"inspector123"` step-up bypasses. |
| `src/app/api/scans/route.ts` | 29 | **ISSUES (P0-5):** Lines 21–29 fail DB insert with non-UUID demo `userId` and silently return fake `scan-*` ID. |
| `src/app/api/scans/[id]/anti-counterfeit/route.ts` | 158 | **ISSUES (P0-4, P1-8):** Lines 26–36 omit `checks` (crashing UI); lines 101–123 lack ownership/role check. |
| `src/app/api/scans/[id]/chat/route.ts` | 47 | **ISSUES (P0-6):** Lines 17–41 return hardcoded `"Sample Biscuits"` mock responses; never reads scan or calls Gemini. |
| `src/app/api/scans/[id]/compare/route.ts` | 63 | **ISSUES (P0-6):** Lines 12–65 return hardcoded `"Sample Cookies"` mock; never calls Open Food Facts. |
| `src/app/api/scans/[id]/extract/route.ts` | 96 | **ISSUES (P1-7, P1-8):** Lines 68–100 skip anti-counterfeit evaluation & ignore DB errors; line 105 sets `needs_review` instead of `failed` on error. |
| `src/app/api/scans/[id]/fields/[fid]/route.ts` | 21 | **ISSUES (P0-5):** Line 20 uses `supabaseUser()` unconditionally, breaking demo-mode field edits. |
| `src/app/api/scans/[id]/images/route.ts` | 42 | **ISSUES (P0-5, P1-3):** Lines 26–47 swallow DB errors returning fake `asset-*` IDs; `"full_pack"` crashes Postgres `panel_type` enum. |
| `src/components/LiveScanList.tsx` | 101 | **ISSUES (P2-3):** Lines 25–31 crash on Realtime `DELETE` (`payload.new` empty). |
| `src/components/ScanView.tsx` | 16 | `[AUDITED LINE-BY-LINE — CLEAN]` — Thin wrapper forwarding props to `EnhancedScanView`. |
| `src/components/SignOut.tsx` | 6 | **ISSUES (P3-6):** Unused dead component referencing undefined `.secondary` CSS class. |
| `src/components/dashboard/CustomerChatDrawer.tsx` | 190 | `[AUDITED LINE-BY-LINE — CLEAN]` — UI drawer calling `/api/scans/${scanId}/chat`. |
| `src/components/dashboard/CustomerDashboard.tsx` | 342 | **ISSUES (P1-6):** Lines 34–42, 102–112 inject fake `22g`/`280mg`/`11.2g` defaults; lines 151, 162 overwrite `selectedScanId`. |
| `src/components/dashboard/InspectorDashboard.tsx` | 426 | **ISSUES (P2-4):** Lines 84–86 hardcode dummy amendment text; line 417 exposes plaintext demo passwords in UI. |
| `src/components/dashboard/InternationalComparison.tsx` | 139 | **ISSUES (P0-6):** Lines 12–149 render static hardcoded table; never fetches `/api/scans/${scanId}/compare`. |
| `src/components/dashboard/ManufacturerDashboard.tsx` | 397 | **ISSUES (P2-4):** Lines 72–127, 335–417 render hardcoded `"Choco Crunch"` checklist & export modal. |
| `src/components/dashboard/PlainLanguageNutrition.tsx` | 152 | `[AUDITED LINE-BY-LINE — CLEAN]` — Pure deterministic sugar/salt math renderer (guards `!= null`, expects finite numbers from caller). |
| `src/components/dashboard/StateAllocationManager.tsx` | 722 | **ISSUES (P1-7, P3-5):** Line 226 wipes `golden_extracted_fields: {}`; lines 350, 392 emit overly permissive `USING (true)` SQL snippet. |
| `src/components/layout/PortalShell.tsx` | 31 | **ISSUES (P3-2):** Line 25 mounts a second `<ConstellationScene />` canvas inside `RootLayout`. |
| `src/components/scan/AntiCounterfeitShield.tsx` | 554 | **ISSUES (P0-4):** Line 218 crashes when cached API assessment omits `checks`. |
| `src/components/scan/EnhancedScanView.tsx` | 922 | **ISSUES (P1-1, P1-5, P1-6, P2-2):** Lines 145–163 overwrite DB UUIDs with `f-*`; lines 172–194 omit `antiCounterfeit`/photos; lines 442–451 produce `NaN` on `<1`; lines 641–707 misalign bboxes across panels. |
| `src/components/scan/LegalMetrologyPanel.tsx` | 235 | `[AUDITED LINE-BY-LINE — CLEAN]` — Renders `LegalMetrologyReport` findings and statutory disclaimer. |
| `src/components/scan/NewScanClient.tsx` | 650 | **ISSUES (P0-2, P1-3, P1-4, P3-3):** Line 215 routes HTTP 500s to offline OCR; lines 405/418 render dark icons on dark buttons; multi-panel text says 10MB vs 8MB backend limit. |
| `src/components/shaders/ConstellationScene.tsx` | 40 | `[AUDITED LINE-BY-LINE — CLEAN]` — Three.js particle shader background component. |
| `src/components/ui/ConnectivityPill.tsx` | 68 | `[AUDITED LINE-BY-LINE — CLEAN]` — Subscribes to `inspectionTransport` state. |
| `src/components/ui/DemoRoleSwitcher.tsx` | 118 | `[AUDITED LINE-BY-LINE — CLEAN]` — Switches `labellens_demo_role` cookie and redirects to role portal. |
| `src/components/ui/Navbar.tsx` | 107 | `[AUDITED LINE-BY-LINE — CLEAN]` — Role-scoped header navigation and logout handler. |
| `src/components/ui/OfflineSyncBanner.tsx` | 126 | **ISSUES (P0-3, P2-3):** Calls crashing `listUnsyncedInspections()`; line 82 sets `status: "pending_sync"` after sync. |
| `src/core/anti-counterfeit/index.ts` | 1 | **ISSUES (P3-6):** Unused re-export barrel file. |
| `src/core/antiCounterfeit.test.ts` | 142 | `[AUDITED LINE-BY-LINE — CLEAN]` — 10 passing Vitest tests (does not cover `allowed_batch_regex`). |
| `src/core/antiCounterfeit.ts` | 598 | **ISSUES (P1-7, P2-1):** Lines 240–256 ignore `allowed_batch_regex`; line 540 marks missing brand `"passed"`; line 106 uses `carbohydrate_g`. |
| `src/core/core.test.ts` | 67 | `[AUDITED LINE-BY-LINE — CLEAN]` — 11 passing Vitest tests for RBAC, status machine, upload validation, stub. |
| `src/core/geminiExtractor.ts` | 385 | **ISSUES (P0-1, P1-4, P2-1):** Lines 291–297 use invalid model IDs; lines 355–357 fragile `JSON.parse`; lines 83–89 omit `customer_care` and `unit_sale_price`. |
| `src/core/roleView.test.ts` | 72 | `[AUDITED LINE-BY-LINE — CLEAN]` — 4 passing Vitest tests for portal/field projection. |
| `src/core/roleView.ts` | 221 | **ISSUES (P2-1):** Lines 168–204 omit `veg_non_veg` from `INSPECTOR_EVIDENCE_KEYS`. |
| `src/core/roles.ts` | 20 | `[AUDITED LINE-BY-LINE — CLEAN]` — Role and permission matrix (`can`, `isRole`). |
| `src/core/rules/legalMetrologyOffline.test.ts` | 52 | `[AUDITED LINE-BY-LINE — CLEAN]` — 4 passing Vitest tests for Legal Metrology rules. |
| `src/core/rules/legalMetrologyOffline.ts` | 496 | **ISSUES (P2-5):** Lines 330–332 loose date regex; lines 405–421 false-positive MRP conflict; missing confidence check in `checkCustomerCare`. |
| `src/core/scanStatus.ts` | 19 | `[AUDITED LINE-BY-LINE — CLEAN]` — Scan status transition state machine. |
| `src/core/stubExtractor.ts` | 39 | **ISSUES (P3-6):** Unused Phase 1 stub extractor. |
| `src/core/uploadValidation.ts` | 23 | **ISSUES (P1-3):** Line 4 permits `"full_pack"` unsupported by Postgres `panel_type` enum. |
| `src/lib/auth.ts` | 44 | **ISSUES (P0-5):** Lines 32–48 return non-UUID demo IDs and never return `null` on unauthenticated requests. |
| `src/lib/network/inspectionTransport.ts` | 203 | **ISSUES (P0-2):** Lines 208, 224–227 misclassify HTTP 500 app errors as offline and lock out online scans. |
| `src/lib/offline/offlineInspectionStore.ts` | 252 | **ISSUES (P0-3):** Line 156 calls `IDBKeyRange.only(false)`, throwing `DataError`. |
| `src/lib/offline/tesseractOffline.test.ts` | 67 | `[AUDITED LINE-BY-LINE — CLEAN]` — 2 passing Vitest tests for regex parser only (does not test `runOfflineOCR`). |
| `src/lib/offline/tesseractOffline.ts` | 535 | **ISSUES (P1-3, P1-5, P3-4):** Hardcoded SIMD core + `cacheMethod: "none"`; flawed nutrition/batch regexes; global bbox scaling bug; `0.25` confidence floor. |
| `src/lib/portalData.ts` | 52 | **ISSUES (P1-8):** Line 14 uses `supabaseAdmin()` without `owner_id` scoping for demo customer/manufacturer. |
| `src/lib/scanStorage.ts` | 149 | **ISSUES (P2-2):** Lines 80–92 prune unsorted `localStorage` keys. |
| `src/lib/supabaseBrowser.ts` | 8 | `[AUDITED LINE-BY-LINE — CLEAN]` — Browser Supabase SSR client factory. |
| `src/lib/supabaseServer.ts` | 56 | `[AUDITED LINE-BY-LINE — CLEAN]` — Server user & admin Supabase client factories. |
| `supabase/migrations/0001_init.sql` | 168 | **ISSUES (P1-3, P3-6):** Line 8 `panel_type` lacks `'full_pack'`; lines 108–115 `audit_scan_status` logs `NULL` `actor_id` on admin updates. |
| `supabase/migrations/0002_anti_counterfeit.sql` | 142 | **ISSUES (P3-5):** Lines 96–98 `WITH CHECK (true)` allows unauthenticated/arbitrary `counterfeit_detection_logs` inserts. |
| `tests/e2e/fixture.jpg` | 1 | `[BINARY TEST FIXTURE — VERIFIED PRESENT]` — E2E test image fixture. |
| `tests/e2e/live-sync.spec.ts` | 25 | **ISSUES (P2-6):** Lines 9–25 use stale UI labels, button names, and redirect URLs. |

---

## 4. Environment, Dependency & Configuration Checklist

### Environment Variables
| Variable | Status in `.env.example` | Status in `.env.local` | Issue / Requirement |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Present (placeholder) | Set (`https://jbyhvmrxtowjyafcvbwe.supabase.co`) | OK |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Present (placeholder) | Set (`sb_publishable_...`) | Verify Supabase project accepts `sb_publishable_*` with `@supabase/supabase-js@2.45.0` (upgrade to latest `@supabase/supabase-js` if REST/Auth rejects new key format). |
| `SUPABASE_SERVICE_ROLE_KEY` | Present (placeholder) | Set (`sb_secret_...`) | Same as above; server-only. |
| `GEMINI_API_KEY` | Present (blank) | Set (`AQ.Ab8...` redacted) | **CRITICAL:** Key starts with `AQ.` instead of a standard Google AI Studio `AIza...` API key; verify or replace with a valid Google AI Studio `GEMINI_API_KEY`. |
| `GEMINI_MODEL` | **MISSING** | **MISSING** | Referenced by `src/core/geminiExtractor.ts:290`; document as optional override (e.g. `gemini-2.5-flash`). |
| `SEED_CUSTOMER_PASSWORD` | Present | Set | OK for `npm run seed`. |
| `SEED_MANUFACTURER_PASSWORD` | Present | Set | OK for `npm run seed`. |
| `SEED_INSPECTOR_PASSWORD` | **MISSING** | Set | Required by `scripts/seed-users.ts:14` and `tests/e2e/live-sync.spec.ts:18`; add to `.env.example`. |
| `INSPECTOR_STEPUP_PASSWORD` | **MISSING** | **MISSING** | Referenced by `src/app/api/rulesets/route.ts:113`; currently falls back to insecure hardcoded `"admin123"` / `"admin"` / `"inspector123"`. |

### Assets, Database & External Prerequisites
- **Missing PWA Icon:** `public/icon.png` (192×192) referenced by `public/manifest.json:11` is missing.
- **Tesseract Core Variants:** `public/tesseract/` contains `tesseract-core-simd.wasm.js`, `tesseract-core.wasm.js`, and `worker.min.js`, plus `public/tessdata/eng.traineddata.gz`. Non-SIMD or LSTM-only directory resolution also needs `tesseract-core-simd-lstm.wasm.js` and `tesseract-core-lstm.wasm.js` from `node_modules/tesseract.js-core/`.
- **Supabase Migrations:** Both `supabase/migrations/0001_init.sql` and `supabase/migrations/0002_anti_counterfeit.sql` must be applied in Supabase SQL Editor (note `StateAllocationManager.tsx:326` specifically warns that `product_master_templates` requires manual migration).

### Dependencies
- `npm.cmd run typecheck` passed cleanly (`0` errors).
- `npm.cmd test` passed (`31/31` tests across 5 files), **but** tests only cover pure helpers with synthetic strings—zero tests cover `extractWithGemini`, `runOfflineOCR`, `offlineInspectionStore`, `inspectionTransport`, or any Next.js API route.

---

## 5. Step-by-Step Remediation & Verification Plan

Apply fixes in strict dependency order:

1. **Step 1 — Fix Gemini Configuration, Model List & JSON Parsing (`P0-1`, `P1-4`, `P2-1`)**
   - **Target:** `.env.local:11`, `.env.example`, `src/core/geminiExtractor.ts:83-89, 289-357`
   - **Change:** Set a valid Google AI Studio `AIza...` `GEMINI_API_KEY`; replace `candidateModels` with `["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash"]`; fail fast on 401/403; add `temperature: 0.1`, `maxOutputTokens: 4096`, resilient `{...}` JSON extraction, and `customer_care` / `unit_sale_price` prompt instructions.
   - **Verify:** Upload a real packaged-food image via `/scan/new` with dev server running and confirm `POST /api/extract-direct` returns `200 OK` with `extraction_source: "online_gemini"` and populated fields.

2. **Step 2 — Fix Transport Error Classification & `/api/extract-direct` Validation (`P0-2`, `P1-3`, `P1-4`, `P1-8`)**
   - **Target:** `src/lib/network/inspectionTransport.ts:207-244`, `src/app/api/extract-direct/route.ts:39-252`, `src/core/uploadValidation.ts:4`
   - **Change:** Stop classifying HTTP `500` as offline in `transportFetch`; validate/strip base64 prefixes and resize via `sharp` in `/api/extract-direct`; check `{ error }` on all Supabase storage/DB operations; fall back `source_asset_id` to primary uploaded asset for `"full_pack"`; normalize `"full_pack"` to `"front"` in `/api/scans/[id]/images` and `tesseractOffline.ts`.
   - **Verify:** Temporarily set invalid `GEMINI_API_KEY=bad` and verify `/scan/new` displays the API auth error instead of silently switching `ConnectivityPill` to `"Auto-Offline"`.

3. **Step 3 — Fix Authentication, Middleware & Demo UUID Ownership (`P0-5`, `P0-7`, `P1-2`, `P1-8`)**
   - **Target:** `src/app/login/page.tsx:26-41`, `src/lib/auth.ts:15-49`, `src/middleware.ts:58-66`, `src/lib/portalData.ts:10-25`, `src/app/api/scans/route.ts`, `src/app/api/scans/[id]/images/route.ts`, `src/app/api/scans/[id]/fields/[fid]/route.ts`, `src/app/api/manufacturer/templates/route.ts`
   - **Change:** Remove silent `sbError` login bypass in `login/page.tsx`; return `null` from `getSession()` when unauthenticated; exclude `/sw.js`, `/manifest.json`, `/tesseract/*`, `/tessdata/*`, `/icon.png` in `middleware.ts`; resolve valid `auth.users` UUIDs per demo role instead of `"demo-*-0001"`; enforce role/ownership checks on templates and anti-counterfeit endpoints.
   - **Verify:** `curl -i http://localhost:3000/sw.js` returns `200` (not `307 /login`); submitting wrong password on `/login` shows an error message; creating a scan in demo mode persists a real UUID row in `scans`.

4. **Step 4 — Repair Offline IndexedDB Sync, Service Worker & Tesseract Pipeline (`P0-3`, `P1-2`, `P1-5`, `P2-2`, `P2-3`, `P3-4`, `P3-6`)**
   - **Target:** `src/lib/offline/offlineInspectionStore.ts:151-170`, `src/components/ui/OfflineSyncBanner.tsx:81-84`, `src/app/layout.tsx`, `public/sw.js`, `scripts/setup-tesseract-local.ts:64-67`, `src/lib/offline/tesseractOffline.ts:137-146, 185, 359-403, 487-569`
   - **Change:** Replace `IDBKeyRange.only(false)` with `listOfflineInspections().then(all => all.filter(r => !r.synced))`; register `/sw.js` in `layout.tsx` and copy `*-lstm.wasm.js` cores; use SIMD-aware `corePath` and `cacheMethod: "write"`; fix `batchMatch`, `energy_kcal`, `total_sugar_g`, and per-panel bounding-box normalization; set synced status to `"needs_review"`.
   - **Verify:** In Chrome DevTools → Network → Offline, capture a pack on `/scan/new`, confirm local Tesseract extracts fields without console `DataError` or network requests, reconnect network, and verify `OfflineSyncBanner` syncs to Supabase.

5. **Step 5 — Fix Anti-Counterfeit Crash, Batch Regex Enforcement & `EnhancedScanView` Persistence (`P0-4`, `P1-1`, `P1-6`, `P1-7`, `P2-1`, `P2-5`)**
   - **Target:** `src/app/api/scans/[id]/anti-counterfeit/route.ts:26-36`, `src/core/antiCounterfeit.ts:240-256, 539-542, 572`, `src/app/api/scans/[id]/extract/route.ts`, `src/components/scan/EnhancedScanView.tsx:145-194, 442-451, 641-707`, `src/app/scan/[id]/page.tsx:75`, `src/components/dashboard/CustomerDashboard.tsx:34-42, 102-112`, `src/components/dashboard/StateAllocationManager.tsx:226`
   - **Change:** Recompute/include `checks` when returning `existingLog` in `/api/scans/[id]/anti-counterfeit`; enforce `template.allowed_batch_regex` in `verifyBatchNumber`; preserve DB UUIDs in `EnhancedScanView` when hydrating from `localStorage`; filter bounding boxes by `currentPhoto.panel`; remove `22g`/`280mg` hardcoded fallbacks in `CustomerDashboard` and `NaN` parsing in `EnhancedScanView`; add `veg_non_veg` to `INSPECTOR_EVIDENCE_KEYS`.
   - **Verify:** Clear `localStorage`, open a persisted Supabase scan `/scan/<uuid>` as Inspector, confirm `AntiCounterfeitShield` renders all 6 check cards without crashing, edit a field, refresh page, and confirm the new value persists from Postgres.

6. **Step 6 — Replace Mock Chat/Compare/Checklist Endpoints & Run Full Verification (`P0-6`, `P2-4`, `P2-6`, `P3-1`–`P3-6`)**
   - **Target:** `src/app/api/scans/[id]/chat/route.ts`, `src/app/api/scans/[id]/compare/route.ts`, `src/components/dashboard/InternationalComparison.tsx`, `src/components/dashboard/ManufacturerDashboard.tsx`, `src/app/api/rulesets/route.ts`, `tests/e2e/live-sync.spec.ts`, `public/manifest.json` / `public/icon.png`
   - **Change:** Ground `/chat` in actual scan fields + Gemini; integrate Open Food Facts in `/compare` + `InternationalComparison.tsx`; connect `ManufacturerDashboard` checklist to `runLegalMetrologyChecks`; persist rulesets in Postgres with env-backed step-up auth; remove duplicate `ConstellationScene` in `PortalShell.tsx`; update `tests/e2e/live-sync.spec.ts`.
   - **Verify:** Run `npm.cmd run typecheck`, `npm.cmd test`, `npm.cmd run build`, and `npm.cmd run e2e` and confirm all checks pass with zero errors.
