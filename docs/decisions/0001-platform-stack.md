# ADR 0001 · Platform stack

**Status** Proposed at M0. Dependency compatibility will be verified before adoption.

- Use Next.js, React, TypeScript, CSS Modules and reusable tokens. A separate API frontend split would introduce deployment and contract overhead before independent consumers exist.
- Use Drizzle with SQLite locally and a PostgreSQL production path. Drizzle keeps schemas and SQL visible. Prisma remains an alternative if migration tooling or the selected driver fails the spike. SQLite and PostgreSQL use explicit dialect migrations and a shared semantic repository contract. Run foreign-key, exact money, concurrency and migration tests on both.
- Evaluate Auth.js with a supported database-backed session and identity provider or transport. Validate the chosen onboarding flow, session revocation and MFA integration. A mature self-hosted identity service is the fallback if requirements exceed the adapter.
- Use next-intl, a PWA with IndexedDB, open-source QR generation and browser scanning, Recharts where needed and print layouts or Playwright PDF generation. Verify camera permission, browser fallback, font shaping and offline capabilities on target devices.
- Use local private file storage, optional S3-compatible storage, optional Nodemailer SMTP and an optional server-side OpenAI adapter. Local development and tests use deterministic substitutes.
- Use a database-backed queue and separate worker. External queues and microservices are candidates if measured constraints warrant them.
- Use Vitest and Playwright. Verify framework, Node LTS, ORM, database, auth, web runtime and worker versions together. Pin versions, check licenses and dependency maintenance and run a clean install and production build before acceptance.
