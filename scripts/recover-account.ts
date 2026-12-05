import { issueAccountLink } from '../lib/account-links'
import { audit, db, transaction } from '../lib/db'

const email = process.argv[2]?.trim().toLowerCase()
const origin = process.env.SITEOPS_PUBLIC_URL
if (!email || !origin) throw new Error('Set SITEOPS_PUBLIC_URL and pass the verified account email.')
const url = new URL('/', origin)
if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('Account recovery requires HTTPS.')
const token = transaction(() => {
  const account = db.prepare(`SELECT a.id,a.tenant FROM accounts a JOIN tenants t ON t.id=a.tenant
    WHERE a.email=? AND a.password<>'' AND t.demo=0 AND
      (a.active=1 OR EXISTS (SELECT 1 FROM workspace_links l JOIN accounts m ON m.id=l.account
      WHERE l.identity=a.id AND l.accepted=1 AND m.active=1))`).get(email) as { id: string; tenant: string } | undefined
  if (!account) throw new Error('Account unavailable.')
  audit(account.tenant, 'local-platform-operator', 'account:issue-reset', account.id)
  return issueAccountLink(account.id, 'reset')
})
url.hash = 'reset=' + token
console.log(url.href)
db.close()
