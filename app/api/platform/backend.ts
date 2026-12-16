import { neonRecoveryAvailable, readNeonRecovery } from '../../../lib/neon-recovery'
import { NextRequest, NextResponse } from 'next/server'
import { minorUnits } from '../../../lib/contract-metrics'
import { qatarDate } from '../../../lib/catalog'
import { PostgresDatabase } from '../../../lib/postgres'
import { actor } from '../../../lib/auth'
import { audit, db, transaction } from '../../../lib/db'
import { BillingTaxRateMissing, issueMonthlyInvoice, plans, type Plan } from '../../../lib/subscriptions'
import { Rejected, requireThat } from '../../../lib/operations'
import { useSecondFactor } from '../../../lib/totp'

const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })
function operator(request: NextRequest) {
  const user = actor(request.cookies.get('siteops_session')?.value)
  requireThat(user && !user.demo && db.prepare(`
    SELECT 1 FROM platform_operators p JOIN second_factors m ON m.account=p.account
    WHERE p.account=? AND m.enabled=1
  `).get(user.id), 'Platform access unavailable.', 403)
  return user
}
function failed(error: unknown) {
  if (error instanceof Rejected) return json({ error: error.message }, error.status)
  console.error('Platform operation failed.', error)
  return json({ error: 'Platform operation failed.' }, 500)
}

export async function GET(request: NextRequest) {
  try {
    operator(request)
    if (request.nextUrl.searchParams.has('neon-recovery')) {
      const recovery = await readNeonRecovery().catch(() => undefined)
      return recovery ? json({ recovery }) : json({ error: 'Neon recovery settings could not be verified.' }, 503)
    }
    const locationKind = db instanceof PostgresDatabase ? "(e.data::jsonb ->> 'kind')" : "json_extract(e.data, '$.kind')"
    const today = qatarDate()
    return json({
      asOf: today,
      neonRecoveryAvailable: neonRecoveryAvailable(),
      announcement: db.prepare('SELECT message,published FROM platform_announcement WHERE id=1').get() ?? null,
      scheduledJobs: db.prepare(`SELECT source,started,finished,result,last_success AS "lastSuccess"
        FROM scheduled_job_status ORDER BY source`).all(),
      supportTickets: db.prepare(`SELECT s.id,t.name AS workspace,s.subject,s.message,s.created,s.reply,s.resolved
        FROM support_tickets s JOIN tenants t ON t.id=s.tenant
        ORDER BY CASE WHEN s.resolved IS NULL THEN 0 ELSE 1 END,s.created DESC,s.id LIMIT 100`).all(),
      subscriptions: db.prepare(`SELECT COALESCE(s.plan,'Starter') AS plan, COUNT(*) AS workspaces,
        SUM(CASE WHEN s.trial_end > ? THEN 1 ELSE 0 END) AS trials
        FROM tenants t LEFT JOIN subscriptions s ON s.tenant=t.id WHERE t.demo=0
        GROUP BY COALESCE(s.plan,'Starter') ORDER BY plan`).all(Date.now()),
      tenants: db.prepare(`
        WITH selected AS (SELECT id, name FROM tenants WHERE demo=0 ORDER BY name,id LIMIT 500),
        operational_usage AS (
          SELECT e.tenant,
            SUM(CASE WHEN e.kind='sites' AND ${locationKind}='Site' THEN 1 ELSE 0 END) AS sites,
            SUM(CASE WHEN e.kind='workforce' THEN 1 ELSE 0 END) AS employees
          FROM entries e JOIN selected t ON t.id=e.tenant
          WHERE e.status='Active' AND e.kind IN ('sites','workforce') GROUP BY e.tenant
        ),
        storage AS (
          SELECT f.tenant, SUM(LENGTH(f.content)) AS bytes FROM files f JOIN selected t ON t.id=f.tenant GROUP BY f.tenant
        )
        SELECT t.id,t.name,COALESCE(s.plan,'Starter') AS plan,s.trial_end AS "trialEnd",
          COALESCE(b.enabled,0) AS "recurringBilling", COALESCE(r.rate_basis_points,0) AS "taxRate",
          e.site_limit AS "siteLimit", e.employee_limit AS "employeeLimit", e.customer_reports AS "customerReports", e.intelligence,
          COALESCE(u.sites,0) AS "activeSites", COALESCE(u.employees,0) AS "activeEmployees",
          COALESCE(f.bytes,0) AS "fileBytes", COALESCE(a.requests,0) AS "aiToday"
        FROM selected t LEFT JOIN subscriptions s ON s.tenant=t.id
          LEFT JOIN recurring_billing b ON b.tenant=t.id LEFT JOIN billing_tax_rules r ON r.tenant=t.id
          LEFT JOIN subscription_entitlements e ON e.tenant=t.id LEFT JOIN operational_usage u ON u.tenant=t.id
          LEFT JOIN storage f ON f.tenant=t.id LEFT JOIN ai_usage a ON a.tenant=t.id AND a.day=?
        ORDER BY t.name,t.id`).all(today),
      jurisdictionRates: db.prepare(`SELECT jurisdiction,effective_period AS period,rate_basis_points AS rate
        FROM billing_jurisdiction_rates ORDER BY effective_period DESC,jurisdiction LIMIT 500`).all(),
      jurisdictionAssignments: db.prepare(`SELECT a.tenant,t.name,a.jurisdiction,a.effective_period AS period
        FROM billing_jurisdiction_assignments a JOIN tenants t ON t.id=a.tenant ORDER BY a.effective_period DESC,t.name LIMIT 500`).all(),
      taxSchedule: db.prepare(`SELECT s.tenant,t.name,s.effective_period AS period,s.rate_basis_points AS rate
        FROM billing_tax_schedule s JOIN tenants t ON t.id=s.tenant ORDER BY period DESC,t.name LIMIT 500`).all(),
      invoices: db.prepare(`SELECT i.id,t.name,i.plan,i.amount_minor AS amount,i.period,i.paid,i.reference,COALESCE(x.tax_minor,0) AS tax,j.jurisdiction
        FROM invoices i JOIN tenants t ON t.id=i.tenant LEFT JOIN invoice_tax x ON x.invoice=i.id
        LEFT JOIN invoice_tax_jurisdiction j ON j.invoice=i.id ORDER BY i.issued DESC LIMIT 500`).all(),
    })
  } catch (error) { return failed(error) }
}
function taxJurisdiction(body: Record<string, unknown>) {
  const jurisdiction = typeof body.jurisdiction === 'string' ? body.jurisdiction.trim().toUpperCase() : undefined
  requireThat(jurisdiction !== undefined && (jurisdiction === '' || /^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(jurisdiction)), 'Enter a valid billing jurisdiction code.')
  const period = body.effectivePeriod
  requireThat(typeof period === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(period), 'Choose a valid tax effective month.')
  return { jurisdiction, period }
}

