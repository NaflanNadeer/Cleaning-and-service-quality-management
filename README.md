# Saqrih SiteOps

**Every service. Verified.**

Saqrih SiteOps is a cleaning operations and service quality SaaS for Qatar. This repository contains the initial runnable release and the original M0 blueprint documents.

## Run locally

Use Node.js 24 or later and npm.

```sh
npm ci
npm run dev
```

Open `http://localhost:3000` and create a workspace. Set `SITEOPS_DEMO=1` when starting the app to enable a separate, synthetic demo workspace. Demo access defaults to disabled.

Start the worker in a second terminal to generate the next 14 days of recurring work and deliver scheduled reminders. The workspaces can also generate work manually through **Recurring schedules**.

```sh
npm run worker
```

The web and worker processes use the same `SITEOPS_DB` path, which defaults to `.siteops/siteops.sqlite`. Evidence is stored in the database and accessed through authenticated routes. Set `SITEOPS_PUBLIC_URL` to the canonical HTTPS URL behind a reverse proxy so QR codes point to the correct deployment.

For the GitHub-to-Vercel setup, see [Deploy SiteOps with Vercel](docs/VERCEL.md).

## Build and verify

```sh
npm run typecheck
npm run build
npm test
npm start
```

The tests use a temporary database. The browser test defaults to Chromium at `/usr/bin/chromium`. Set `CHROMIUM_PATH` for a different executable.

## Operator tools

Use a persistent volume for the app and worker. The included Dockerfile packages the web process and supports running `npm run worker` in a second container with the same local persistent volume.

```sh
npm run subscriptions -- list
npm run subscriptions -- set <workspace-id> Professional
npm run backup -- /path/to/new-backup.sqlite
```

The plan command records a manual plan change and audit event. The backup command creates a consistent database copy including evidence, fails if the destination exists and checks SQLite integrity. Validate restores against an isolated instance before replacing a live database.

## Documentation

- [Implementation status](docs/IMPLEMENTATION_STATUS.md)
- [Product requirements](docs/PRODUCT_REQUIREMENTS.md)
- [Architecture](docs/ARCHITECTURE.md) and [technology decisions](docs/decisions/0001-platform-stack.md)
- [Database design](docs/DATABASE_DESIGN.md)
- [Security model](docs/SECURITY_MODEL.md) and [permissions matrix](docs/PERMISSIONS_MATRIX.md)
- [Localization](docs/LOCALIZATION.md)
- [Testing strategy](docs/TESTING_STRATEGY.md) and [deployment strategy](docs/DEPLOYMENT_STRATEGY.md)
- [Milestone roadmap](docs/MILESTONE_ROADMAP.md), [risk register](docs/RISK_REGISTER.md) and [M0 report](docs/milestones/M0.md)

### Account access and platform billing

Workspace owners can create invitations from **Settings → Add account**. A site supervisor can review requests, inspections and corrections within one assigned site and its active descendants. Share the resulting one-time link directly with the intended recipient. Registered users can enroll an authenticator from their profile. An operator can issue an expiring recovery link after verifying account ownership.

```sh
SITEOPS_PUBLIC_URL=https://siteops.example.com npm run recover-account -- person@example.com
npm run platform-operator -- grant operator@example.com
```

The operator account must have an authenticator enabled. Open `/platform` after signing into that account. The console supports plan changes, monthly invoice records, and manual reconciliation of payments received elsewhere.

### Google sign-in and accounting integration

Set `SITEOPS_GOOGLE_CLIENT_ID`, `SITEOPS_GOOGLE_CLIENT_SECRET`, and `SITEOPS_PUBLIC_URL`. Register the exact Google OAuth redirect URI `<SITEOPS_PUBLIC_URL>/api/siteops?google-callback=1`. Existing users can link a Google account with the same verified email from their profile. Users with a SiteOps authenticator still enter its code when signing in through Google.

