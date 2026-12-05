import { randomBytes } from 'node:crypto'
import { hash, passwordHash } from './auth'
import { audit, db } from './db'

export function issueAccountLink(account: string, purpose: 'invite' | 'reset') {
  const token = randomBytes(32).toString('base64url')
  db.prepare('DELETE FROM account_links WHERE account=? OR expires<=?').run(account, Date.now())
  db.prepare('INSERT INTO account_links VALUES(?,?,?,?)').run(hash(token), account, purpose, Date.now() + (purpose === 'invite' ? 86_400_000 : 3_600_000))
  return token
}

export function redeemAccountLink(token: string, password: string, purpose: string) {
  if (!/^[\w-]{43}$/.test(token) || password.length < 12 || password.length > 128 || !['invite', 'reset'].includes(purpose)) return false
  const record = db.prepare(`
    SELECT a.id,a.tenant FROM account_links l
    JOIN accounts a ON a.id=l.account
    WHERE l.token=? AND l.purpose=? AND l.expires>? AND a.active=1
  `).get(hash(token), purpose, Date.now()) as { id: string; tenant: string } | undefined
  if (!record) return false
  db.prepare('UPDATE accounts SET password=? WHERE id=?').run(passwordHash(password), record.id)
  db.prepare('DELETE FROM account_links WHERE account=?').run(record.id)
  db.prepare('DELETE FROM sessions WHERE account=?').run(record.id)
  audit(record.tenant, record.id, purpose === 'invite' ? 'account:accept-invitation' : 'account:reset-password', record.id)
  return true
}
