# Deploy SiteOps with Vercel and Neon

SiteOps can run its frontend and API on Vercel and persist workspaces, accounts, and evidence in Neon PostgreSQL. A separate backend is optional.

## Verify the preview before production

1. In the Vercel project, open **Deployments** and select the deployment built from `preview/siteops-completion`. Compare its source commit with the branch head on GitHub. Use **Visit** to copy that deployment's URL.
2. In **Storage**, connect a separate Neon branch to **Preview**. Confirm that a pooled connection appears in **Settings → Environment Variables** as `DATABASE_URL`, `POSTGRES_URL`, or `STORAGE_DATABASE_URL`. Keep existing production database bindings in place.
3. Set the Preview Node.js version to 24.x, set `SITEOPS_PUBLIC_URL` to the stable HTTPS preview origin that testers will use, and redeploy the completion branch after changing settings. If the origin changed during deployment, make the settings and the test URL agree before checking OAuth.
4. Under **Settings → Deployment Protection**, configure **Protection Bypass for Automation** if preview authentication is enabled. Supply the bypass secret to the process running the readiness check via a secure environment variable, using the configuration below.
5. Run the readiness check against the deployment. Confirm that it returns the expected Git revision and reports PostgreSQL. Use a test workspace to verify sign-in, evidence persistence, billing in test mode, and the integrations enabled for the pilot. Promote the tested release after those checks pass.

## Connect Neon

1. In the Vercel **siteops** project, open **Storage** and confirm the Neon database is connected to **Production**. The app reads `DATABASE_URL`, `POSTGRES_URL`, or `STORAGE_DATABASE_URL`, in that order. Use your Neon pooled connection string with TLS enabled. Keep it in a server-side project environment variable.
2. Set the project's Node.js version to **24.x**. Set `SITEOPS_PUBLIC_URL` to the exact HTTPS address customers will open (for example, `https://siteops-gold.vercel.app` if assigned to the production deployment). Leave `SITEOPS_DEMO` unset for production.
3. Set a random `CRON_SECRET` in Production to enable the included daily Vercel Cron. It runs at 01:00 UTC (04:00 in Qatar). For more frequent scheduling and email delivery, run `npm run worker` on a persistent host with the same Neon connection, or configure a more frequent Vercel cron schedule on a supporting plan.
4. Redeploy GitHub `main` to Production. Verify the deployment’s **Visit** link, then verify the custom `vercel.app` domain in the project’s **Domains** settings. Register a workspace, sign out and back in, and verify that work orders and uploaded evidence persist across requests.

The app initializes its schema on the first API request. The Neon database role must be able to create tables and indexes. Keep Preview on a separate Neon branch or disable its database credentials. When neither Neon nor an external backend is configured, Vercel shows a setup page and the data API returns HTTP 503.

## Diagnose `404 NOT_FOUND` on the public domain

Open the latest production deployment using **Visit** from its Vercel deployment page. If that address serves SiteOps but the public domain returns Vercel’s `404 NOT_FOUND`, check that the public domain is assigned to the same project and points to that production deployment. If the desired domain is unavailable, copy the production address Vercel lists under **Domains**. Update `SITEOPS_PUBLIC_URL` to match and redeploy.

An app setup screen or a 503 from `/api/siteops` means the request reached SiteOps. Check the production database variables and runtime logs there. The runtime log entry `SiteOps backend failure` identifies the failure stage, selected variable name, and sanitized error code.

Run `npm run check:readiness -- --require-postgres` with `SITEOPS_PUBLIC_URL` set to the expected public origin. A 404 from `/api/health` can also occur when the domain serves an older deployment. Compare the commit shown by Vercel with the GitHub commit that includes the health endpoint before changing database settings. When the Vercel system Git commit variable is available, `/api/health` reports it in the `SiteOps-Revision` header, even if the database is unavailable. Set `SITEOPS_EXPECTED_REVISION` to the intended Git SHA or a prefix of at least seven characters to make readiness fail on a mismatch. On a separately hosted backend, set `SITEOPS_RELEASE_SHA` to the full SHA of its build.

For a preview protected by Vercel Authentication, use the exact HTTPS `vercel.app` deployment URL and inject the project's **Protection Bypass for Automation** secret as `SITEOPS_VERCEL_BYPASS_SECRET` into the readiness-check process. The script sends it in the Vercel bypass request header to that preview and stops at redirects. Keep the secret in your environment or CI secret store. The check still expects SiteOps to reject unauthorized cron and unsigned Stripe webhook requests.

Before promotion, run `npm run build` and `npm run check:vercel-bundle` with `SITEOPS_TEST_POSTGRES_URL` pointing to an isolated test database. This check packages only the traced health route files, launches the Vercel runtime path, and verifies a PostgreSQL query in a temporary schema.

## Existing SQLite data

