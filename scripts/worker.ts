import { deliverNotifications } from '../lib/notification-email'
import { db, transaction } from '../lib/db'
import type { Actor } from '../lib/auth'
import { generate, notifyUpcomingAndOverdue } from '../lib/operations'

function tick() {
  const owners = db.prepare(`
    SELECT a.id, a.tenant, a.email, a.role, a.scope, t.name, t.demo
    FROM tenants t JOIN accounts a ON a.tenant=t.id
    WHERE a.role='owner' AND a.active=1
  `).all() as Actor[]
  for (const owner of owners) {
    try {
      transaction(() => { generate(owner, false); notifyUpcomingAndOverdue(owner) })
    } catch (error) {
      console.error('Schedule generation failed for a workspace.', error)
    }
  }
}
let delivery: Promise<void> | undefined
function run() {
  tick()
  delivery ??= deliverNotifications().catch(() => console.error('Notification delivery batch failed.')).finally(() => { delivery = undefined })
}
run()
const clock = setInterval(run, 60_000)
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => { clearInterval(clock); await delivery; db.close() })
}
