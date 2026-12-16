import { randomUUID } from 'node:crypto'
import { qatarDay } from './contract-metrics'
import { audit, db } from './db'
import { notify } from './notifications'

export const plans = {
  Starter: { monthlyQar: 149, sites: 5, employees: 15 },
  Professional: { monthlyQar: 349, sites: 25, employees: 75 },
  Business: { monthlyQar: 799, sites: 100, employees: 250 },
} as const
export type Plan = keyof typeof plans
export const trialLength = 14 * 86_400_000
export function subscription(tenant: string, demo: number) {
  const row = db.prepare('SELECT plan, trial_end AS "trialEnd" FROM subscriptions WHERE tenant=?').get(tenant) as { plan: Plan; trialEnd: number | null } | undefined
  const trial = !!row?.trialEnd && row.trialEnd > Date.now()
  const plan = demo || trial ? 'Business' : row?.plan ?? 'Starter'
  const override = demo ? undefined : db.prepare(
    'SELECT site_limit, employee_limit, customer_reports, intelligence FROM subscription_entitlements WHERE tenant=?'
  ).get(tenant)
  return {
    plan, ...plans[plan], trialEnd: row?.trialEnd ?? null, trial,
    sites: Number(override?.site_limit ?? plans[plan].sites),
    employees: Number(override?.employee_limit ?? plans[plan].employees),
    customerReports: override?.customer_reports == null ? plan !== 'Starter' : Number(override.customer_reports) === 1,
    intelligence: override?.intelligence == null ? plan === 'Business' : Number(override.intelligence) === 1,
  }
}

export class BillingTaxRateMissing extends Error {
  constructor() { super('No tax rate covers the billing month for this jurisdiction.') }
}

export function issueMonthlyInvoice(tenant: string, period: string, plan: Plan, actor: string) {
  if (db.prepare('SELECT 1 FROM invoices WHERE tenant=? AND period=?').get(tenant, period)) return false
  const id = randomUUID()
  const rule = db.prepare(`SELECT rate_basis_points FROM billing_tax_schedule
    WHERE tenant=? AND effective_period<=? ORDER BY effective_period DESC LIMIT 1`).get(tenant, period)
    ?? db.prepare('SELECT rate_basis_points FROM billing_tax_rules WHERE tenant=?').get(tenant)
  const assignment = rule ? undefined : db.prepare(`SELECT jurisdiction FROM billing_jurisdiction_assignments
    WHERE tenant=? AND effective_period<=? ORDER BY effective_period DESC LIMIT 1`).get(tenant, period)
  const jurisdiction = String(assignment?.jurisdiction ?? '')
  const jurisdictionRule = jurisdiction ? db.prepare(`SELECT rate_basis_points FROM billing_jurisdiction_rates
    WHERE jurisdiction=? AND effective_period<=? ORDER BY effective_period DESC LIMIT 1`).get(jurisdiction, period) : undefined
  if (jurisdiction && !jurisdictionRule) throw new BillingTaxRateMissing()
  const rate = Number((rule ?? jurisdictionRule)?.rate_basis_points ?? 0)
  const net = plans[plan].monthlyQar * 100
  const tax = Math.round(net * rate / 10_000)
  const issued = db.prepare('INSERT INTO invoices(id,tenant,plan,amount_minor,period,issued) VALUES(?,?,?,?,?,?) ON CONFLICT(tenant,period) DO NOTHING')
    .run(id, tenant, plan, net + tax, period, new Date().toISOString()).changes
  if (issued) {
    if (rate || jurisdiction) db.prepare('INSERT INTO invoice_tax VALUES(?,?,?,?)').run(id, net, tax, rate)
    if (jurisdiction) db.prepare('INSERT INTO invoice_tax_jurisdiction VALUES(?,?)').run(id, jurisdiction)
    audit(tenant, actor, 'invoice:issue', id)
  }
  return !!issued
}

export function runRecurringBilling(tenant: string) {
  if (!db.prepare('SELECT 1 FROM recurring_billing WHERE tenant=? AND enabled=1').get(tenant)) return
  const current = subscription(tenant, 0)
  const today = qatarDay(new Date().toISOString())
  if (!current.trial) issueMonthlyInvoice(tenant, today.slice(0, 7), current.plan, 'scheduler')
  const renewal = new Date(today + 'T00:00:00Z')
  renewal.setUTCMonth(renewal.getUTCMonth() + 1, 1)
  const trialEnd = current.trialEnd ? qatarDay(new Date(current.trialEnd).toISOString()) : undefined
  const date = current.trial ? trialEnd : renewal.toISOString().slice(0, 10)
  const noticeEnd = new Date(today + 'T00:00:00Z')
  noticeEnd.setUTCDate(noticeEnd.getUTCDate() + 7)
  if (date && date >= today && date <= noticeEnd.toISOString().slice(0, 10)) {
    notify(tenant, { role: 'ownership' }, 'subscription-renewal:' + date, 'Subscription renewal due ' + date)
  }
}
