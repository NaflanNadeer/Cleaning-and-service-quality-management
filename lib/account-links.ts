import { randomBytes } from 'node:crypto'
import { hash, passwordHash } from './auth'
import { clearIdentitySessions } from './workspaces'
import { audit, db } from './db'

export function issueAccountLink(account: string, purpose: 'invite' | 'reset') {
  const token = randomBytes(32).toString('base64url')
  db.prepare('DELETE FROM account_links WHERE account=? OR expires<=?').run(account, Date.now())
  db.prepare('INSERT INTO account_links VALUES(?,?,?,?)').run(hash(token), account, purpose, Date.now() + (purpose === 'invite' ? 86_400_000 : 3_600_000))
  return token
}

export function redeemAccountLink(token: string, password: string, purpose: string) {
  if (!/^[\w-]{43}$/.test(token) || !['invite', 'reset'].includes(purpose)) return false
  const record = db.prepare(`
    SELECT a.id,a.tenant,w.identity FROM account_links l
    JOIN accounts a ON a.id=l.account
    LEFT JOIN workspace_links w ON w.account=a.id
    WHERE l.token=? AND l.purpose=? AND l.expires>? AND (a.active=1 OR (l.purpose='reset' AND EXISTS (
      SELECT 1 FROM workspace_links m JOIN accounts linked ON linked.id=m.account
      WHERE m.identity=a.id AND m.accepted=1 AND linked.active=1
    )))
  `).get(hash(token), purpose, Date.now()) as { id: string; tenant: string; identity: string | null } | undefined
  if (!record) return false
  if (record.identity) {
    if (purpose !== 'invite') return false
    db.prepare('UPDATE workspace_links SET accepted=1 WHERE account=?').run(record.id)
  } else {
    if (password.length < 12 || password.length > 128) return false
    db.prepare('UPDATE accounts SET password=? WHERE id=?').run(passwordHash(password), record.id)
    clearIdentitySessions(record.id)
  }
  db.prepare('DELETE FROM account_links WHERE account=?').run(record.id)

  audit(record.tenant, record.id, purpose === 'invite' ? 'account:accept-invitation' : 'account:reset-password', record.id)
  return true
}
