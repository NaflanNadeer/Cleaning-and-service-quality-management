import { audit, db, transaction } from '../lib/db'

const [action, email] = process.argv.slice(2)
if (!['grant', 'revoke'].includes(action) || !email) throw new Error('Usage: npm run platform-operator -- grant|revoke <verified-email>')
transaction(() => {
  const account = db.prepare(`SELECT a.id,a.tenant,COALESCE(m.enabled,0) AS enabled
    FROM accounts a JOIN tenants t ON t.id=a.tenant LEFT JOIN second_factors m ON a.id=m.account
    WHERE a.email=? AND a.active=1 AND t.demo=0`).get(email.trim().toLowerCase()) as { id: string; tenant: string; enabled: number } | undefined
  if (!account) throw new Error('Account unavailable.')
  if (action === 'grant') {
    if (!account.enabled) throw new Error('Enable the account authenticator before granting access.')
    db.prepare('INSERT INTO platform_operators VALUES(?,?) ON CONFLICT DO NOTHING').run(account.id, new Date().toISOString())
  } else db.prepare('DELETE FROM platform_operators WHERE account=?').run(account.id)
  audit(account.tenant, 'local-platform-operator', 'platform:' + action, account.id)
})
console.log('Platform access updated.')
db.close()