export async function POST(request: NextRequest) {
  try {
    const origin = request.headers.get('origin')
    requireThat(origin === (process.env.SITEOPS_PUBLIC_URL || request.nextUrl.origin).replace(/\/$/, ''), 'Invalid origin.', 403)
    requireThat(request.headers.get('content-type')?.startsWith('application/json'), 'Expected JSON.')
    const stream = request.body?.getReader()
    requireThat(stream, 'Missing request.')
    let bytes = 0
    const decoder = new TextDecoder()
    let raw = ''
    for (;;) {
      const part = await stream.read()
      if (part.done) break
      bytes += part.value.length
      if (bytes > 4096) {
        await stream.cancel()
        throw new Rejected('Request is too large.', 413)
      }
      raw += decoder.decode(part.value, { stream: true })
    }
    let body: Record<string, unknown>
    try { body = JSON.parse(raw + decoder.decode()) } catch { throw new Rejected('Invalid JSON.') }
    requireThat(body && typeof body === 'object' && !Array.isArray(body), 'Invalid request.')
    const user = operator(request)
    transaction(() => {
      requireThat(useSecondFactor(user.id, body.code), 'Enter a valid, unused authenticator code.', 401)
      if (body.action === 'mark-paid') {
        requireThat(typeof body.id === 'string' && typeof body.reference === 'string' && body.reference.trim() && body.reference.length <= 120, 'Enter the payment reference.')
        const invoice = db.prepare('SELECT tenant FROM invoices WHERE id=? AND paid IS NULL').get(body.id) as { tenant: string } | undefined
        requireThat(invoice, 'Unpaid invoice unavailable.', 404)
        requireThat(!db.prepare("SELECT 1 FROM automatic_payment_attempts WHERE invoice=? AND status='pending'").get(body.id), 'Automatic payment is awaiting provider confirmation.', 409)
        requireThat(!db.prepare('SELECT 1 FROM checkout_attempts WHERE invoice=? AND closed=0').get(body.id), 'A provider checkout is active for this invoice.', 409)
        db.prepare('UPDATE invoices SET paid=?,reference=? WHERE id=?').run(new Date().toISOString(), body.reference.trim(), body.id)
        audit(invoice.tenant, user.id, 'invoice:payment-recorded', body.id)
        return
      }
      if (body.action === 'publish-announcement') {
        requireThat(typeof body.message === 'string' && body.message.trim() && body.message.trim().length <= 500,
          'Enter an announcement of up to 500 characters.')
        db.prepare(`INSERT INTO platform_announcement(id,message,published) VALUES(1,?,?)
          ON CONFLICT(id) DO UPDATE SET message=excluded.message,published=excluded.published`)
          .run(body.message.trim(), new Date().toISOString())
        audit(user.tenant, user.id, 'platform:announcement-published', 'platform-announcement')
        return
      }
      if (body.action === 'clear-announcement') {
        if (db.prepare('DELETE FROM platform_announcement WHERE id=1').run().changes) {
          audit(user.tenant, user.id, 'platform:announcement-cleared', 'platform-announcement')
        }
        return
      }
      if (body.action === 'resolve-support-ticket') {
        const reply = typeof body.reply === 'string' ? body.reply.trim() : ''
        requireThat(typeof body.id === 'string' && reply && reply.length <= 750, 'Enter a support reply of up to 750 characters.')
        const ticket = db.prepare('SELECT tenant,resolved FROM support_tickets WHERE id=?').get(body.id)
        requireThat(ticket, 'Support ticket unavailable.', 404)
        requireThat(!ticket.resolved, 'This support ticket is already resolved.', 409)
        db.prepare('UPDATE support_tickets SET reply=?,resolved=? WHERE id=?').run(reply, new Date().toISOString(), body.id)
        audit(String(ticket.tenant), user.id, 'support:resolved', body.id)
        return
      }
      if (body.action === 'billing-jurisdiction-rate') {
        const { jurisdiction, period } = taxJurisdiction(body)
        requireThat(jurisdiction && typeof body.rate === 'string' && /^\d{1,3}(\.\d{1,2})?$/.test(body.rate), 'Enter a tax rate with up to two decimal places.')
        db.prepare(`INSERT INTO billing_jurisdiction_rates VALUES(?,?,?) ON CONFLICT(jurisdiction,effective_period)
          DO UPDATE SET rate_basis_points=excluded.rate_basis_points`).run(jurisdiction, period, minorUnits(body.rate))
        audit(user.tenant, user.id, 'invoice:jurisdiction-rate-saved', jurisdiction + ':' + period)
        return
      }
      requireThat(typeof body.tenant === 'string' && db.prepare('SELECT 1 FROM tenants WHERE id=? AND demo=0').get(body.tenant), 'Workspace unavailable.', 404)
      if (body.action === 'billing-jurisdiction-assignment') {
        const { jurisdiction, period } = taxJurisdiction(body)
        db.prepare(`INSERT INTO billing_jurisdiction_assignments VALUES(?,?,?) ON CONFLICT(tenant,effective_period)
          DO UPDATE SET jurisdiction=excluded.jurisdiction`).run(body.tenant, period, jurisdiction)
        audit(body.tenant, user.id, 'invoice:jurisdiction-assigned', (jurisdiction || 'none') + ':' + period)
        return
      }
      if (body.action === 'set-entitlements') {
        const limit = (value: unknown) => {
          if (value === '') return null
          requireThat(typeof value === 'string' && /^\d{1,8}$/.test(value), 'Enter a non-negative whole number or leave the limit blank.')
          return Number(value)
        }
        const flag = (value: unknown) => {
          requireThat(value === '' || value === 'yes' || value === 'no', 'Choose a feature setting.')
          return value === '' ? null : Number(value === 'yes')
        }
        db.prepare(`INSERT INTO subscription_entitlements VALUES(?,?,?,?,?)
          ON CONFLICT(tenant) DO UPDATE SET site_limit=excluded.site_limit,employee_limit=excluded.employee_limit,
          customer_reports=excluded.customer_reports,intelligence=excluded.intelligence`)
          .run(body.tenant, limit(body.siteLimit), limit(body.employeeLimit), flag(body.customerReports), flag(body.intelligence))
        audit(body.tenant, user.id, 'plan:entitlements-updated', body.tenant)
        return
      }
      if (body.action === 'billing-tax' || body.action === 'clear-billing-tax') {
        const period = body.effectivePeriod
        const scheduled = period !== undefined && period !== ''
        if (scheduled) requireThat(typeof period === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(period), 'Choose a valid tax effective month.')
        if (body.action === 'clear-billing-tax') {
          if (typeof period === 'string' && scheduled) {
            db.prepare('DELETE FROM billing_tax_schedule WHERE tenant=? AND effective_period=?').run(body.tenant, period)
          } else {
            db.prepare('DELETE FROM billing_tax_rules WHERE tenant=?').run(body.tenant)
          }
          audit(body.tenant, user.id, 'invoice:tax-rate-cleared', body.tenant + (scheduled ? ':' + period : ''))
          return
        }
        requireThat(typeof body.rate === 'string' && /^\d{1,3}(\.\d{1,2})?$/.test(body.rate), 'Enter a tax rate with up to two decimal places.')
        const rate = minorUnits(body.rate)
        if (typeof period === 'string' && scheduled) {
          db.prepare(`INSERT INTO billing_tax_schedule VALUES(?,?,?) ON CONFLICT(tenant,effective_period)
            DO UPDATE SET rate_basis_points=excluded.rate_basis_points`).run(body.tenant, period, rate)
          audit(body.tenant, user.id, 'invoice:tax-rate-scheduled', body.tenant + ':' + period)
          return
        }
        db.prepare('INSERT INTO billing_tax_rules VALUES(?,?) ON CONFLICT(tenant) DO UPDATE SET rate_basis_points=excluded.rate_basis_points')
          .run(body.tenant, rate)
        audit(body.tenant, user.id, 'invoice:tax-rate-updated', body.tenant)
        return
      }
      if (body.action === 'recurring-billing') {
        requireThat(body.enabled === 'yes' || body.enabled === 'no', 'Choose a billing setting.')
        db.prepare('INSERT INTO recurring_billing VALUES(?,?) ON CONFLICT(tenant) DO UPDATE SET enabled=excluded.enabled')
          .run(body.tenant, Number(body.enabled === 'yes'))
        audit(body.tenant, user.id, 'invoice:recurring-billing-updated', body.tenant)
        return
      }
      if (body.action === 'set-plan') {
        requireThat(typeof body.plan === 'string' && Object.hasOwn(plans, body.plan), 'Invalid plan.')
        db.prepare('INSERT INTO subscriptions VALUES(?,?,NULL) ON CONFLICT(tenant) DO UPDATE SET plan=excluded.plan,trial_end=NULL').run(body.tenant, body.plan)
        audit(body.tenant, user.id, 'plan:set:' + body.plan, body.tenant)
        return
      }
      requireThat(body.action === 'invoice' && typeof body.period === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(body.period), 'Choose a valid billing month.')
      const subscription = db.prepare('SELECT plan,trial_end FROM subscriptions WHERE tenant=?').get(body.tenant) as { plan: Plan; trial_end: number | null } | undefined
      requireThat(!subscription?.trial_end || subscription.trial_end <= Date.now(), 'This workspace is currently on a trial.')
      try {
        requireThat(issueMonthlyInvoice(body.tenant, body.period, subscription?.plan ?? 'Starter', user.id), 'An invoice already exists for this period.', 409)
      } catch (error) {
        if (error instanceof BillingTaxRateMissing) throw new Rejected(error.message, 409)
        throw error
      }
    })
    return json({ ok: true })
  } catch (error) { return failed(error) }
}
