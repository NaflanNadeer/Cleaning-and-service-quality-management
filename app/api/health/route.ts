import { databaseUrl, logBackendFailure, mayRunBackend } from '../../../lib/hosting'

export const runtime = 'nodejs'

export async function GET() {
  const headers = new Headers({ 'Cache-Control': 'no-store' })
  const revision = process.env.VERCEL_GIT_COMMIT_SHA || process.env.SITEOPS_RELEASE_SHA
  if (revision && /^[a-f0-9]{40}$/i.test(revision)) headers.set('SiteOps-Revision', revision.toLowerCase())
  if (mayRunBackend()) {
    try {
      const { db } = await import('../../../lib/db')
      db.prepare('SELECT COUNT(*) FROM (SELECT id FROM invoices LIMIT 1) AS billing_ready').get()
      return Response.json({ status: 'ready', storage: databaseUrl() ? 'postgresql' : 'sqlite' }, { headers })
    } catch (error) {
      logBackendFailure('health check', error)
    }
  }
  return Response.json({ status: 'unavailable' }, { status: 503, headers })
}
