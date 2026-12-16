# Implementation status

## Available in the current release

| Area | Implemented |
| --- | --- |
| Workspace access | Company registration, password sign-in, optional linked Google sign-in with SiteOps authenticator enforcement, optional authenticator MFA, one-time invitation and operator-assisted and optional SMTP self-service recovery links, revocable sessions, one sign-in with per-company membership and workspace switching, owner-provisioned manager, multi-site supervisor, team leader, finance officer, inventory manager, quality assurance officer, auditor, employee and customer access and server-enforced tenant and assignment scopes, and owner-managed custom roles with module view, creation and eligible status permissions |
| Company records | Customers, hierarchical locations, workforce, service catalogue, effective-dated contract amendments, signed agreement PDFs, configurable renewal notice and opt-in automatic renewal activation, shifts and attendance |
| Service operations | Ad hoc work orders, daily and weekly recurrence with closure dates and operating weekdays, deduplication, typed and conditional checklist fields with immutable revisions, authenticated QR links with integrated camera scanning and private before/after photos, and encrypted per-device employee task downloads with overnight offline access and queued submissions with private photo evidence and supervisor reconciliation of cross-device evidence conflicts as supplemental records and on-device compression for large phone photos |
| Quality and customers | Weighted inspection templates with critical failure override, independent reinspection, corrective actions, customer requests with staff assignment, resolution, customer feedback and closure, elapsed or Qatar working-hours response and correction deadlines with seasonal hours and date closures, approved SLA exceptions and configurable site supervisor, management and owner escalation, contract quality targets, published location reports with aggregate SLA results and tenant-branded English, Arabic and bilingual PDF downloads |
| Resources | Inventory adjustments, atomic stock transfers, multi-line supplier purchase orders, partial stock receipts, unbilled stock returns, billed returns with supplier credit notes, and receipt-matched supplier invoices with external payment reconciliation, equipment maintenance history, versioned safety documents with independent approval and private PDFs, incident tracking, bulk training assignment, assessments and recurring certification assignments |
| Reporting | Dashboard, scoped CSV, branded English, Arabic and bilingual PDF exports, and printable previews with date, customer, site and status filters for service delivery, attendance, inspection quality, corrective actions, complaint resolution, SLA compliance, maintenance, inventory consumption and safety incidents, browser-printable report, downloadable renewal and monthly contract contribution and margin reports with prorated budgets, cost categories and separately recorded customer cash receipts and site-level on-time completion |
| SaaS operations | Trial and plan quotas, MFA-gated console for plan changes and per-workspace quota and feature overrides, operator-enrolled recurring monthly invoice generation, optional Stripe-hosted invoice payments and owner-authorized automatic collection and external-payment reconciliation, scoped in-app notifications and optional opt-in SMTP delivery with quiet hours, audit events, SQLite backup and restore validation, Dockerfile |
| Intelligence | Tenant-scoped operational analysis using database counts, 30-day stock consumption forecasts with open purchase orders, optional OpenAI draft summaries using aggregate counts only, and per-workspace usage limits |
| Qatar | Operational dates use Asia/Qatar, money is entered and displayed in QAR, address fields include zone, street and building, and Arabic with RTL covers navigation, dashboards, work and procurement forms, account settings, report controls, common notifications, field tools and service PDFs |

Set an automatic renewal draft term in days on a contract to opt in. During the configured notice period (30 days by default), the scheduler creates one draft starting the day after expiry and alerts management. Management can activate or cancel it. With automatic activation enabled, the scheduler activates the draft on its effective date if its predecessor has ended and the service location and catalogue service are active. Cancelling the automatic draft leaves manual renewal available.

Seasonal service hours apply to contracts configured to measure SLAs in working time. A dated window at the service location takes precedence over windows on ancestor locations and workspace-wide windows. A calendar closure takes precedence over seasonal hours.

SLA notification times are captured when a request or correction is created. Management receives breach alerts immediately by default. Contracts can set a later management alert and add timed alerts for assigned site supervisors and owners.

Managers can attach a supplier credit note to a billed stock return. Credits reduce the outstanding invoice balance and reopen order quantities for replacement. A credit recorded after payment preserves the original payment record and creates a refund balance. Finance can reconcile full or partial refunds against external payment references.

Finance can attribute matched supplier invoices to contracts with amount-limited allocations and export invoice balances, credits, allocated amounts and any credit-driven overallocations by invoice month. Finance can void and replace an allocation while retaining the original record and audit trail. Managers can allocate labour to a contract from a checked-out shift, using recorded elapsed time and an entered hourly QAR rate. Finance can void and reconcile those entries. The contract reports flag materials costs against a prorated materials budget, repeated overtime, completed unplanned visits, and declining contribution margins. Overtime and unplanned visits use explicitly assigned contract records. Margin comparisons combine versions of the same contract.

