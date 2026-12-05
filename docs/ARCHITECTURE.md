# System architecture

Use a modular monolith with a Next.js web process and a worker process sharing domain modules and one transactional database. Route handlers and server actions validate input, resolve identity and call application services. Services authorize actions and delegate to tenant-scoped repositories. The worker uses a scoped service identity with explicit capabilities per job type. Keep database transactions within a use case and publish durable outbox records alongside the mutation.

| Domain | Owns |
| --- | --- |
| Identity, tenancy and entitlement | Sessions, invitations, membership, grants, plans, subscriptions and quota reservations |
| Customers and locations | Customer organizations, contacts, site hierarchy and scoped QR destinations |
| Workforce | Employees, teams, assignments, shifts, attendance and timesheets |
| Service delivery | Catalogue, contract versions, SLAs, recurrence, work orders, checklist versions and submissions |
| Quality and customer service | Inspections, scoring, remediation, complaints and customer projections |
| Resources and safety | Stock, assets, maintenance, incidents, training and competency |
| Reporting and finance | Metric definitions, published report snapshots, cost allocations and renewal views |
| Platform services | Audit, private files, notifications, background execution, operational telemetry and optional AI |

Domains exchange explicit commands and event payloads with stable identifiers. A policy layer checks access, a data layer constrains queries and customer projections use allowlisted fields. Platform administration has a separate policy and data surface.

## Recurrence and jobs

Persist versioned rules, explicit local wall-time intent, time zone and exceptions. Materialize a bounded horizon using an explicit occurrence key tied to the stable rule and scheduled slot. In one transaction create the work order and notification outbox records, guarded by uniqueness. Rule changes reconcile future unstarted orders and preserve started or historical work. Handle skipped and repeated local times with a documented policy per schedule. Report generation, media processing and delivery use the same durable queue.

Jobs have due times, attempt counts, lease expiry, lease tokens and terminal state. Claim atomically, renew or reclaim expired leases, and fence completion by lease token. Retry transient failures with bounded backoff and surface exhausted jobs for audited replay. Side effects use idempotency keys and delivery records. SMTP has ambiguous delivery outcomes, so document possible duplicates following a connection failure after handoff.

## Offline and QR

Cache the application shell and minimum scoped task payload in IndexedDB, partitioned by authenticated actor and tenant. Stage each operation with a client-generated ID, intended record and pinned checklist version. Reauthenticate and reauthorize on upload. A server transaction stores the result under a unique tenant, actor and operation ID. Replays return the stored result if the payload matches, while collisions with different payloads are rejected. Competing terminal writes use optimistic state checks and surface reviewable conflicts. Clear scoped data on logout and apply device cache expiry. Offline revocation cannot immediately erase previously downloaded data.

QRs carry opaque high-entropy locators. Store token digests and support expiry, rotation and revocation. Resolve after authentication to a tenant and location, then authorize against the current membership and assignment. Require an explicit protected action to submit or change work. QR scans attest to opening a code and can be shared.

## Plans and AI

Version plan definitions and snapshot effective overrides per subscription. Resolve entitlements server-side. Use transactional counters or reservations for bounded quantities, reconcile measured storage and meter AI usage. At limit, block new usage for the affected feature and keep historical export and recovery paths available subject to authorization. Make trial expiry, grace periods and downgrade semantics explicit before billing implementation.

AI is an optional server adapter with scoped, minimized inputs, per-tenant usage limits and audit metadata. Treat retrieved text and provider output as untrusted. Require approval for drafts and exclude inspection decisions, incident closure, payroll, invoicing and contractual commitments from AI capabilities. Test with deterministic adapters including timeouts and disabled configuration.
