# Product requirements

## Product and users

Qatar commercial cleaning contractors, facility service providers and property managers need to prove service delivery across customer sites. The product connects customer registration, location setup, service contracts, workforce assignments, schedules, QR checklists, evidence, inspections, remediation, reporting, profitability and renewal.

| Surface | Primary outcome |
| --- | --- |
| Platform administration | Operate tenants, trials, billing records, support and system health |
| Company workspace | See open work, missed tasks, complaints, staffing, SLA performance and expiring contracts, filtered by authorized site and time period |
| Employee workspace | Open assigned work on mobile, follow localized instructions, attach evidence and see submission status |
| Supervisor workspace | Inspect assigned locations, review evidence, assign corrections and verify reinspection |
| Customer portal | Review published evidence and reports, raise requests and monitor resolution for authorized locations |

## Functional requirements

| ID | Requirement and acceptance |
| --- | --- |
| F01 | Give each company its own workspace, settings, branding and memberships. Company owners invite staff with scoped roles. Revocation takes effect on the next protected operation. |
| F02 | Manage customers, contacts and hierarchies of sites, buildings, floors, rooms and areas. Preserve historical references when locations are archived. |
| F03 | Manage employees, supervisors, teams and effective-dated assignments. Plan shifts, record attendance and route timesheet corrections for approval with an audit trail. |
| F04 | Version service catalogues and issued contracts, including scope, service frequency, SLA targets, customer locations, effective dates and renewal dates. Report SLA misses with the rule and version used. |
| F05 | Generate recurring work orders and one-off jobs. Support holidays, rescheduling, reassignment and missed-task status. Replaying generation for the same occurrence produces one work order. |
| F06 | Publish versioned checklists supporting pass/fail, choice, text, numeric, photo, signature, acknowledgement and conditional fields. At submission validate required fields and evidence against the pinned version. |
| F07 | Generate printable and revocable location QR codes. An authenticated worker sees only eligible assigned work. Before/after evidence is private and linked to the submission. |
| F08 | Create weighted inspection templates, record answers and compute reproducible scores. Critical failures override the score at sign-off and open linked corrective actions. Closure requires the configured evidence and reinspection. |
| F09 | Accept customer complaints and service requests, assign owners and due times, and record resolution with separate internal and customer-visible timelines. |
| F10 | Publish approved site summaries, monthly reports and selected evidence. Customer views expose only assigned customer sites and approved public fields. Offer scoped PDF and CSV exports. |
| F11 | Track cleaning supplies, suppliers, stock locations, receipts, consumption and adjustments through a movement ledger. Alert on reorder thresholds. Track equipment allocation, service history and maintenance due dates. |
| F12 | Record safety incidents, hazards, actions and controlled safety documents. Track training assignments, completion, competency and expiry with authorized reminders. |
| F13 | Queue permitted employee submissions offline, display pending or rejected state clearly and reconcile immutable submissions exactly once at the domain boundary. |
| F14 | Notify on shift reminders, missed tasks, failed inspections, overdue corrections, complaints, stock, equipment, training, reports and renewals. Support in-app notifications, optional SMTP, manual WhatsApp sharing, preferences, escalation and quiet hours. |
| F15 | Report completion, quality, SLA, complaints, attendance and site trends with defined time ranges and denominators. Measure contract contribution using exact amounts with separately labeled budgeted, recorded and collected amounts. |
| F16 | Offer optional AI summaries, trend interpretation and draft suggestions with review before publication. Core operations continue during AI outages. |
| F17 | Support tenant status, plans, trials, meter limits, billing records, feature flags, support cases, announcements, job health, audit, backup monitoring and authorized data export. |
| F18 | Support later integrations with Saqrih Quotation Studio and Saqrih Compliance using versioned interfaces and tenant-scoped credentials. |
| F19 | Localize English and Arabic across each surface and export. Verify RTL, Qatar dates, currency, addresses, phones, workweeks and holidays. |

## Non-functional requirements

- Enforce tenant, action and record scope on the server, including workers, exports and files. Apply private-by-default evidence access, audit and configurable retention.
- Preserve immutable operational history and make scheduling, delivery, offline replay and task submission safe to retry.
- Design for keyboard use, clear focus, accessible contrast and mobile touch targets. Target WCAG 2.2 AA, subject to verification. Use forest green `#162D24`, lime `#C8F04A`, ivory `#F6F2E9` and sage `#718C78`.
- Paginate lists and run report generation and file processing asynchronously. Test the illustrative workload of 100 tenants, 50 employees each and 10 tasks per employee per day, or 50,000 tasks daily. Establish latency, throughput and storage thresholds before pilot.
- Support synthetic development data and free local operation. Measure recoverability in a restore drill before pilot.
- Exclude continuous employee surveillance, facial recognition, automatic disciplinary decisions and automatic payroll deductions. Regulatory or labor compliance claims require independent review.

## Plan hypotheses

| Plan | Proposed monthly price | Sites / employees | Examples |
| --- | --- | --- | --- |
| Starter | QAR 149 | 5 / 15 | QR, scheduling, basic inspections and reports |
| Professional | QAR 349 | 25 / 75 | Portal, SLAs, inventory, corrections and branded reports |
| Business | QAR 799 | 100 / 250 | Advanced analytics, profitability, AI, automation and priority support |
| Enterprise | Custom | Contractual | Negotiated quotas, integrations and support |

Plan and feature availability depend on delivered milestones. Pricing and willingness to pay require validation.
