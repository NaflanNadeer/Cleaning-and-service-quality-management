import { createHash, timingSafeEqual } from 'node:crypto'
import { databaseUrl, unavailableBackend } from '../../../lib/hosting'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET
  const digest = (value: string) => createHash('sha256').update(value).digest()
  if (!secret || !timingSafeEqual(digest(request.headers.get('authorization') ?? ''), digest('Bearer ' + secret))) {
    return Response.json({ error: 'Unauthorized.' }, { status: 401 })
  }
  if (!databaseUrl()) return unavailableBackend()
  const { runScheduledWork } = await import('../../../lib/scheduled-work')
  const { deliverNotifications } = await import('../../../lib/notification-email')
  runScheduledWork()
  const { runAutomaticPayments } = await import('../../../lib/automatic-payments')
  await runAutomaticPayments()
  await deliverNotifications()
  return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } })
}
