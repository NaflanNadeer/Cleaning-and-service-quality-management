import { runAutomaticPayments } from '../lib/automatic-payments'
import { deliverNotifications } from '../lib/notification-email'
import { db } from '../lib/db'
import { runScheduledWork } from '../lib/scheduled-work'

let delivery: Promise<void> | undefined
function run() {
  runScheduledWork()
  delivery ??= runAutomaticPayments().then(deliverNotifications).catch(() => console.error('Notification delivery batch failed.')).finally(() => { delivery = undefined })
}
run()
const clock = setInterval(run, 60_000)
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => { clearInterval(clock); await delivery; db.close() })
}
