# Logical database design

Tenant-owned rows carry a non-null tenant ID. Parent references use composite foreign keys to a unique `(tenant_id, id)` key. Transactional validation handles constraints that cross workflows, such as ensuring a contract and site share a customer. Platform identities and versioned plan definitions are global. Customer memberships and scoped assignments use explicit join records.

```mermaid
erDiagram
    TENANT ||--o{ MEMBERSHIP : grants
    USER ||--o{ MEMBERSHIP : holds
    TENANT ||--o{ CUSTOMER : serves
    CUSTOMER ||--o{ SITE : owns
    SITE ||--o{ LOCATION_NODE : contains
    LOCATION_NODE o|--o{ LOCATION_NODE : parents
    LOCATION_NODE ||--o{ QR_CODE : identifies
    CUSTOMER ||--o{ CONTRACT : signs
    CONTRACT ||--o{ CONTRACT_VERSION : versions
    CONTRACT_VERSION ||--o{ CONTRACT_SITE : covers
    SITE ||--o{ CONTRACT_SITE : receives
    CONTRACT_SITE ||--o{ RECURRING_RULE : schedules
    RECURRING_RULE o|--o{ WORK_ORDER : generates
    LOCATION_NODE ||--o{ WORK_ORDER : hosts
    CHECKLIST_TEMPLATE ||--o{ CHECKLIST_VERSION : publishes
    CHECKLIST_VERSION ||--o{ WORK_ORDER : prescribes
    WORK_ORDER ||--o{ TASK_SUBMISSION : receives
    TASK_SUBMISSION ||--o{ CHECKLIST_ANSWER : contains
    WORK_ORDER o|--o{ INSPECTION : evaluated_by
    INSPECTION ||--o{ CORRECTIVE_ACTION : opens
    CUSTOMER ||--o{ COMPLAINT : raises
    TENANT ||--o{ SUBSCRIPTION : holds
    PLAN_VERSION ||--o{ SUBSCRIPTION : defines
```

| Domain | Additional relations and constraints |
| --- | --- |
| Identity | User sessions and invitations, tenant settings, roles, permissions, membership roles, customer memberships and site grants. A grant includes an allowed resource and effective window. |
| Locations | Location parent and child share tenant and site. Prevent hierarchy cycles. Customer contacts and assignments refer to the matching customer and site. |
| Workforce | Employees may link a membership. Teams, team members, employee assignments, shifts, shift assignments, attendance events, timesheets and corrections retain effective dates and actor records. |
| Contracts | Service catalogue versions, contract requirements, SLA rules and schedule exceptions pin the effective source versions. |
| Work | Work assignments, events, checklist items, answers and evidence links. Enforce a unique recurrence occurrence and at most one accepted final submission per task. |
| Quality | Inspection templates and versions, answers, scores, corrective action events and reinspection links. Pin weights, rules and outcome at submission. |
| Requests | Complaints belong to one customer and optionally one of its sites. Messages and events carry visibility. |
| Resources | Assets, assignments, maintenance records, suppliers, inventory items, stock locations and append-only stock movements. Stock changes and balances update atomically. |
| Safety | Incidents, incident actions, safety documents, courses, assignments and training records with separate grants. |
| Reporting | Report runs and immutable published snapshots, costs and revenue records. Use exact integer minor units and currency codes with validated rounding for derived amounts. |
| Infrastructure | File metadata and links, audit events, background jobs, outbox, idempotency keys, notifications, preferences, delivery attempts, usage meters and AI requests and approved drafts. |

Index tenant and domain access paths, including tenant/site/date, tenant/assignee/status, and queue state/due time. Use stable IDs and UTC timestamps for instants. Archive business entities referenced by immutable records. Corrections append superseding records and include the original reference, actor and reason. Where PostgreSQL row policies are introduced, evaluate transaction-scoped tenant context and safe connection pooling before enabling them.
