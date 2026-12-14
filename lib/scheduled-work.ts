import { runRecurringBilling } from './subscriptions'
import { db, transaction } from './db'
import type { Actor } from './auth'
import { generate, notifyUpcomingAndOverdue } from './operations'

export function runScheduledWork() {
  let failures = 0
  const owners = db.prepare(`
    SELECT a.id, a.tenant, a.email, a.role, a.scope, t.name, t.demo
    FROM tenants t JOIN accounts a ON a.tenant=t.id
    WHERE a.role='owner' AND a.active=1
  `).all() as Actor[]
  for (const owner of owners) {
    if (!owner.demo) {
      try { transaction(() => runRecurringBilling(owner.tenant)) }
      catch { failures++; console.error('Recurring billing failed for a workspace.') }
    }
    try {
      transaction(() => { generate(owner, false); notifyUpcomingAndOverdue(owner) })
    } catch {
      failures++
      console.error('Schedule generation failed for a workspace.')
    }
  }
  return failures
}