Workspace owners can create, rotate, and revoke a read-only accounting bearer key from **Settings**. Send the key in the `Authorization: Bearer …` header to `GET /api/integrations/v1/accounting?month=YYYY-MM`. The response uses QAR minor units and stable record IDs for deduplication. Contract cash receipts, costs, supplier invoices, credits, and refunds are returned for that workspace. Rotate the key if it is disclosed.

Workspace owners can issue a separate read-only compliance key under **Settings**. Send it in the same authorization header to `GET /api/integrations/v1/compliance?through=YYYY-MM-DD`. The feed includes equipment service and current training expiry dates through the requested day, including overdue items. Dates are evaluated in Qatar time, and training records identify staff by workspace ID.

Workspace owners can create a Quotation Studio key in **Settings**. Send it as a bearer token to `POST /api/integrations/v1/quotations` with `Content-Type: application/json`. The request fields are strings.

```json
{
  "reference": "QS-42",
  "title": "Office cleaning",
  "site": "existing-siteops-location-id",
  "start": "2027-01-01",
  "end": "2027-12-31",
  "target": "95",
  "amount": "1500.00",
  "scope": "Daily cleaning and weekly inspection"
}
```

Use an active location in the same workspace. `amount` is the monthly value in QAR, and `target` is a whole-number SLA percentage. SiteOps returns `201` with `version` and `contractId` when it creates a draft. An identical retry returns `200` with the original ID. Reusing a reference with different terms returns `409`. Review and activate the draft from **Service contracts**. The same key can call `GET /api/integrations/v1/quotations` to list active locations in pages of 100. Pass `nextCursor` as `?after=…` to fetch another page. Use `GET /api/integrations/v1/quotations?reference=QS-42` to check the linked contract’s current status after the import.


Platform operators can enable recurring billing for a workspace. The worker or cron issues one invoice per Qatar calendar month after the trial ends. Existing monthly invoices remain authoritative. Collection uses the existing checkout or manual reconciliation workflow.

Owners can authorize Stripe automatic payments in billing settings. Configure Stripe webhooks for `checkout.session.completed`, `checkout.session.expired`, `payment_intent.succeeded`, `payment_intent.payment_failed`, and `payment_intent.canceled`. An owner’s authorization applies to future subscription invoices. A pending Stripe attempt blocks alternative payment for the same invoice until reconciliation. If a request timed out and Stripe has not supplied an intent ID, verify the charge in Stripe before intervention.

Set `SITEOPS_INTEGRATION_KEY` to a securely generated 32-byte hex key before enabling Xero Custom Connections. A workspace owner can connect a Xero Custom Connection with read access to accounting transactions from **Settings** and sync QAR supplier bills by month. Credentials are encrypted, and imported bills are displayed for review. Rotate the connection credentials from Xero, then reconnect SiteOps when needed. Keep the same integration encryption key when moving the database. Connections with Xero transaction write permission can opt into draft bill export. Enter the supplier’s Xero contact ID and expense account code on an unpaid, uncredited supplier invoice. SiteOps records the Xero ID without posting or paying the bill. For an uncertain response, recover the pending export by confirming the matching Xero invoice ID. Sync the billing month to reconcile linked bills in Settings. SiteOps compares the reference, date, and total and compares balances for authorized and paid bills. The reconciliation uses the last synchronized copy and leaves both ledgers unchanged. Select **Refresh Xero bill** to update a linked bill by ID even if its billing month has changed.

For a Xero QAR bank-statement import, request the same accounting endpoint with `format=xero-bank`. The CSV contains actual contract receipts, recorded supplier payments, and supplier refunds. Import only entries that are absent from the bank feed.

Run `SITEOPS_PUBLIC_URL=https://your-site.example npm run check:readiness` to verify the app route, database health, and unauthenticated cron and webhook rejection. Add `-- --require-postgres` to require PostgreSQL on the target. Add `-- --providers` to check Stripe account connectivity and Google discovery without making a payment. Add `--require-microsoft` with `SITEOPS_MICROSOFT_TENANT_ID` to check Entra discovery and the deployed sign-in capability. Add `--require-neon-recovery` with the Neon configuration to check for retained history on the configured branch. Run interactive consent, Stripe setup, test-mode collection, and an isolated Neon restore separately. Platform operators can schedule tax rates by effective billing month. SiteOps applies the latest applicable rate at invoice creation and preserves the amounts already issued.


