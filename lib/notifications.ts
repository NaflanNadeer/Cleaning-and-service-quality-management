import { db } from './db'

type Recipient = { role: 'employee' | 'customer'; scope: string } | { role: 'management' | 'ownership' | 'inventory-management' } | { account: string }
export function notify(tenant: string, recipient: Recipient, key: string, message: string) {
  const created = new Date().toISOString()
  if ('account' in recipient) {
    db.prepare(`
      INSERT INTO notifications(account,event_key,message,created)
      SELECT id,?,?,? FROM accounts WHERE tenant=? AND id=? AND active=1
      ON CONFLICT DO NOTHING
    `).run(key, message, created, tenant, recipient.account)
  } else if (!('scope' in recipient)) {
    db.prepare(`
      INSERT INTO notifications(account,event_key,message,created)
      SELECT id,?,?,? FROM accounts WHERE tenant=? AND active=1 AND (
        (?=1 AND role='owner') OR (role='manager' AND scope=?)
      )
      ON CONFLICT DO NOTHING
    `).run(key, message, created, tenant, Number(recipient.role !== 'inventory-management'), recipient.role === 'inventory-management' ? 'role:inventory-manager' : recipient.role === 'management' ? '' : null)
  } else {
    db.prepare(`
      INSERT INTO notifications(account,event_key,message,created)
      SELECT id,?,?,? FROM accounts WHERE tenant=? AND active=1 AND role=? AND scope=?
      ON CONFLICT DO NOTHING
    `).run(key, message, created, tenant, recipient.role, recipient.scope)
  }
}
