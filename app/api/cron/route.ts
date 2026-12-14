import { createHash, timingSafeEqual } from 'node:crypto'
import { databaseUrl, logBackendFailure, unavailableBackend } from '../../../lib/hosting'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET
  const digest = (value: string) => createHash('sha256').update(value).digest()
  if (!secret || !timingSafeEqual(digest(request.headers.get('authorization') ?? ''), digest('Bearer ' + secret))) {
    return Response.json({ error: 'Unauthorized.' }, { status: 401 })
  }
  if (!databaseUrl()) return unavailableBackend()
  try {
    const { runScheduledBatch } = await import('../../../lib/scheduled-batch')
    const ok = await runScheduledBatch('cron')
    return Response.json({ ok }, { status: ok ? 200 : 500, headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    logBackendFailure('initialization', error)
    return unavailableBackend()
  }
}
