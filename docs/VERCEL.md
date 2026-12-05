# Deploy SiteOps with Vercel

Vercel serves the Next.js interface. A separate always-on Node.js deployment handles authenticated API requests, SQLite, evidence storage and the scheduling worker. The supplied Dockerfile runs the backend. Use a host with durable local storage. This topology keeps database and attachment writes on that host.

## Persistent backend

1. Build the Docker image from this repository and start it as an HTTPS service. Mount a durable volume at `/data`. The image defaults to `SITEOPS_DB=/data/siteops.sqlite`. An existing SQLite backup can be restored while the service is stopped.
2. Run `npm run worker` from the same image on the same host, using the same mounted database volume. SQLite WAL requires both processes to share a local filesystem. Use one backend instance unless the storage architecture changes.
3. Set `SITEOPS_PUBLIC_URL` on the backend to the exact URL users will open on Vercel, such as `https://siteops.example.com`. This controls the browser origin check and public QR and recovery links. Set `SITEOPS_DEMO=0`.
4. Keep the backend at a separate origin, such as `https://siteops-api.example.com`. Allow HTTPS requests to its API routes. The backend applies the application’s authorization independently of Vercel.

## Vercel

1. Import the GitHub repository into Vercel using **Next.js** and Node.js **24.x**.
2. Set `SITEOPS_BACKEND_URL` to the backend HTTPS origin without a path. Leave `SITEOPS_DEMO` unset for a normal deployment.
3. Deploy and open the canonical frontend URL. API requests use the frontend’s same-origin paths, which Vercel rewrites to the backend. For each separate preview environment, use a separate backend and database configured with the preview’s public origin.
4. Verify registration, sign-in, QR links, evidence upload and download, and a scheduled worker run. Restart the backend and verify that the data persists. Keep regular database backups off the backend host.

A Vercel deployment with no backend URL shows a setup page and returns HTTP 503 for data requests. Adding the environment variable requires a redeploy. The Vercel frontend does not open a writable SQLite database. If you want a single host today, run the Docker image and worker directly on a host with a persistent volume.

## Optional invoice checkout

Set `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` on the persistent backend only. Register `/api/payment-webhook` at the public Vercel origin for `checkout.session.completed` and `checkout.session.expired`. Use the webhook signing secret for that endpoint. Begin with Stripe test mode and a test invoice. Verify that QAR payments are supported by your activated merchant account before switching to live keys.

Owners open invoice checkout from workspace settings. A browser redirect never marks an invoice paid. Only a verified webhook with a matching invoice, checkout, amount and currency updates settlement. Platform staff can also reconcile payments received outside Stripe when an invoice has no active checkout. A checkout with an unconfirmed provider outcome remains locked until reconciliation.

Field submissions send checklist responses and up to 4 MB total photo data in one request. If your backend gateway applies its own upload limit, allow 4.1 MB for these authenticated requests.
