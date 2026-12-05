import { randomUUID } from 'node:crypto'
import { add, audit, db } from './db'
import { trialLength } from './subscriptions'

export function identityFor(account: string) {
  const link = db.prepare('SELECT identity FROM workspace_links WHERE account=? AND accepted=1').get(account) as { identity: string } | undefined
  return link?.identity ?? account
}

export function identities(email: string) {
  return db.prepare(`
    SELECT a.id,a.password,a.email,a.tenant
    FROM accounts a LEFT JOIN workspace_links l ON l.account=a.id
    WHERE a.email=? AND l.account IS NULL AND a.password<>''
  `).get(email) as { id: string; password: string; email: string; tenant: string } | undefined
}

export function memberships(identity: string) {
  return db.prepare(`
    SELECT a.id,a.tenant,t.name,a.role,a.scope FROM accounts a JOIN tenants t ON t.id=a.tenant
    LEFT JOIN workspace_links l ON l.account=a.id
    WHERE a.active=1 AND (a.id=? OR (l.identity=? AND l.accepted=1))
    ORDER BY CASE WHEN a.id=? THEN 0 ELSE 1 END,t.name,a.id
  `).all(identity, identity, identity) as { id: string; tenant: string; name: string; role: string; scope: string }[]
}

export function addMembership(tenant: string, identity: string, role: string, scope: string, accepted: boolean) {
  const id = randomUUID()
  db.prepare("INSERT INTO accounts(id,tenant,email,password,role,scope) VALUES(?,?,?,'',?,?)").run(id, tenant, id + '@membership.siteops.invalid', role, scope)
  db.prepare('INSERT INTO workspace_links VALUES(?,?,?)').run(id, identity, Number(accepted))
  return id
}

export function createWorkspace(name: string, owner: { email: string; password: string } | { identity: string }) {
  const tenant = randomUUID()
  db.prepare('INSERT INTO tenants(id,name) VALUES(?,?)').run(tenant, name)
  const id = 'identity' in owner ? addMembership(tenant, owner.identity, 'owner', '', true) : randomUUID()
  if ('email' in owner) db.prepare("INSERT INTO accounts(id,tenant,email,password,role) VALUES(?,?,?,?,'owner')").run(id, tenant, owner.email, owner.password)
  db.prepare("INSERT INTO subscriptions VALUES(?,'Starter',?)").run(tenant, Date.now() + trialLength)
  add(tenant, 'preferences', 'Workspace preferences', 'Active', { currency: 'QAR', timeZone: 'Asia/Qatar' })
  audit(tenant, id, 'workspace:created', tenant)
  return id
}

export function clearIdentitySessions(identity: string, except = '') {
  db.prepare(`DELETE FROM sessions WHERE token<>? AND
    (account=? OR account IN (SELECT account FROM workspace_links WHERE identity=?))`).run(except, identity, identity)
}
