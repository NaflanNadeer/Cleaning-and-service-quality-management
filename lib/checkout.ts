import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { audit, db, transaction } from './db'
import type { Actor } from './auth'
import { Rejected, requireThat } from './operations'

type Invoice = { id: string; tenant: string; amount_minor: number; paid: string | null; period: string }
type Checkout = { id: string; invoice: string; expires: number; url: string | null }
export const checkoutEnabled = () => !!(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_WEBHOOK_SECRET && process.env.SITEOPS_PUBLIC_URL)

export async function startCheckout(user: Actor, id: string) {
  requireThat(user.role === 'owner' && !user.demo, 'Checkout is limited to workspace owners.', 403)
  requireThat(checkoutEnabled(), 'Online checkout is unavailable.', 503)
  const { invoice, checkout } = transaction(() => {
    const invoice = db.prepare('SELECT * FROM invoices WHERE tenant=? AND id=? AND paid IS NULL').get(user.tenant, id) as Invoice | undefined
    requireThat(invoice, 'Unpaid invoice unavailable.', 404)
    requireThat(!db.prepare("SELECT 1 FROM automatic_payment_attempts WHERE invoice=? AND status='pending'").get(id), 'Automatic payment is awaiting provider confirmation.', 409)
    const now = Math.floor(Date.now() / 1000)
    const existing = db.prepare('SELECT * FROM checkout_attempts WHERE invoice=? AND closed=0').get(id) as Checkout | undefined
    if (existing) {
      requireThat(existing.expires > now, 'The payment session is awaiting provider confirmation. Try again after the session closes.', 409)
      return { invoice, checkout: existing }
    }
    const checkout = { id: randomUUID(), invoice: id, expires: now + 3600, url: null }
    db.prepare('INSERT INTO checkout_attempts(id,invoice,expires) VALUES(?,?,?)').run(checkout.id, id, checkout.expires)
    return { invoice, checkout }
  })
  if (checkout.url) return checkout.url

  const success = new URL('/', process.env.SITEOPS_PUBLIC_URL)
  const cancel = new URL('/', process.env.SITEOPS_PUBLIC_URL)
  success.searchParams.set('billing', 'submitted')
  cancel.searchParams.set('billing', 'cancelled')
  const response = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + process.env.STRIPE_SECRET_KEY,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Idempotency-Key': 'siteops-' + checkout.id,
    },
    body: new URLSearchParams({
      mode: 'payment', 'payment_method_types[0]': 'card',
      success_url: success.href, cancel_url: cancel.href, expires_at: String(checkout.expires),
      'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': 'qar',
      'line_items[0][price_data][unit_amount]': String(invoice.amount_minor),
      'line_items[0][price_data][product_data][name]': 'SiteOps invoice · ' + invoice.period,
      'metadata[siteops_invoice]': id, 'metadata[siteops_attempt]': checkout.id,
    }),
    signal: AbortSignal.timeout(12_000),
  })
  if (!response.ok) {
    if (response.status === 400) db.prepare('UPDATE checkout_attempts SET closed=1 WHERE id=? AND url IS NULL').run(checkout.id)
    throw new Rejected('The payment provider could not open checkout.', 502)
  }
  const result = await response.json() as { id?: string; url?: string }
  requireThat(typeof result.id === 'string' && result.id.startsWith('cs_') && result.url && new URL(result.url).origin === 'https://checkout.stripe.com', 'The provider returned an invalid checkout session.', 502)
  db.prepare('UPDATE checkout_attempts SET provider=?,url=? WHERE id=? AND (provider IS NULL OR provider=?)').run(result.id, result.url, checkout.id, result.id)
  return result.url
}

export function verifyWebhook(raw: string, signature: string) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET
  if (!secret) return false
  const fields = signature.split(',')
  const timestamp = fields.find(field => field.startsWith('t='))?.slice(2)
  if (!timestamp || !/^\d{1,12}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false
  const digest = createHmac('sha256', secret).update(timestamp + '.' + raw).digest()
  return fields.some(field => /^v1=[a-f0-9]{64}$/i.test(field) && timingSafeEqual(digest, Buffer.from(field.slice(3), 'hex')))
}
export function reconcileCheckout(event: { type: string; data?: { object?: Record<string, unknown> } }) {
  if (!['checkout.session.completed', 'checkout.session.expired'].includes(event.type)) return
  const session = event.data?.object
  const metadata = session?.metadata as { siteops_invoice?: string; siteops_attempt?: string } | undefined
  if (!session || !metadata?.siteops_invoice || !metadata.siteops_attempt || typeof session.id !== 'string') return
  const sessionId = session.id
  transaction(() => {
    const attempt = db.prepare('SELECT provider FROM checkout_attempts WHERE id=? AND invoice=?').get(metadata.siteops_attempt!, metadata.siteops_invoice!) as { provider: string | null } | undefined
    if (!attempt || (attempt.provider && attempt.provider !== sessionId)) return
    const invoice = db.prepare('SELECT * FROM invoices WHERE id=?').get(metadata.siteops_invoice!) as Invoice | undefined
    if (!invoice || session.mode !== 'payment' || session.currency !== 'qar' || session.amount_total !== invoice.amount_minor) return
    if (event.type === 'checkout.session.expired') {
      db.prepare('UPDATE checkout_attempts SET closed=1,provider=? WHERE id=?').run(sessionId, metadata.siteops_attempt!)
      return
    }
    if (session.payment_status !== 'paid') return
    db.prepare('UPDATE checkout_attempts SET closed=1,provider=? WHERE id=?').run(sessionId, metadata.siteops_attempt!)
    const changes = db.prepare('UPDATE invoices SET paid=?,reference=? WHERE id=? AND paid IS NULL').run(new Date().toISOString(), sessionId, invoice.id).changes
    if (changes) audit(invoice.tenant, 'stripe', 'invoice:payment-recorded', invoice.id)
  })
}
