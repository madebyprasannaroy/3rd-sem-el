# Upgrade validation — 2 December 2026

## Local checks

- `npm run typecheck`: passed.
- `npm run lint`: passed with zero warnings/errors.
- `npm test`: 100 tests passed across 14 test files.
- `npm run test:schema`: passed all five verification phases, including
  repeatable additive migrations, historical correction protection, ownership,
  exact dispatch matching, conflict handling, recall propagation and auditing.
- `npm run build`: passed compilation, lint/type validation, page generation
  and build tracing on the final source.
- `npm run e2e:smoke`: all four browser workflows passed on the final build;
  no browser page errors were reported. Covers customer review/JSON/complaint
  attachment retry, manufacturer publication/dispatch ranges, inspector recall,
  and mobile IndexedDB draft restoration. Browser API responses are mocked.
- Mobile and inspector screenshots were visually inspected. Artifacts and the
  JSON download are retained under `test-results/` (ignored by Git).

## Protection checks

- All 164 tracked reference-project file hashes matched the pre-upgrade
  manifest; no reference files were added or modified.
- Original target migrations 0001–0003 are byte-for-byte unchanged.
- Existing authentication, demo persona behavior, Gemini, RapidOCR worker,
  barcode/QR decoding, draft audits, allocation manager and portal routes remain.
- Original implementation files were backed up inside the permitted `prem`
  folder before editing, in `D:/Desktop/prem/.upgrade-baseline`.
- `UPGRADE_FILES.json` records added/changed implementation files.

## Deployment setup still required

`npm run setup:check` runs correctly and reports that this target has no
configured Supabase URL, anon key or service-role key. No hosted database was
modified. Apply migrations 0004–0008 to the existing project after configuring
its existing credentials in `.env.local`. Configure the existing Gemini key
for online OCR and the existing inspector step-up secret for rule amendments.
No new production environment variables are required.

Live hosted Auth/Storage/Realtime, seeded-account E2E and external nutrition
lookup availability were not claimed as verified. Follow `UPGRADE_GUIDE.md`
for the exact setup and verification commands.
