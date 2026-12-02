# LabelLens

Food-label capture, review, nutrition intelligence and manufacturer/inspector workflows.

The existing Gemini online pipeline, RapidOCR browser-offline pipeline, Supabase
connections, demo personas and role portals are preserved. The upgrade adds
customer complaints, published manufacturer references, exact batch dispatches,
inspector investigations, recovery and accessibility improvements.

See [the upgrade and setup guide](docs/UPGRADE_GUIDE.md) for migration order,
environment configuration, role workflows and verification limits.

## Start

```text
npm ci
npm run setup:check
npm run seed
npm run dev
```

Configure `.env.local` from `.env.example` and apply migrations 0001–0008 before
using the added workspaces. Existing installations already on 0003 apply only
0004–0008. No new production environment variables are required.

## Verify

```text
npm run typecheck
npm run lint
npm test
npm run test:schema
npm run build
npm run e2e:smoke
```

The browser smoke tests use mocked API responses; the SQL tests run in memory.
Authenticated hosted Supabase/Storage/Realtime and Gemini journeys additionally
need configured credentials. `npm run e2e` retains the live synchronization test.
