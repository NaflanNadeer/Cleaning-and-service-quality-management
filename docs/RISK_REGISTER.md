# Risk register and owner decisions

| Risk | Initial severity | Mitigation and review gate |
| --- | --- | --- |
| Cross-tenant or customer data exposure | Critical | Policy and schema invariants, scoped projections and adversarial negative tests starting at M1 |
| Misconfigured privileged support | High | Explicit approval, time limits, MFA and audits at M12 |
| SQLite contention and job starvation | High | Load profiling, bounded workers and PostgreSQL migration exercise by M13 |
| Evidence storage, abuse or retention cost | High | Bounds, quotas, private files and representative load and restore test by M13 |
| Shared QR falsely treated as proof of presence | High | Represent it as a locator and verify workflow evidence at M6 |
| Offline access after revocation or conflicts | High | Cache minimization, expiry, reauthorization and sync tests at M17 |
| Arabic and calendar errors | High | Bilingual design review and device and PDF coverage by M11 |
| Undefined regulatory, labor or data residency obligations | High | Obtain appropriate local review and select hosting region before pilot |
| Incomplete financial inputs or misleading margins | Medium | Document metric definitions and reconcile representative examples at M18 |
| Unvalidated subscription economics | Medium | Validate prices, quotas and unit costs during pilot |
| AI leakage, unreliable suggestions or provider outage | High | Minimize input, review output, limit spend and exercise fallback at M19 |

Before M1, decide who can create tenants, the employee and customer invitation flow, the privileged MFA path and initial role delegation. Before pilot, establish hosting region, eligible pilot users, evidence retention and export policy, privacy review and measured recovery and load targets. Before billing and AI release, approve pricing, downgrade behavior, provider terms, spend controls and opt-in policy.
