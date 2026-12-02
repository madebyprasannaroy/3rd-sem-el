# LabelLens upgrade guide

Implemented in the `prem` application. The reference project is read-only.

## Preserved foundation

Next.js 14, React, TypeScript, Tailwind, Supabase Auth/Storage/Realtime,
`owner_id`, `profiles.id`, existing role portals and demo personas remain in use.
The original migrations 0001–0003 are unchanged. Gemini Vision and the browser
RapidOCR ONNX worker remain the online/offline extraction providers. The
existing draft audits, routing simulator, assistant, international comparison,
source photographs and correction views remain available.

## Features

- Consumer **Review, verify & report** workspace: guided capture, resumable
  device drafts, source review, nutrition basis, declaration/date checks,
  total/added sugar, processing indicators, explainable nutrition heuristic,
  published manufacturer comparison, exact-batch/state/recall/expiry checks,
  complaints with evidence, searchable history, receipts, JSON export, rename
  and reversible archive.
- Manufacturer **Master catalog & batch dispatch** view: source-backed master
  publication, SKU/MRP/format specifications, exact batch ranges, dates,
  destination selection, dispatch lifecycle, ledger counters and matched alerts.
- Inspector **Complaints & investigations** view: full-dataset KPIs, accessible
  India map, product rankings, surveillance filters, paginated complaint
  evidence, investigation/confirmation/recall/resolve/dismiss decisions, audit
  history and version conflicts. Existing rules/audit/offline tabs remain.
- Account-scoped scan caches and offline queues, explicit legacy draft recovery,
  retry identities, idempotent uploads, preserved human corrections, source
  geometry/provenance, reconnect snapshots, signed-image URL refresh, offline
  deterministic answers, optional dark mode, reduced motion and print styles.
- New ordinary accounts receive a customer profile. Existing provisioned roles
  are preserved; trusted seeding still provisions manufacturer/inspector roles.

## Database setup

Use the existing Supabase project; do not replace its schema with the reference
project's schema. After the existing migrations 0001–0003, apply these files in
order through the Supabase SQL Editor or your usual migration deployment:

1. `supabase/migrations/0004_scan_review_and_sync.sql`
2. `supabase/migrations/0005_customer_complaints.sql`
3. `supabase/migrations/0006_manufacturer_registry.sql`
4. `supabase/migrations/0007_inspector_cases.sql`
5. `supabase/migrations/0008_atomic_rule_governance.sql`

The additions are repeatable. Existing templates do not require immediate
conversion: the legacy allocation manager remains available. Publishing a
source-backed master enables its exact-batch registry. Manufacturer alert
records expose matched product/batch summaries, without customer identities,
private image paths or complaint descriptions.

Mutating `ll_*` functions are server-only. API handlers verify the existing
session and role, then supply the actor to the privileged transaction. Do not
grant these functions to `anon` or `authenticated`.

Human field corrections remain in `extracted_fields` with `field_edits` and
`audit_events`. Review confirmation/basis/version are in `scan_reviews`.
Complaints and their assets are separate tables. Product masters remain in
`product_master_templates`; they are not duplicated as reference scan records.

Recall is an atomic database action against an exact matched registered batch.
Resolving a complaint does not release a recalled batch. Guidance amendments
change the existing rules catalog; executable checks remain in source code.

## Environment

**No new production environment variables are required.** Continue using:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` (server-only)
- `GEMINI_API_KEY` and optional existing `GEMINI_MODEL`
- Existing `SEED_CUSTOMER_PASSWORD`, `SEED_MANUFACTURER_PASSWORD`, and
  `SEED_INSPECTOR_PASSWORD` for the seed command/demo accounts
- Existing `INSPECTOR_STEPUP_PASSWORD` for inspector rule amendments

If configuration is absent, copy `.env.example` to `.env.local` and fill it in.
Never copy credentials from the reference application. Run `npm run setup:check`
for a read-only table/configuration check, and `npm run seed` if demo accounts
need provisioning. The seed and setup scripts load `.env.local` automatically.

No OCRia/LiteParse server, additional model service, DNS transport replacement,
or new external account is needed. RapidOCR assets are already bundled;
`npm run setup:rapidocr` remains available if they need restoring.

## Verification

```text
npm ci
npm run typecheck
npm run lint
npm test
npm run test:schema
npm run build
npm run e2e:smoke
```

`test:schema` uses an isolated in-memory PostgreSQL-compatible runtime. It does
not touch hosted Supabase. It checks repeatable additions, ownership, review
conflicts, correction protection, publication, dispatches, recall replay,
concurrent decisions and atomic auditing.

`e2e:smoke` starts the built app on 127.0.0.1:3107, runs four browser workflows
with mocked API responses, writes screenshots/downloads under `test-results`,
and stops its preview process. On Windows it uses installed Chrome when
available. Otherwise install Playwright's Chromium or set optional test-only
`E2E_BROWSER_PATH` to the browser executable.

`npm run e2e` also includes the original live customer-to-inspector scenario.
That scenario requires a running app, live Supabase, Gemini and seeded account
passwords. It is skipped explicitly when passwords are unavailable.

Hosted Auth, Storage, Realtime publication behavior and real external nutrition
lookups require a final configured deployment check. Mocked browser tests and
local SQL checks do not establish live-service availability.

## Offline and recovery behavior

Device drafts live in the existing offline IndexedDB database, upgraded to
version 3 with a capture store. Queued inspections carry their account owner
and canonical server ID. Unassigned older records are never auto-uploaded;
the recovery panel lets their owner explicitly associate them with the active
account. Account-specific metadata and photo keys prevent mixed history.

The service worker keeps model/static assets cached and separates navigation
snapshots by account. API responses are not cached. Install/open the scanner
online before relying on a device's offline app assets.

## Operational limits

Dashboard counts use all eligible records; rendered feeds/catalogs are bounded
and complaint details are paginated. Current server snapshot queries and rare
registry-change backfills favor straightforward integration with the existing
architecture. Large deployments should profile these reads/backfills before
introducing incremental database projections or background jobs.

Label checks and reference matches support review. The application does not
file government complaints or independently authenticate a physical product.
