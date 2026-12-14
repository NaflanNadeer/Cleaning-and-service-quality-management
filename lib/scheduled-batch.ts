import { runAutomaticPayments } from './automatic-payments'
import { startJob } from './job-status'
import { deliverNotifications } from './notification-email'
import { deliverWhatsAppNotifications } from './notification-whatsapp'
import { deliverPushNotifications } from './notification-push'
import { runScheduledWork } from './scheduled-work'

export async function runScheduledBatch(source: 'cron' | 'worker') {
  const finish = startJob(source)
  let ok = false
  try {
    const failures = runScheduledWork()
    await runAutomaticPayments()
    await deliverNotifications()
    await deliverPushNotifications()
    await deliverWhatsAppNotifications()
    ok = failures === 0
    return ok
  } catch {
    console.error('SiteOps scheduled batch failed.', { source })
    return false
  } finally {
    finish(ok)
  }
}
