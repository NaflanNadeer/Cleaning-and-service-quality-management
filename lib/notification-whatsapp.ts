import { createHash, randomBytes } from 'node:crypto'
import { db, transaction } from './db'
import { requireThat } from './operations'

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const phonePattern = /^[1-9]\d{7,14}$/

function configuration() {
  const {
    SITEOPS_WHATSAPP_NUMBER: number, SITEOPS_WHATSAPP_PHONE_ID: phoneId,
    SITEOPS_WHATSAPP_TOKEN: token, SITEOPS_WHATSAPP_APP_SECRET: secret,
    SITEOPS_WHATSAPP_VERIFY_TOKEN: verifyToken, SITEOPS_WHATSAPP_TEMPLATE: template,
    SITEOPS_WHATSAPP_TEMPLATE_LANGUAGE: language = 'en', SITEOPS_WHATSAPP_GRAPH_VERSION: version,
  } = process.env
  if (!number || !phonePattern.test(number) || !phoneId || !/^\d+$/.test(phoneId) || !token || !secret || !verifyToken ||
    !template || !/^[a-z0-9_]+$/.test(template) || !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language) || !version || !/^v\d{1,2}\.0$/.test(version)) return
  return { number, phoneId, token, secret, verifyToken, template, language, version }
}

export const whatsappWebhookConfiguration = configuration

export function whatsappSetting(account: string) {
  if (!configuration()) return
  return { connected: !!db.prepare('SELECT 1 FROM whatsapp_recipients WHERE account=?').get(account) }
}

export function beginWhatsAppLink(account: string) {
  const config = configuration()
  requireThat(config, 'WhatsApp notifications are unavailable.', 503)
  const code = randomBytes(16).toString('hex')
  db.prepare('DELETE FROM whatsapp_links WHERE account=? OR expires<?').run(account, Date.now())
  db.prepare('INSERT INTO whatsapp_links(token,account,expires) VALUES(?,?,?)')
    .run(hash(code), account, Date.now() + 600_000)
  return 'https://wa.me/' + config.number + '?text=' + encodeURIComponent('SITEOPS ' + code)
}

export function disconnectWhatsApp(account: string) {
  db.prepare('DELETE FROM whatsapp_links WHERE account=?').run(account)
  db.prepare('DELETE FROM whatsapp_recipients WHERE account=?').run(account)
}

export function confirmWhatsAppLink(body: unknown, phoneId: string) {
  if (!body || typeof body !== 'object' || !('entry' in body) || !Array.isArray(body.entry)) return
  for (const entry of body.entry) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      const value = change?.value
      if (value?.metadata?.phone_number_id !== phoneId || !Array.isArray(value.messages)) continue
      for (const message of value.messages) {
        const phone = message?.from
        const text = message?.text?.body
        if (typeof phone !== 'string' || !phonePattern.test(phone) || typeof text !== 'string') continue
        const token = /^SITEOPS ([a-f0-9]{32})$/.exec(text.trim())?.[1]
        if (!token) continue
        transaction(() => {
          const link = db.prepare('DELETE FROM whatsapp_links WHERE token=? AND expires>=? RETURNING account').get(hash(token), Date.now())
          if (!link || !db.prepare('SELECT 1 FROM accounts WHERE id=? AND active=1').get(String(link.account))) return
          db.prepare(`INSERT INTO whatsapp_recipients(account,phone,since) VALUES(?,?,?)
            ON CONFLICT(account) DO UPDATE SET phone=excluded.phone,since=excluded.since`)
            .run(String(link.account), phone, new Date().toISOString())
        })
      }
    }
  }
}

export async function deliverWhatsAppNotifications() {
  const config = configuration()
  if (!config) return
  const now = Date.now()
  db.prepare('DELETE FROM whatsapp_delivery WHERE next_attempt<?').run(now - 3 * 86_400_000)
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Qatar', hour: '2-digit', hourCycle: 'h23' }).format(now))
  const pending = db.prepare(`
    SELECT s.account,s.phone,n.event_key
    FROM whatsapp_recipients s JOIN accounts a ON a.id=s.account JOIN tenants t ON t.id=a.tenant
    JOIN notifications n ON n.account=a.id LEFT JOIN workspace_links l ON l.account=a.id
    LEFT JOIN notification_settings p ON p.account=a.id
    LEFT JOIN whatsapp_delivery d ON d.account=s.account AND d.event_key=n.event_key
    WHERE a.active=1 AND t.demo=0 AND n.read=0 AND n.created>=s.since AND n.created>=?
      AND (l.account IS NULL OR l.accepted=1)
      AND (COALESCE(p.quiet_start,22)=COALESCE(p.quiet_end,7) OR
        (p.quiet_start<p.quiet_end AND (?<p.quiet_start OR ?>=p.quiet_end)) OR
        (COALESCE(p.quiet_start,22)>COALESCE(p.quiet_end,7) AND ?<COALESCE(p.quiet_start,22) AND ?>=COALESCE(p.quiet_end,7)))
      AND (d.account IS NULL OR (d.sent=0 AND d.attempts<4 AND d.next_attempt<=?))
    ORDER BY n.created LIMIT 4
  `).all(new Date(now - 2 * 86_400_000).toISOString(), hour, hour, hour, hour, now) as { account: string; phone: string; event_key: string }[]
  for (const item of pending) {
    const claim = transaction(() => db.prepare(`
      INSERT INTO whatsapp_delivery(account,event_key,attempts,next_attempt,sent)
      SELECT ?,?,1,?,0 WHERE EXISTS (
        SELECT 1 FROM whatsapp_recipients s JOIN accounts a ON a.id=s.account
        JOIN notifications n ON n.account=a.id
        WHERE s.account=? AND s.phone=? AND n.event_key=? AND a.active=1 AND n.read=0 AND n.created>=s.since
      )
      ON CONFLICT(account,event_key) DO UPDATE SET attempts=whatsapp_delivery.attempts+1,next_attempt=excluded.next_attempt
      WHERE whatsapp_delivery.sent=0 AND whatsapp_delivery.attempts<4 AND whatsapp_delivery.next_attempt<=?
      RETURNING attempts
    `).get(item.account, item.event_key, Date.now() + 300_000, item.account, item.phone, item.event_key, Date.now()))
    if (!claim) continue
    try {
      const response = await fetch('https://graph.facebook.com/' + config.version + '/' + config.phoneId + '/messages', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3000),
        headers: { Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: item.phone, type: 'template',
          template: { name: config.template, language: { code: config.language } } }),
      })
      if (!response.ok) throw new Error('Template delivery failed.')
      db.prepare('UPDATE whatsapp_delivery SET sent=1 WHERE account=? AND event_key=?').run(item.account, item.event_key)
    } catch {
      console.error('SiteOps WhatsApp delivery will be retried if attempts remain.')
    }
  }
}
