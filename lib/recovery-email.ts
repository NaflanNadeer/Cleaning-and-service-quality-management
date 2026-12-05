import nodemailer from 'nodemailer'
import { issueAccountLink } from './account-links'
import { audit, db, transaction } from './db'

function configuration() {
  const raw = process.env.SITEOPS_SMTP_URL
  const origin = process.env.SITEOPS_PUBLIC_URL
  const from = process.env.SITEOPS_SMTP_FROM
  if (!raw || !origin || !from) return
  try {
    const server = new URL(raw)
    const publicUrl = new URL('/', origin)
    if (!['smtp:', 'smtps:'].includes(server.protocol) || publicUrl.protocol !== 'https:') return
    return { server, publicUrl, from }
  } catch { return }
}
export function recoveryEmailEnabled() {
  return !!configuration()
}
export async function sendRecoveryEmail(email: string) {
  const config = configuration()
  if (!config) return
  const message = transaction(() => {
    const account = db.prepare(`
      SELECT a.id,a.tenant,a.email FROM accounts a JOIN tenants t ON t.id=a.tenant
      WHERE a.email=? AND a.active=1 AND a.password<>'' AND t.demo=0
    `).get(email) as { id: string; tenant: string; email: string } | undefined
    if (!account) return
    const recentlyIssued = db.prepare("SELECT 1 FROM account_links WHERE account=? AND purpose='reset' AND expires>?").get(account.id, Date.now() + 55 * 60_000)
    if (recentlyIssued) return
    config.publicUrl.hash = 'reset=' + issueAccountLink(account.id, 'reset')
    audit(account.tenant, account.id, 'account:email-reset-requested', account.id)
    return { to: account.email, url: config.publicUrl.href }
  })
  if (!message) return
  const url = config.server
  const transport = nodemailer.createTransport({
    host: url.hostname,
    port: url.port ? Number(url.port) : url.protocol === 'smtps:' ? 465 : 587,
    secure: url.protocol === 'smtps:',
    requireTLS: url.protocol === 'smtp:',
    auth: url.username ? { user: decodeURIComponent(url.username), pass: decodeURIComponent(url.password) } : undefined,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 12_000,
  })
  try {
    await transport.sendMail({
      from: config.from,
      to: message.to,
      subject: 'Reset your SiteOps password',
      text: 'A password reset was requested for your SiteOps account. Open this one-time link within an hour:\n\n' + message.url + '\n\nIf you did not request this, you can ignore this email.',
      disableFileAccess: true,
      disableUrlAccess: true,
    })
  } catch {
    console.error('SiteOps could not deliver a password recovery email.')
  } finally { transport.close() }
}
