import { db } from './db'

type Recipient = { role: 'employee' | 'customer'; scope: string } | { role: 'management' }
export function notify(tenant: string, recipient: Recipient, key: string, message: string) {
  const created = new Date().toISOString()
  if (recipient.role === 'management') {
    db.prepare(`
      INSERT OR IGNORE INTO notifications(account,event_key,message,created)
      SELECT id,?,?,? FROM accounts WHERE tenant=? AND active=1 AND role IN ('owner','manager') AND scope=''
    `).run(key, message, created, tenant)
  } else {
    db.prepare(`
      INSERT OR IGNORE INTO notifications(account,event_key,message,created)
      SELECT id,?,?,? FROM accounts WHERE tenant=? AND active=1 AND role=? AND scope=?
    `).run(key, message, created, tenant, recipient.role, recipient.scope)
  }
}
