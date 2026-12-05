import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { db } from './db'

export type Actor = { id: string; tenant: string; email: string; role: 'owner' | 'manager' | 'employee' | 'customer'; scope: string; name: string; demo: number }
export const hash = (value: string) => createHash('sha256').update(value).digest('hex')
export function passwordHash(password: string) {
  const salt = randomBytes(16).toString('hex')
  return salt + ':' + scryptSync(password, salt, 64).toString('hex')
}
const emptyHash = passwordHash('unused')
export function matches(password: string, digest = emptyHash) {
  const [salt, expected] = digest.split(':')
  return timingSafeEqual(scryptSync(password, salt, 64), Buffer.from(expected, 'hex'))
}
export function startSession(id: string) {
  const token = randomBytes(32).toString('base64url')
  db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now())
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hash(token), id, Date.now() + 43_200_000)
  return token
}
export function actor(token?: string) {
  if (!token) return
  return db.prepare(`
    SELECT a.id,a.tenant,a.email,a.role,a.scope,t.name,t.demo FROM sessions s
    JOIN accounts a ON a.id=s.account JOIN tenants t ON t.id=a.tenant
    WHERE s.token=? AND s.expires>? AND a.active=1
  `).get(hash(token), Date.now()) as Actor | undefined
}
