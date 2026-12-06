import { randomUUID } from 'node:crypto'
import type { Actor } from './auth'
import { audit, db, transaction } from './db'
import { checkoutEnabled } from './checkout'
import { notify } from './notifications'
import { requireThat } from './operations'

type StripeObject = Record<string, unknown>
type PaymentAttempt = { invoice: string; id: string; customer: string; method: string; started: string; status: string; amount_minor: number; tenant: string }
type Setup = { setup: string; customer: string | null; method: string | null; enabled_at: string | null }

async function stripe(path: string, data?: Record<string, string>, idempotency?: string) {
  const response = await fetch('https://api.stripe.com/v1/' + path, {
    method: data ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + process.env.STRIPE_SECRET_KEY,
      ...(data ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      ...(idempotency ? { 'Idempotency-Key': idempotency } : {}),
    },
    body: data ? new URLSearchParams(data) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(7000),
  })
  return { ok: response.ok, body: await response.json() as StripeObject }
}

export function automaticPaymentSetting(tenant: string) {
  return db.prepare('SELECT * FROM automatic_payment_settings WHERE tenant=?').get(tenant) as Setup | undefined
}

export async function startAutomaticPaymentSetup(user: Actor) {
  requireThat(user.role === 'owner' && !user.demo, 'Only workspace owners can set up automatic payments.', 403)
  requireThat(checkoutEnabled(), 'Online checkout is unavailable.', 503)
  const setup = randomUUID()
  let customer = transaction(() => {
    const previous = automaticPaymentSetting(user.tenant)
    db.prepare('INSERT INTO automatic_payment_settings (tenant,setup) VALUES(?,?) ON CONFLICT(tenant) DO UPDATE SET setup=excluded.setup')
      .run(user.tenant, setup)
    return previous?.customer
  })
  if (!customer) {
    const created = await stripe('customers', { email: user.email, 'metadata[siteops_workspace]': user.tenant }, 'siteops-customer-' + user.tenant)
    requireThat(created.ok && typeof created.body.id === 'string' && /^cus_[A-Za-z0-9]+$/.test(created.body.id), 'Stripe could not create the billing customer.', 502)
    customer = created.body.id
  }
  const updated = db.prepare('UPDATE automatic_payment_settings SET customer=? WHERE tenant=? AND setup=?').run(customer, user.tenant, setup).changes
  requireThat(updated, 'This setup was replaced. Open billing settings and try again.', 409)
  const origin = new URL('/', process.env.SITEOPS_PUBLIC_URL)
  const checkout = await stripe('checkout/sessions', {
    mode: 'setup', currency: 'qar', customer,
    'payment_method_types[0]': 'card',
    'metadata[siteops_workspace]': user.tenant, 'metadata[siteops_autopay_setup]': setup,
    success_url: new URL('/?billing=setup-submitted', origin).href,
    cancel_url: new URL('/?billing=cancelled', origin).href,
  }, 'siteops-autopay-setup-' + setup)
  requireThat(checkout.ok && typeof checkout.body.url === 'string' && new URL(checkout.body.url).origin === 'https://checkout.stripe.com',
    'Stripe could not open automatic payment setup.', 502)
  return checkout.body.url
}

export function disableAutomaticPayment(user: Actor) {
  requireThat(user.role === 'owner' && !user.demo, 'Only workspace owners can disable automatic payments.', 403)
  db.prepare("UPDATE automatic_payment_settings SET setup='',method=NULL,enabled_at=NULL WHERE tenant=?").run(user.tenant)
  audit(user.tenant, user.id, 'invoice:autopay-disabled', user.tenant)
}

export async function reconcileAutomaticPayment(event: { type: string; data?: { object?: StripeObject } }) {
  const object = event.data?.object
  if (!object) return
  const meta = object.metadata as Record<string, string> | undefined
  if (event.type === 'checkout.session.completed' && object.mode === 'setup' && meta?.siteops_workspace && meta.siteops_autopay_setup) {
    const tenant = meta.siteops_workspace
    const setup = meta.siteops_autopay_setup
    const current = automaticPaymentSetting(tenant)
    if (current?.setup !== setup || current.customer !== object.customer || typeof object.setup_intent !== 'string' ||
        !/^seti_[A-Za-z0-9]+$/.test(object.setup_intent)) return
    const intent = await stripe('setup_intents/' + object.setup_intent)
    if (!intent.ok) throw new Error('Stripe setup confirmation is temporarily unavailable.')
    const method = intent.body.payment_method
    if (intent.body.status !== 'succeeded' || intent.body.customer !== current.customer || typeof method !== 'string' ||
        !/^pm_[A-Za-z0-9]+$/.test(method)) return
    transaction(() => {
      const changed = db.prepare("UPDATE automatic_payment_settings SET method=?,enabled_at=?,setup='' WHERE tenant=? AND setup=? AND customer=?")
        .run(method, new Date().toISOString(), tenant, setup, current.customer).changes
      if (changed) audit(tenant, 'stripe', 'invoice:autopay-enabled', tenant)
    })
    return
  }
  if (['payment_intent.succeeded', 'payment_intent.payment_failed', 'payment_intent.canceled'].includes(event.type)) reconcileIntent(object)
}