The Arabic toggle covers sign-in, workspace navigation, dashboards, selected report screens, the offline field workspace, and the platform billing console. Checklist templates support checkbox, text, numeric, choice and required photo fields. Weighted inspection templates can require a different manager to reinspect failed work before a correction is verified.

### Field work offline

Employees can open **Offline assignments** from their account profile while connected. Download the current tasks and choose a separate passphrase. The browser keeps assignments and pending photos encrypted. Downloaded tasks can be opened for 48 hours. After reconnecting, use **Sync submissions** while signed in as the same employee. SiteOps verifies the assignment and checklist version, and saves evidence and checklist completion as one operation.

### Recovery email

Set `SITEOPS_SMTP_URL` and `SITEOPS_SMTP_FROM` on the persistent backend and configure `SITEOPS_PUBLIC_URL` as the canonical HTTPS frontend. SMTP transport requires TLS. Once configured, **Forgot password?** appears during sign-in. Test delivery using your provider’s test environment. Operator-issued recovery links remain available.

### Multiple companies, SLAs and intelligence

Use the workspace switcher to create or open companies with the same sign-in. An invitation to an existing account adds a membership after the recipient accepts the one-time link. Their password and authenticator stay the same. Membership and operational permissions remain company-specific.

An active contract can define complaint response minutes, standard and urgent correction deadlines, and an inspection quality threshold. SiteOps records the applicable policy on each new record and keeps approved exceptions separate from measured results.

Business workspaces can use **Operations intelligence** with database-generated metrics. To enable optional draft summaries, set `SITEOPS_OPENAI_KEY`, optionally `SITEOPS_OPENAI_MODEL`, and `SITEOPS_AI_DAILY_LIMIT` on the backend. Only aggregate counts go to the provider. Live provider use is optional and should be verified with your account.

SMTP settings also enable opt-in operational email alerts from the worker. Recipients can choose quiet hours. Email alerts contain a link to SiteOps, and detailed event text stays in the app.

Use `npm run restore-check -- /path/to/backup.sqlite` to check a database backup in an isolated temporary directory before a recovery drill.

### Delegated access and scheduled follow-up

Workspace owners can invite supervisors to up to 20 active locations in their company. Each grant covers the selected location and its active descendants. Inventory managers handle stock, purchasing, and assets. Finance officers can review contract figures and record costs. Quality officers can manage inspections and corrections. Auditors get read-only access to operational evidence and the audit activity feed. Verify access with each role before using it in production.

Contracts can use elapsed time or Qatar working hours. Configure an opening time, closing time, and ISO workdays (Monday is 1 and Sunday is 7). Active calendar closures for the location, its parent locations, or the whole company pause a working-hours deadline. You can also set a separate elapsed-time escalation to workspace owners.

Approved safety documents can be revised without interrupting access to the current version. A second manager approves the draft and SiteOps archives the previous version. The scheduler assigns a renewal within 14 days of expiry for completed training records with a renewal interval and an active employee.


Under **Purchase orders**, add one line per stock item. Record each shipment against the quantities actually delivered. Finance officers and workspace managers can match a supplier invoice from the order once stock has been received. SiteOps validates quantities against unbilled receipts and verifies the total using the ordered prices. **Record payment** reconciles an external payment reference.


Platform operators can set a billing jurisdiction for a workspace by effective month and maintain jurisdiction rates in **Platform administration**. Enter the tax rate confirmed for your billing setup. SiteOps uses the workspace's scheduled or default override first, then the assigned jurisdiction rate for the invoice month. A configured jurisdiction needs an applicable rate, including an explicit zero for zero-rated billing. Issued invoices preserve the applied rate and jurisdiction. Clearing a workspace override makes the jurisdiction policy eligible again.
