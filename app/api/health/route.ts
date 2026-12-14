import { databaseUrl, logBackendFailure, mayRunBackend } from '../../../lib/hosting'

export const runtime = 'nodejs'

export async function GET() {
  const headers = { 'Cache-Control': 'no-store' }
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