Platform operators can set a per-workspace percentage tax for new subscription invoices. The invoice retains its original subtotal, rate and tax when the configured rate changes. Existing invoices keep their original totals.

The current implementation uses Next.js and TypeScript with SQLite for local or persistent-host use and PostgreSQL for Vercel and Neon. It uses tenant-filtered SQL for records and resolves linked IDs under the applicable tenant and user scope. Business records are stored as typed-by-module JSON payloads with relational tenant membership, attachment and occurrence constraints. The M0 documents describe the target design.

The Saqrih Compliance feed exports tenant-scoped equipment service and training expiry dates, with independent owner-managed access keys.

## Local release verification

- The completion branch passed the production build, 27 PostgreSQL integration tests, and 26 SQLite integration tests. One PostgreSQL-specific test is skipped under SQLite.
- A local readiness run passed 120 signed-in snapshot requests at eight concurrent clients. A separate SQLite copy passed isolated restore and integrity checks. Production provider checks are tracked below. The Vercel function trace was copied to an isolated directory and successfully connected to PostgreSQL using only its bundled runtime dependencies.

- Synthetic provider tests exercise Google account linking, SiteOps MFA and one-time challenge consumption, alongside Stripe card consent, signed setup confirmation, and single collection of an eligible invoice.
- The SQLite backup passed an isolated restore and integrity checks. A local PostgreSQL dump restored one demo workspace and 49 records into a separate database.

Published service reports support manual WhatsApp sharing of a localized sign-in reminder. New alerts cover failed inspections, urgent site requests, overdue site work, low inventory, training expiry and upcoming subscription renewal. Equipment alerts also reach inventory managers.

## Remaining full-product scope

These are rounded engineering estimates of completion within each workstream. They account for implemented workflows, local verification and remaining release requirements. Each percentage uses its own scope.

| Workstream | Estimated complete | Remaining |
| --- | ---: | --- |
| Arabic localization and RTL printing | 94% | Review remaining integration and workflow messages and mixed-script samples with native Arabic readers. Platform billing errors and Arabic service PDF dates, counts and percentages are localized. |
| Additional workforce languages | 95% | All seven planned additional languages are available in the offline Field workspace. Review the translations with native speakers. |
| External sign-in | 85% estimated | Verify live Google and Microsoft Entra consent, linking, MFA and callbacks. Both providers are available as optional linked sign-in methods. |
| Direct accounting and Saqrih integrations | 75% | SiteOps provides quotation location lookup, draft import and status lookup, plus Xero reconciliation. Configure the live Quotation Studio producer and Compliance consumer, verify Xero with a real connection, and add accounting connectors. |
| Forecasting | 82% | Forecasts show observed cost ranges, and backtests report error magnitude and direction. Validate and tune the assumptions against real workspace data. |
| Profitability accounting | 88% | Verify labour, overhead and supplier invoice allocation and reconciliation against real accounts. Shared overhead supports equal allocation across eligible contracts with audited batch reversal. |
| Automated billing and payments | 90% | SiteOps applies effective-dated jurisdiction rates configured by platform operators and supports workspace overrides. Verify configured rates and complete live Stripe onboarding and collection tests. |
| Automated WhatsApp and web push | Implemented locally | Configure production VAPID keys and a Meta WhatsApp Business number, verify the approved template and test live delivery. |
| Platform admin tools | 97% | Verify managed Neon recovery settings live and run an isolated restore drill. A platform operator can check the configured branch and retention through the Neon API. Workspace support, MFA-protected announcements, job and SQLite backup outcomes, and owner exports are available. Subscription distribution and per-workspace usage are visible to platform operators. |
| AI assistants | 94% estimated | Verify live translation, contract-scope drafting, and report summaries with the configured provider. Operations questions use scoped analyses. Provider drafts require a configured OpenAI key and explicitly submitted text or aggregate counts. |
| Production readiness | 55% | The isolated Vercel bundle, local PostgreSQL restore and local forecast load check pass. Verify the live deployment revision and Neon connection, run a managed recovery drill and staging load tests, and complete the security review and rollout. |

Live provider verification in this environment has no configured provider secrets. Production rollout requires live provider verification.

A deployed Neon database can use the SQLite import command when migrating an existing workspace. See [Vercel deployment](VERCEL.md) for connection variables and setup verification.
