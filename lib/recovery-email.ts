import { mailConfiguration, sendSiteOpsMail } from './mail'
import { issueAccountLink } from './account-links'
import { audit, db, transaction } from './db'

export function recoveryEmailEnabled() {
  return !!mailConfiguration()
}
export async function sendRecoveryEmail(email: string) {
  const config = mailConfiguration()
  if (!config) return
  const message = transaction(() => {
    const account = db.prepare(`
      SELECT a.id,a.tenant,a.email FROM accounts a JOIN tenants t ON t.id=a.tenant
      WHERE a.email=? AND a.password<>'' AND t.demo=0 AND
      (a.active=1 OR EXISTS (SELECT 1 FROM workspace_links l JOIN accounts m ON m.id=l.account
      WHERE l.identity=a.id AND l.accepted=1 AND m.active=1))
    `).get(email) as { id: string; tenant: string; email: string } | undefined
    if (!account) return
    const recentlyIssued = db.prepare("SELECT 1 FROM account_links WHERE account=? AND purpose='reset' AND expires>?").get(account.id, Date.now() + 55 * 60_000)
    if (recentlyIssued) return
    config.publicUrl.hash = 'reset=' + issueAccountLink(account.id, 'reset')
    audit(account.tenant, account.id, 'account:email-reset-requested', account.id)
    return { to: account.email, url: config.publicUrl.href }
  })
  if (!message) return
  try {
    await sendSiteOpsMail(config, {
      to: message.to,
      subject: 'Reset your SiteOps password',
      text: 'A password reset was requested for your SiteOps account. Open this one-time link within an hour:\n\n' + message.url + '\n\nIf you did not request this, you can ignore this email.',
    })
  } catch {
    console.error('SiteOps could not deliver a password recovery email.')
  }
}
