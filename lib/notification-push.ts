import { ECDH } from 'node:crypto'
import { sendNotification, setVapidDetails } from 'web-push'
import { db, transaction } from './db'
import { requireThat } from './operations'

function pushConfiguration() {
  const { SITEOPS_VAPID_PUBLIC_KEY: publicKey, SITEOPS_VAPID_PRIVATE_KEY: privateKey, SITEOPS_VAPID_SUBJECT: subject } = process.env
  if (!publicKey || !privateKey || !subject) return
  try { setVapidDetails(subject, publicKey, privateKey) } catch { return }
  return { publicKey, privateKey, subject }
}

export const pushPublicKey = () => pushConfiguration()?.publicKey

function allowedEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || endpoint.length > 2048) return false
  try {
    const url = new URL(endpoint)
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash) return false
    return (url.hostname === 'fcm.googleapis.com' && url.pathname.startsWith('/fcm/send/')) ||
      (url.hostname === 'updates.push.services.mozilla.com' && url.pathname.startsWith('/wpush/v2/')) ||
      (url.hostname === 'web.push.apple.com' && url.pathname.length > 1)
  } catch { return false }
}

export function subscribePush(account: string, input: Record<string, unknown>) {
  requireThat(pushConfiguration(), 'Browser push is unavailable.', 503)
  const { endpoint, p256dh, auth } = input
  requireThat(allowedEndpoint(endpoint) && typeof p256dh === 'string' && /^[\w-]{87}$/.test(p256dh) &&
    typeof auth === 'string' && /^[\w-]{22}$/.test(auth), 'Choose a valid browser push subscription.')
  try {
    ECDH.convertKey(Buffer.from(p256dh, 'base64url'), 'prime256v1')
  } catch { requireThat(false, 'Choose a valid browser push subscription.') }
  const owner = db.prepare('SELECT account FROM push_subscriptions WHERE endpoint=?').get(endpoint)
  if (owner?.account !== account) {
    const count = db.prepare('SELECT COUNT(*) AS devices FROM push_subscriptions WHERE account=?').get(account)
    requireThat(Number(count?.devices) < 8, 'Remove a browser before adding another push subscription.', 409)
  }
  if (owner && owner.account !== account) db.prepare('DELETE FROM push_subscriptions WHERE endpoint=?').run(endpoint)
  db.prepare(`INSERT INTO push_subscriptions(endpoint,account,p256dh,auth,since) VALUES(?,?,?,?,?)
    ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh,auth=excluded.auth`)
    .run(endpoint, account, p256dh, auth, new Date().toISOString())
}

export function unsubscribePush(account: string, endpoint: unknown) {
  requireThat(allowedEndpoint(endpoint), 'Choose a valid browser push subscription.')
  return !!db.prepare('DELETE FROM push_subscriptions WHERE endpoint=? AND account=?').run(endpoint, account).changes
}

export async function deliverPushNotifications() {
  const vapidDetails = pushConfiguration()
  if (!vapidDetails) return
  const now = Date.now()
  db.prepare('DELETE FROM push_delivery WHERE next_attempt<?').run(now - 3 * 86_400_000)
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Qatar', hour: '2-digit', hourCycle: 'h23' }).format(now))
  const pending = db.prepare(`
    SELECT s.endpoint,s.p256dh,s.auth,s.account,n.event_key
    FROM push_subscriptions s JOIN accounts a ON a.id=s.account JOIN tenants t ON t.id=a.tenant
    JOIN notifications n ON n.account=a.id LEFT JOIN workspace_links l ON l.account=a.id
    LEFT JOIN notification_settings prefs ON prefs.account=a.id
    LEFT JOIN push_delivery d ON d.endpoint=s.endpoint AND d.event_key=n.event_key
    WHERE a.active=1 AND t.demo=0 AND n.read=0 AND n.created>=s.since AND n.created>=?
      AND (l.account IS NULL OR l.accepted=1)
      AND (COALESCE(prefs.quiet_start,22)=COALESCE(prefs.quiet_end,7) OR
        (COALESCE(prefs.quiet_start,22)<COALESCE(prefs.quiet_end,7) AND (?<prefs.quiet_start OR ?>=prefs.quiet_end)) OR
        (COALESCE(prefs.quiet_start,22)>COALESCE(prefs.quiet_end,7) AND ?<COALESCE(prefs.quiet_start,22) AND ?>=COALESCE(prefs.quiet_end,7)))
      AND (d.endpoint IS NULL OR (d.sent=0 AND d.attempts<4 AND d.next_attempt<=?))
    ORDER BY n.created LIMIT 4
  `).all(new Date(now - 2 * 86_400_000).toISOString(), hour, hour, hour, hour, now) as
    { endpoint: string; p256dh: string; auth: string; account: string; event_key: string }[]
  for (const item of pending) {
    if (!allowedEndpoint(item.endpoint)) continue
    const claim = transaction(() => db.prepare(`
      INSERT INTO push_delivery(endpoint,event_key,attempts,next_attempt,sent)
      SELECT ?,?,1,?,0 WHERE EXISTS (
        SELECT 1 FROM push_subscriptions s JOIN accounts a ON a.id=s.account
        JOIN notifications n ON n.account=a.id
        WHERE s.endpoint=? AND s.account=? AND n.event_key=? AND a.active=1 AND n.read=0 AND n.created>=s.since
      )
      ON CONFLICT(endpoint,event_key) DO UPDATE SET attempts=push_delivery.attempts+1,next_attempt=excluded.next_attempt
      WHERE push_delivery.sent=0 AND push_delivery.attempts<4 AND push_delivery.next_attempt<=?
      RETURNING attempts
    `).get(item.endpoint, item.event_key, Date.now() + 300_000, item.endpoint, item.account, item.event_key, Date.now()))
    if (!claim) continue
    try {
      await sendNotification({ endpoint: item.endpoint, keys: { p256dh: item.p256dh, auth: item.auth } }, null,
        { vapidDetails, TTL: 3600, timeout: 3000 })
      db.prepare('UPDATE push_delivery SET sent=1 WHERE endpoint=? AND event_key=?').run(item.endpoint, item.event_key)
    } catch (error) {
      const status = error instanceof Error && 'statusCode' in error ? error.statusCode : undefined
      if (status === 404 || status === 410) unsubscribePush(item.account, item.endpoint)
      else console.error('SiteOps browser push delivery will be retried if attempts remain.')
    }
  }
}