Neon starts with an empty database. If you have an existing SiteOps workspace on SQLite, stop writes, take a backup, and run the migration against a new empty Neon database before allowing Vercel traffic:

```sh
npm run backup -- /path/to/siteops-copy.sqlite
# Set DATABASE_URL securely in the migration process only.
npm run migrate-sqlite -- /path/to/siteops-copy.sqlite
```

The migration refuses a target that already has workspaces. It transfers tenant data, accounts, billing and evidence. Users must sign in again. Reissue any pending invitations and recovery links. Use Neon’s backup and restore features for PostgreSQL after migration.

## Alternative deployment with SQLite

Run the supplied Docker image as an HTTPS service with a durable volume at `/data` and start a worker with the same local database volume. To use Vercel solely as the frontend, set `SITEOPS_BACKEND_URL` to the separate backend’s HTTPS origin. Neon variables take precedence when both configurations exist. Set `SITEOPS_PUBLIC_URL` on the backend to the public frontend URL.

## Optional providers

Set Stripe and SMTP keys on the host handling the API. For invoice checkout, register the public `/api/payment-webhook` endpoint for `checkout.session.completed` and `checkout.session.expired` and set `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`. For automatic collection, also subscribe to `payment_intent.succeeded`, `payment_intent.payment_failed`, and `payment_intent.canceled`. Verify test checkout and QAR support before using live keys.

Field submissions send checklist responses and up to 4 MB total photo data in one request. If your deployment uses an external gateway, allow 4.1 MB for these authenticated requests.


## Opt-in notification channels

- For browser push, generate a VAPID key pair with `npx web-push generate-vapid-keys`. Set `SITEOPS_VAPID_PUBLIC_KEY`, `SITEOPS_VAPID_PRIVATE_KEY`, and `SITEOPS_VAPID_SUBJECT` (a valid mailto or HTTPS contact). Members enable browser notifications for the active workspace from their profile. The push itself only indicates there is a new notification.
- For WhatsApp, set `SITEOPS_WHATSAPP_NUMBER` (international digits for the business number), `SITEOPS_WHATSAPP_PHONE_ID`, `SITEOPS_WHATSAPP_TOKEN`, `SITEOPS_WHATSAPP_APP_SECRET`, `SITEOPS_WHATSAPP_VERIFY_TOKEN`, `SITEOPS_WHATSAPP_TEMPLATE`, and `SITEOPS_WHATSAPP_GRAPH_VERSION` (for example, a supported Meta version in the form `vNN.0`). `SITEOPS_WHATSAPP_TEMPLATE_LANGUAGE` defaults to `en`. Configure Meta to send message webhooks to `/api/whatsapp-webhook`. Use an approved generic template with no parameters. Members confirm opt-in by sending a one-time message from WhatsApp.
- Scheduled delivery uses workspace notification quiet hours, defaulting to 22:00–07:00 in Qatar. Use the existing worker or Cron setup for delivery. Verify receipt on a test device before enabling the channels for customers.


## Managed Neon recovery

Set `SITEOPS_NEON_API_KEY`, `SITEOPS_NEON_PROJECT_ID`, and `SITEOPS_NEON_BRANCH_ID` in the server environment alongside the database connection. Use a key scoped to the configured project where available. Platform operators can check the branch and its project-level recovery retention in **Platform administration**. A successful check verifies the settings returned by Neon. Run an isolated restore drill to demonstrate recoverability.

Restore a Neon point-in-time copy to a separate branch, then set `SITEOPS_RESTORE_POSTGRES_URL` to the new branch's connection string. Run `npm run restore-check:postgres` to check restored attachment contents, foreign-key validation and record counts in a read-only transaction. For an exact comparison, set `SITEOPS_RESTORE_EXPECT_WORKSPACES`, `SITEOPS_RESTORE_EXPECT_ACCOUNTS`, `SITEOPS_RESTORE_EXPECT_RECORDS`, `SITEOPS_RESTORE_EXPECT_ATTACHMENTS`, and `SITEOPS_RESTORE_EXPECT_INVOICES` to counts from the same recovery point. Keep the branch isolated from production app traffic while verifying it.


## Microsoft Entra sign-in

Register a server-side web app in the intended Microsoft Entra tenant. Configure `SITEOPS_MICROSOFT_TENANT_ID` (the tenant UUID), `SITEOPS_MICROSOFT_CLIENT_ID`, and `SITEOPS_MICROSOFT_CLIENT_SECRET`. Register the exact redirect URI `SITEOPS_PUBLIC_URL/api/siteops?microsoft-callback=1` with the public origin substituted for `SITEOPS_PUBLIC_URL` and no trailing slash before `/api`. Use the Entra OpenID scopes `openid profile email`. To link, users sign in to SiteOps first, confirm their SiteOps password, and choose the Entra account with their SiteOps email. Verify a live link and sign-in from both an MFA-enabled and a regular test account before rollout.
