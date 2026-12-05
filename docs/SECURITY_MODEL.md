# Security and threat model

Trust boundaries include public clients, authenticated browsers, privileged platform staff, background workers, private storage and external providers. Treat all external data as untrusted. Reauthorize at every entry point using the action, active tenant, effective grant, record owner and lifecycle state. Apply the same checks to pages, routes, actions, files, exports and queued work.

| Threat | Proposed control and verification |
| --- | --- |
| Cross-tenant or cross-site reads and writes | Resolve active membership from the server session. Query by tenant and scoped resource. Enforce composite references. Test object ID swapping in lists, mutations, exports and jobs. |
| Session theft or stale grants | Use opaque revocable database-backed sessions in secure, HttpOnly, SameSite cookies over TLS. Rotate on authentication or privilege changes. Protect state-changing requests against CSRF. Hash one-time invitation tokens and rate-limit login and redemption. |
| Platform privilege abuse | Separate platform and workspace grants. Require MFA for privileged production users, time-bound authorized support access and independently reviewable audit events. |
| Public QR and offline replay | Treat QR as a locator, authorize current access server-side, throttle lookup and enforce revocation. Recheck offline actions on sync and record idempotency with request fingerprints. |
| Malicious or oversized upload | Authorize a pending upload against the target record and quota. Use random object keys, validate detected types and size, and quarantine before linking or serving. Reject active formats by default. Bound pixel count and transform images to remove metadata. Enforce authorized download, with short-lived signed URLs only where the risk is accepted. |
| Customer data leakage | Expose published projections with explicit field allowlists. Separate guest customer grants, internal notes, employee personal information and financial data. Verify rendered and exported content. |
| Injection, unsafe exports and redirects | Use parameterized queries, validated schemas and escaped rendering. Protect CSV exports from formula injection and validate local redirect targets. Constrain future webhooks against unsafe outbound destinations. |
| Evidence loss or manipulation | Pin versions and evidence references, audit access and significant mutations, and preserve consistent backup manifests. Record reason and approver for amendments. |
| Leaks through integrations or logs | Minimize notification and AI payloads. Redact secrets, session or QR tokens and PII from logs. Keep provider secrets server-side and scoped. Validate signed inbound events before processing. |
| Resource exhaustion | Rate-limit by actor and where appropriate source, bound uploads and report workloads, paginate data and enforce fair job concurrency and tenant quotas. |

File metadata includes tenant, purpose, lifecycle state, checksum, owner, size and storage key. Sweep expired staged objects and enforce retention including legal holds and backup expiry. Scope signed URLs narrowly and account for their lifetime when access is revoked. Audit events include actor, tenant, action, object, outcome and correlation ID, with separate access controls and restricted retention.
