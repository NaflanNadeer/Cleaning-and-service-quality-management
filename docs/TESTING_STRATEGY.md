# Testing and acceptance

Use synthetic fixtures, isolated databases and deterministic clock, email, file and AI adapters as appropriate. Vitest covers policy, domain rules and calculations. Integration tests exercise real schema constraints, transaction retries, workers and adapter contracts. Playwright exercises each surface and supported mobile layouts.

| Gate | Required coverage |
| --- | --- |
| Identity and tenancy | Create two companies, invite and revoke an employee, deny cross-tenant IDs and stale site assignments via web and direct API entry points. |
| Site and recurrence | Create a customer and building, resolve location hierarchy, generate intended occurrences and confirm duplicate-free worker replay and safe rule edits. |
| QR and evidence | Resolve authenticated assigned work, deny unknown, revoked and out-of-scope codes, complete a checklist, verify private evidence and unchanged submissions after template revision. |
| Inspection and complaints | Fail a weighted inspection with critical override, create a correction, verify reinspection, submit a customer complaint and confirm customer-visible resolution. |
| Customer portal and reporting | Reconcile monthly metrics against fixtures, verify customer projections exclude internal data, validate Arabic RTL PDF output. |
| Offline and concurrency | Retry an offline submission, race concurrent submissions, interrupt uploads and worker leases, verify consistency and recoverability. |
| Commercial features | Race quota reservations, exceed limits without deleting history and verify downtime of optional AI leaves core workflows available. |
| Recovery and release | Restore database and evidence, validate integrity, run typing, production build, migrations, load scenarios and accessibility checks. |

Before pilot, repeat core E2E flows on target desktop and mobile browsers, review privilege boundaries and run an isolated restore drill. Tests described here are future acceptance criteria. M0 validates documentation and repository state.


Run `npm run build`, then `npm run test:load` with `SITEOPS_TEST_POSTGRES_URL` set to a PostgreSQL test database that permits temporary schemas. The suite launches a local production build, seeds 24 synthetic contracts and 2,880 cost records, and measures 96 overlapping forecast and health requests at concurrency eight. The 2-second p95 limit is a local regression threshold. Repeat representative workloads against staging with realistic volumes and a latency target for that environment before production rollout.


The SiteOps release workflow runs on pull requests and pushes to the release branches. It checks production dependencies, builds the application, runs the SQLite and PostgreSQL suites with Chromium, verifies the isolated Vercel bundle, and runs the local load scenario against an ephemeral PostgreSQL service. A successful workflow verifies the build in CI. Staging and live release checks require their own results.
