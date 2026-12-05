import { db } from './db'

type Recipient = { role: 'employee' | 'customer'; scope: string } | { role: 'management' | 'ownership' }
export function notify(tenant: string, recipient: Recipient, key: string, message: string) {
  const created = new Date().toISOString()
  if (!('scope' in recipient)) {
    db.prepare(`
      INSERT INTO notifications(account,event_key,message,created)
      SELECT id,?,?,? FROM accounts WHERE tenant=? AND active=1 AND (role='owner' OR (?=1 AND role='manager' AND scope=''))
      ON CONFLICT DO NOTHING
    `).run(key, message, created, tenant, Number(recipient.role === 'management'))
  } else {
    db.prepare(`
      INSERT INTO notifications(account,event_key,message,created)
      SELECT id,?,?,? FROM accounts WHERE tenant=? AND active=1 AND role=? AND scope=?
      ON CONFLICT DO NOTHING
    `).run(key, message, created, tenant, recipient.role, recipient.scope)
  }
}
