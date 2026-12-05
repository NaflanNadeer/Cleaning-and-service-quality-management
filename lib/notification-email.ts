import { createHash } from 'node:crypto'
import { db, transaction } from './db'
import { mailConfiguration, sendSiteOpsMail } from './mail'
import { requireThat } from './operations'

type Settings = { email: number; quiet_start: number; quiet_end: number }
export function deliverySettings(account: string) {
  const settings = db.prepare('SELECT email,quiet_start,quiet_end FROM notification_settings WHERE account=?').get(account) as Settings | undefined
  return { enabled: !!mailConfiguration(), email: !!settings?.email, quietStart: settings?.quiet_start ?? 22, quietEnd: settings?.quiet_end ?? 7 }
}
export function updateDelivery(account: string, input: Record<string, unknown>) {
  const { enabled, quietStart, quietEnd } = input
  requireThat(typeof enabled === 'boolean' && typeof quietStart === 'number' && Number.isInteger(quietStart) && quietStart >= 0 && quietStart <= 23 &&
    typeof quietEnd === 'number' && Number.isInteger(quietEnd) && quietEnd >= 0 && quietEnd <= 23, 'Enter quiet hours from 0 to 23.')
  if (enabled) requireThat(mailConfiguration(), 'SMTP delivery is unavailable.', 503)
  db.prepare(`INSERT INTO notification_settings VALUES(?,?,?,?,?)
    ON CONFLICT(account) DO UPDATE SET email=excluded.email, quiet_start=excluded.quiet_start, quiet_end=excluded.quiet_end,
    since=CASE WHEN notification_settings.email=excluded.email THEN notification_settings.since ELSE excluded.since END`)
    .run(account, Number(enabled), new Date().toISOString(), quietStart, quietEnd)
}

export async function deliverNotifications() {
  const config = mailConfiguration()
  if (!config) return
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Qatar', hour: '2-digit', hourCycle: 'h23' }).format(new Date()))
  const now = Date.now()
  const pending = db.prepare(`
    SELECT n.account,n.event_key,COALESCE(root.email,a.email) AS email
    FROM notifications n JOIN notification_settings s ON s.account=n.account
    JOIN accounts a ON a.id=n.account JOIN tenants t ON t.id=a.tenant
    LEFT JOIN workspace_links l ON l.account=a.id LEFT JOIN accounts root ON root.id=l.identity
    LEFT JOIN notification_delivery d ON d.account=n.account AND d.event_key=n.event_key
    WHERE s.email=1 AND a.active=1 AND t.demo=0 AND n.read=0 AND n.created>=s.since
      AND n.created>=? AND (l.account IS NULL OR l.accepted=1)
      AND (s.quiet_start=s.quiet_end OR
        (s.quiet_start<s.quiet_end AND (?<s.quiet_start OR ?>=s.quiet_end)) OR
        (s.quiet_start>s.quiet_end AND ?<s.quiet_start AND ?>=s.quiet_end))
      AND (d.account IS NULL OR (d.sent=0 AND d.attempts<4 AND d.next_attempt<=?))
    ORDER BY n.created LIMIT 8
  `).all(new Date(now - 2 * 86_400_000).toISOString(), hour, hour, hour, hour, now) as { account: string; event_key: string; email: string }[]
  for (const item of pending) {
    const claim = transaction(() => db.prepare(`
      INSERT INTO notification_delivery
      SELECT ?,?,1,?,0 WHERE EXISTS (
        SELECT 1 FROM notification_settings s JOIN accounts a ON s.account=a.id JOIN notifications n ON n.account=a.id
        WHERE s.account=? AND n.event_key=? AND s.email=1 AND a.active=1 AND n.read=0 AND n.created>=s.since
      )
      ON CONFLICT(account,event_key) DO UPDATE SET attempts=notification_delivery.attempts+1,next_attempt=excluded.next_attempt
      WHERE notification_delivery.sent=0 AND notification_delivery.attempts<4 AND notification_delivery.next_attempt<=?
      RETURNING attempts
    `).get(item.account, item.event_key, Date.now() + 300_000, item.account, item.event_key, Date.now()))
    if (!claim) continue
    try {
      const message = createHash('sha256').update(item.account + ':' + item.event_key).digest('hex')
      await sendSiteOpsMail(config, {
        to: item.email,
        messageId: '<' + message + '@' + config.publicUrl.hostname + '>',
        subject: 'New SiteOps notification',
        text: 'You have a new SiteOps notification. Sign in to view it, or update email preferences in your account.\n\n' + config.publicUrl.href,
      })
      db.prepare('UPDATE notification_delivery SET sent=1 WHERE account=? AND event_key=?').run(item.account, item.event_key)
    } catch {
      console.error('SiteOps notification email delivery will be retried if attempts remain.')
    }
  }
}