function reconcileIntent(intent: StripeObject) {
  const meta = intent.metadata as Record<string, string> | undefined
  if (!meta?.siteops_auto_attempt || !meta.siteops_invoice || typeof intent.id !== 'string' || !/^pi_[A-Za-z0-9]+$/.test(intent.id)) return
  const id = intent.id
  return transaction(() => {
    const attempt = db.prepare('SELECT a.*,i.tenant,i.amount_minor FROM automatic_payment_attempts a JOIN invoices i ON i.id=a.invoice WHERE a.invoice=? AND a.id=?')
      .get(meta.siteops_invoice, meta.siteops_auto_attempt) as (PaymentAttempt & { provider: string | null }) | undefined
    if (!attempt || (attempt.provider && attempt.provider !== id) || attempt.customer !== intent.customer ||
        intent.amount !== attempt.amount_minor || intent.currency !== 'qar') return
    db.prepare('UPDATE automatic_payment_attempts SET provider=? WHERE id=? AND provider IS NULL').run(id, attempt.id)
    if (intent.status === 'succeeded' && intent.amount_received === attempt.amount_minor) {
      db.prepare("UPDATE automatic_payment_attempts SET status='paid',provider=? WHERE id=?").run(id, attempt.id)
      if (db.prepare('UPDATE invoices SET paid=?,reference=? WHERE id=? AND paid IS NULL').run(new Date().toISOString(), id, attempt.invoice).changes) {
        audit(attempt.tenant, 'stripe', 'invoice:autopay-collected', attempt.invoice)
      }
    } else if (['requires_payment_method', 'canceled'].includes(String(intent.status)) && intent.amount_received === 0) {
      if (db.prepare("UPDATE automatic_payment_attempts SET status='failed',provider=? WHERE id=? AND status='pending'").run(id, attempt.id).changes) {
        notify(attempt.tenant, { role: 'ownership' }, 'autopay-failed:' + attempt.invoice, 'Automatic payment failed. Open billing to pay the invoice.')
      }
    }
    return true
  })
}

export async function runAutomaticPayments() {
  if (!checkoutEnabled()) return
  const eligible = db.prepare(`
    SELECT i.id FROM invoices i JOIN automatic_payment_settings s ON s.tenant=i.tenant
    LEFT JOIN automatic_payment_attempts a ON a.invoice=i.id
    WHERE i.paid IS NULL AND s.method IS NOT NULL AND i.issued>=s.enabled_at
      AND (a.id IS NULL OR (a.status='pending' AND (a.started>? OR a.provider IS NOT NULL) AND a.method=s.method))
      AND NOT EXISTS (SELECT 1 FROM checkout_attempts c WHERE c.invoice=i.id AND c.closed=0)
    ORDER BY i.issued LIMIT 3
  `).all(new Date(Date.now() - 23 * 3600_000).toISOString())
  for (const { id } of eligible as { id: string }[]) {
    try {
      const attempt = transaction(() => {
        const source = db.prepare(`
          SELECT i.id,i.amount_minor,i.tenant,s.customer,s.method FROM invoices i JOIN automatic_payment_settings s ON s.tenant=i.tenant
          WHERE i.id=? AND i.paid IS NULL AND s.method IS NOT NULL AND i.issued>=s.enabled_at
            AND NOT EXISTS (SELECT 1 FROM checkout_attempts c WHERE c.invoice=i.id AND c.closed=0)
        `).get(id) as { id: string; amount_minor: number; tenant: string; customer: string; method: string } | undefined
        if (!source) return
        const existing = db.prepare('SELECT * FROM automatic_payment_attempts WHERE invoice=?').get(id) as { id: string; status: string; method: string; started: string; provider: string | null } | undefined
        if (existing && (existing.status !== 'pending' || existing.method !== source.method ||
            (!existing.provider && Date.now() - Date.parse(existing.started) >= 23 * 3600_000))) return
        const attemptId = existing?.id ?? randomUUID()
        if (!existing) db.prepare("INSERT INTO automatic_payment_attempts VALUES(?,?,?,?,?,NULL,'pending')")
          .run(id, attemptId, source.customer, source.method, new Date().toISOString())
        return { ...source, id: attemptId, invoice: id, provider: existing?.provider }
      })
      if (!attempt) continue
      const response = attempt.provider ? await stripe('payment_intents/' + attempt.provider) : await stripe('payment_intents', {
        amount: String(attempt.amount_minor), currency: 'qar', customer: String(attempt.customer),
        payment_method: String(attempt.method), off_session: 'true', confirm: 'true',
        'metadata[siteops_invoice]': attempt.invoice, 'metadata[siteops_auto_attempt]': attempt.id,
      }, 'siteops-autopay-' + attempt.id)
      const error = response.body.error as { payment_intent?: StripeObject } | undefined
      const intent = response.ok ? response.body : error?.payment_intent
      if (intent) {
        const matched = reconcileIntent(intent)
        if (matched && intent.status === 'requires_action' && typeof intent.id === 'string' && /^pi_[A-Za-z0-9]+$/.test(intent.id)) {
          const cancelled = await stripe('payment_intents/' + intent.id + '/cancel', {}, 'siteops-autopay-cancel-' + attempt.id)
          if (cancelled.ok) reconcileIntent(cancelled.body)
        }
      }
    } catch {
      console.error('Stripe automatic collection could not be confirmed.')
    }
  }
}
