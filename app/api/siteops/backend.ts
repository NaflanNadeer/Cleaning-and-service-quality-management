import { beginWhatsAppLink, disconnectWhatsApp, whatsappSetting } from '../../../lib/notification-whatsapp'
import { pushPublicKey, subscribePush, unsubscribePush } from '../../../lib/notification-push'
import { supplierAllocationRows } from '../../../lib/purchasing'
import { configureXero, disconnectXero, syncXeroBills, confirmXeroDraftBill, sendXeroDraftBill, xeroAvailable, xeroConnection, reconcileXeroBills, refreshXeroBill } from '../../../lib/xero-sync'
import { forecastContracts } from '../../../lib/contract-forecast'
import { automaticPaymentSetting, disableAutomaticPayment, startAutomaticPaymentSetup } from '../../../lib/automatic-payments'
import { externalConfig, externalIdentity, externalStart, externalState, validateExternalState, type ExternalProvider } from '../../../lib/external-signin'
import { availableOperationalReports, isOperationalReport, operationalReportRows, operationalReportStatuses, operationalReportLabels } from '../../../lib/operational-reports'
import { notify } from '../../../lib/notifications'
import { clearIdentitySessions, createWorkspace, identities, identityFor, memberships } from '../../../lib/workspaces'
import { deliverySettings, updateDelivery } from '../../../lib/notification-email'
import { askOperations, draftContractScope, insight, translateInstructions } from '../../../lib/intelligence'
import { recoveryEmailEnabled, sendRecoveryEmail } from '../../../lib/recovery-email'
import { issueAccountLink, redeemAccountLink } from '../../../lib/account-links'
import { checkoutEnabled, startCheckout } from '../../../lib/checkout'
import { newTotpSecret, useSecondFactor, verifyTotp } from '../../../lib/totp'
import type { FieldDownload } from '../../../lib/field-work'
import { isCustomRole, workspaceRole } from '../../../lib/roles'
import { randomBytes, randomUUID } from 'node:crypto'
import { after, NextRequest, NextResponse } from 'next/server'
import QRCode from 'qrcode'
import sharp from 'sharp'
import { actor, hash, matches, passwordHash, startSession } from '../../../lib/auth'
import { add, audit, db, entries, entry, transaction } from '../../../lib/db'
import { accessible, accountPermissions, assignAccountRole, assignRequest, recordRequestFeedback, saveCustomRole, adjustStock, amendContract, assignTrainingBatch, assignWork, assessTraining, create, exceptSla, generate, isManager, isSiteSupervisor, provision, publishReport, recordReceipt, recordPurchaseReturn, recordSupplierInvoice, recordSupplierRefund, markSupplierInvoicePaid, renewContract, Rejected, requireThat, reviseChecklist, reviseSafetyDocument, rotateQr, seedDemo, transferStock, transition, notifySiteSupervisors, validateWorkChecklist, reviewFieldEvidence, visible, voidCostAllocation, allocateShiftLabour, allocateContractOverhead } from '../../../lib/operations'

import { contractMetrics, previousReportingMonth } from '../../../lib/contract-metrics'
import { qatarDate } from '../../../lib/catalog'
import { subscription } from '../../../lib/subscriptions'

const cookie = 'siteops_session'
const json = (value: unknown, status = 200) => NextResponse.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } })
function getActor(req: NextRequest) {
  const user = actor(req.cookies.get(cookie)?.value)
  requireThat(user, 'Sign in to continue.', 401)
  return user
}
function session(req: NextRequest, id: string, retainExpiry = false) {
  const previous = req.cookies.get(cookie)?.value
  const priorSession = previous && retainExpiry ? db.prepare('SELECT expires FROM sessions WHERE token=? AND expires>?').get(hash(previous), Date.now()) as { expires: number } | undefined : undefined
  if (retainExpiry) requireThat(priorSession, 'Sign in to continue.', 401)
  if (previous) db.prepare('DELETE FROM sessions WHERE token=?').run(hash(previous))
  const response = json({ ok: true })
  response.cookies.set(cookie, startSession(id, priorSession?.expires), { httpOnly: true, sameSite: 'lax', secure: req.headers.get('origin')?.startsWith('https:') ?? (req.nextUrl.protocol === 'https:'), path: '/', maxAge: priorSession ? Math.max(1, Math.ceil((priorSession.expires - Date.now()) / 1000)) : 43200 })
  return response
}
const oauthCookie = (origin: string) => ({ httpOnly: true, sameSite: 'lax' as const, secure: origin.startsWith('https:'), path: '/api/siteops', maxAge: 300 })
const externalProviderDetails = {
  google: { label: 'Google', table: 'google_identities' },
  microsoft: { label: 'Microsoft', table: 'microsoft_identities' },
} as const
const stateCookie = (provider: ExternalProvider) => 'siteops_' + provider + '_state'
const loginCookie = (provider: ExternalProvider) => 'siteops_' + provider + '_login'

async function externalCallback(req: NextRequest, provider: ExternalProvider) {
  const config = externalConfig(provider)
  const { label, table } = externalProviderDetails[provider]
  if (!config) return json({ error: label + ' sign-in is unavailable.' }, 404)
  const redirect = (state: string) => {
    const response = NextResponse.redirect(config.origin + '/?external=' + state + (provider === 'microsoft' ? '&external-provider=microsoft' : ''), 303)
    response.headers.set('Cache-Control', 'private, no-store')
    response.cookies.set(stateCookie(provider), '', { ...oauthCookie(config.origin), maxAge: 0 })
    return response
  }
  const flow = validateExternalState(config.secret, req.cookies.get(stateCookie(provider))?.value ?? '')
  const code = req.nextUrl.searchParams.get('code')
  if (!flow || !code || code.length > 2048 || flow.state !== req.nextUrl.searchParams.get('state')) return redirect('failed')
  try {
    const verified = await externalIdentity(config, code, flow.verifier)
    if (!verified) return redirect('failed')
    return transaction(() => {
      if (flow.link) {
        const current = getActor(req)
        const identity = identityFor(current.id)
        requireThat(!current.demo && hash(req.cookies.get(cookie)?.value ?? '') === flow.link && current.email.toLowerCase() === verified.email,
          label + ' account could not be linked.', 403)
        const connected = db.prepare(`SELECT account,subject FROM ${table} WHERE subject=? OR account=?`).all(verified.sub, identity)
        requireThat(connected.every(item => item.account === identity && item.subject === verified.sub), label + ' account already linked.', 409)
        db.prepare(`INSERT INTO ${table} VALUES(?,?) ON CONFLICT DO NOTHING`).run(verified.sub, identity)
        audit(current.tenant, current.id, 'account:' + provider + '-linked', current.id)
        return redirect('linked')
      }
      const linked = db.prepare(`SELECT account FROM ${table} WHERE subject=?`).get(verified.sub) as { account: string } | undefined
      const available = linked && memberships(linked.account)
      if (!linked || !available?.[0]) return redirect('failed')
      if (db.prepare('SELECT 1 FROM second_factors WHERE account=? AND enabled=1').get(linked.account)) {
        const token = randomBytes(32).toString('base64url')
        const now = Date.now()
        db.prepare("DELETE FROM account_links WHERE purpose=? AND (account=? OR expires<=?)").run(provider + '-login', linked.account, now)
        db.prepare("INSERT INTO account_links VALUES(?,?,?,?)").run(hash(token), linked.account, provider + '-login', now + 300_000)
        const response = redirect('verify')
        response.cookies.set(loginCookie(provider), token, oauthCookie(config.origin))
        return response
      }
      const response = redirect('signed-in')
      const previous = req.cookies.get(cookie)?.value
      if (previous) db.prepare('DELETE FROM sessions WHERE token=?').run(hash(previous))
      response.cookies.set(cookie, startSession(available[0].id), { ...oauthCookie(config.origin), path: '/', maxAge: 43200 })
      return response
    })
  } catch { return redirect('failed') }
}

function errorResponse(error: unknown) {
  if (error instanceof Rejected) return json({ error: error.message }, error.status)
  console.error(error)
  return json({ error: 'The operation could not be completed.' }, 500)
}
function csv(value: string | number) {
  if (typeof value === 'number') return String(value)
  const safe = /^[\s]*[=+@\-\t\r]/.test(value) ? "'" + value : value
  return '"' + safe.replaceAll('"', '""') + '"'
}

function reportDate(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(value + 'T00:00:00Z')
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

export async function GET(req: NextRequest) {
  try {
    const query = req.nextUrl.searchParams
    if (query.has('google-callback')) return await externalCallback(req, 'google')
    if (query.has('microsoft-callback')) return await externalCallback(req, 'microsoft')
    if (query.has('capabilities')) return json({ recoveryEmail: recoveryEmailEnabled(), googleSignIn: !!externalConfig('google'), microsoftSignIn: !!externalConfig('microsoft') })
    const user = getActor(req)
    const reportId = query.get('report-pdf')
    if (reportId) {
      const report = accessible(user, reportId)
      requireThat(report.kind === 'service-reports' && report.status === 'Published', 'Report unavailable.', 404)
      const { serviceReportPdf } = await import('../../../lib/report-pdf')
      const requestedLanguage = query.get('language')
      const language = requestedLanguage === 'ar' || requestedLanguage === 'bilingual' ? requestedLanguage : 'en'
      const document = await serviceReportPdf(report, report.data.publisher ?? user.name, language)
      return new Response(new Uint8Array(document), { headers: {
        'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="siteops-service-report.pdf"',
        'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
      } })
    }
    const file = query.get('file')
    const qr = query.get('qr')
    if (file) {
      const stored = db.prepare('SELECT entry,media,content FROM files WHERE tenant=? AND id=?').get(user.tenant, file) as { entry: string; media: string; content: Uint8Array } | undefined
      requireThat(stored, 'File unavailable.', 404)
      const record = accessible(user, stored.entry)
      requireThat(workspaceRole(user) !== 'finance-officer' && (record.kind !== 'contracts' || isManager(user)), 'File unavailable.', 404)
      const fileName = record.kind === 'contracts' ? 'service-agreement.pdf' : 'safety-document.pdf'
      return new Response(new Uint8Array(stored.content), { headers: { 'Content-Type': stored.media, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', ...(stored.media === 'application/pdf' ? { 'Content-Disposition': 'attachment; filename="' + fileName + '"' } : {}) } })
    }
    if (qr) {
      requireThat(isManager(user), 'Permission denied.', 403)
      const site = accessible(user, qr)
      requireThat(site.kind === 'sites' && site.data.qr, 'Location code unavailable.', 404)
      const origin = process.env.SITEOPS_PUBLIC_URL || req.nextUrl.origin
      const link = new URL('/', origin)
      link.searchParams.set('location', site.data.qr)
      const bytes = await QRCode.toBuffer(link.href, { width: 360, margin: 4 })
      return new Response(new Uint8Array(bytes), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, no-store' } })
    }
    const all = entries(user.tenant)
    const customRole = isCustomRole(workspaceRole(user))
    const permissions = accountPermissions(user)
    const rows = all.filter(row => visible(user, row, permissions))
    if (query.has('field')) {
      requireThat(user.role === 'employee', 'Field downloads are available to employees.', 403)
      const today = qatarDate()
      const horizon = new Date(Date.parse(today) + 7 * 86_400_000).toISOString().slice(0, 10)
      const download: FieldDownload = {
        account: user.id, expires: Date.now() + 48 * 3_600_000,
        tasks: rows.filter(row => row.kind === 'work' && ['Open', 'In progress'].includes(row.status) && row.data.date <= horizon)
          .sort((a, b) => (a.data.date < today ? 1 : 0) - (b.data.date < today ? 1 : 0) || a.data.date.localeCompare(b.data.date)).slice(0, 20)
          .map(row => ({
            id: row.id, title: row.title, site: entry(user.tenant, row.data.site)?.title ?? 'Location',
            date: row.data.date, version: row.data.checklistVersion ?? '1', items: row.data.items,
            before: !!row.data.before, after: !!row.data.after,
          })),
      }
      return json(download)
    }
    const operationalReports = availableOperationalReports(workspaceRole(user), permissions?.readable)
    if (query.has('operational-report')) {
      const report = query.get('operational-report')
      const from = query.get('from')
      const through = query.get('through')
      requireThat(isOperationalReport(report), 'Choose a valid operational report.')
      requireThat(operationalReports.includes(report), 'Permission denied.', 403)
      requireThat(reportDate(from) && reportDate(through) && from <= through, 'Choose a valid reporting period.')
      const site = query.get('site') || undefined
      const customer = query.get('customer') || undefined
      const status = query.get('status') || undefined
      requireThat(!site || rows.some(row => row.kind === 'sites' && row.id === site), 'Report location not found.', 404)
      requireThat(!customer || rows.some(row => (row.kind === 'customers' && row.id === customer) ||
        (row.kind === 'sites' && row.data.customer === customer)), 'Report customer not found.', 404)
      requireThat(!status || operationalReportStatuses(report).includes(status), 'Choose a valid report status.')
      const values = operationalReportRows(report, rows, from, through, new Date().toISOString(), { site, customer, status })
      if (query.get('format') === 'preview') return json({ report, from, through, values })
      const format = query.get('format')
      if (format === 'pdf' || format === 'bilingual-pdf') {
        requireThat(values.length <= 501, 'Narrow your filters to export at most 500 PDF records.', 422)
        const { operationalReportPdf } = await import('../../../lib/report-pdf')
        const language = format === 'bilingual-pdf' ? 'bilingual' : query.get('language') === 'ar' ? 'ar' : 'en'
        const document = await operationalReportPdf(operationalReportLabels[report], user.name, from, through, values, language)
        return new Response(new Uint8Array(document), { headers: {
          'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="siteops-' + report + '.pdf"',
          'Cache-Control': 'private, no-store',
        } })
      }
      return new Response(values.map(line => line.map(csv).join(',')).join('\r\n'), { headers: {
        'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="siteops-' + report + '.csv"',
        'Cache-Control': 'private, no-store',
      } })
    }
    if (query.has('contract-report')) {
      requireThat(isManager(user) || workspaceRole(user) === 'finance-officer', 'Permission denied.', 403)
      const report = query.get('contract-report')
      requireThat(report === 'renewals' || report === 'contribution' || report === 'drivers' || report === 'forecast' || report === 'supplier-allocations', 'Choose a contract report.')
      const contracts = rows.filter(row => row.kind === 'contracts')
      const today = qatarDate()
      const month = query.get('month') ?? today.slice(0, 7)
      if (report !== 'renewals') requireThat(month >= '0001-01' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month), 'Choose a valid reporting month.')
      if (report === 'forecast') return json(forecastContracts(contracts, rows, today))
      if (report === 'drivers') {
        const previous = previousReportingMonth(month)
        const issued = contracts.filter(row => ['Active', 'Expired'].includes(row.status))
        const versions = new Map(issued.map(row => [row.id, row]))
        const families = new Map<string, typeof issued>()
        for (const contract of issued) {
          const chain = new Set<string>()
          let root = contract
          while (versions.has(root.data.previous) && !chain.has(root.data.previous)) {
            chain.add(root.id)
            root = versions.get(root.data.previous)!
          }
          const family = families.get(root.id) ?? []
          family.push(contract)
          families.set(root.id, family)
        }
        return json({ contracts: [...families].flatMap(([id, family]) => {
          const combined = (period: string) => {
            const metrics = family.map(contract => contractMetrics(contract, all, period, today))
            const revenue = metrics.reduce((total, item) => total + (item.revenue ?? 0), 0)
            const costs = metrics.reduce((total, item) => total + item.costs, 0)
            const covered = metrics.filter(item => item.revenue !== null)
            return { metrics, covered, margin: revenue > 0 ? 100 * (revenue - costs) / revenue : null }
          }
          const { metrics, covered, margin } = combined(month)
          if (!covered.length) return []
          return [{
            id, title: versions.get(id)?.title ?? family[0].title, margin, priorMargin: combined(previous).margin,
            materialsBudget: covered.every(item => item.materialsBudget !== null) ? covered.reduce((total, item) => total + (item.materialsBudget ?? 0), 0) : null,
            materialsCost: metrics.reduce((total, item) => total + item.materialsCost, 0),
            overtimeMinutes: metrics.reduce((total, item) => total + item.overtimeMinutes, 0),
            overtimeShifts: metrics.reduce((total, item) => total + item.overtimeShifts, 0),
            unplannedVisits: metrics.reduce((total, item) => total + item.unplannedVisits, 0),
          }]
        }) })
      }
      const records = new Map(rows.map(row => [row.id, row]))
      const values = report === 'supplier-allocations' ? [
        ['Supplier invoice', 'Supplier', 'Invoice date', 'Gross (QAR)', 'Credits (QAR)', 'Net (QAR)',
          'Allocated (QAR)', 'Available to allocate (QAR)', 'Overallocated (QAR)'],
        ...supplierAllocationRows(rows, month),
      ] : report === 'renewals' ? [
        ['Contract', 'Location', 'Status', 'Effective date', 'End date', 'Notice days', 'Renewal status'],
        ...contracts.filter(row => ['Active', 'Expired'].includes(row.status) && !row.data.supersededFrom)
          .sort((a, b) => a.data.end.localeCompare(b.data.end))
          .map(row => [row.title, records.get(row.data.site)?.title ?? '', row.status, row.data.start, row.data.end,
            row.data.renewalNoticeDays ?? '30', records.get(row.data.successor)?.status ?? '']),
      ] : [
        ['Contract', 'Location', 'Month', 'Scheduled revenue (QAR)', 'Cash received (QAR)', 'Cost budget (QAR)', 'Recorded costs (QAR)', 'Estimated contribution (QAR)', 'Margin (%)', 'Scheduled', 'On time', 'Labour (QAR)', 'Materials (QAR)', 'Equipment (QAR)', 'Transport (QAR)', 'Overhead (QAR)', 'Other (QAR)', 'Uncategorized (QAR)'],
        ...contracts.filter(row => ['Active', 'Expired'].includes(row.status)).map(row => {
          const metrics = contractMetrics(row, rows, month, today)
          return [row.title, records.get(row.data.site)?.title ?? '', month, metrics.revenue === null ? '' : metrics.revenue / 100, metrics.cash / 100, metrics.budget === null ? '' : metrics.budget / 100, metrics.costs / 100,
            metrics.contribution === null ? '' : metrics.contribution / 100, metrics.margin === null ? '' : Number(metrics.margin.toFixed(2)), metrics.scheduled, metrics.onTime, ...['Labour', 'Materials', 'Equipment', 'Transport', 'Overhead', 'Other', 'Uncategorized'].map(category => (metrics.costBreakdown.get(category) ?? 0) / 100)]
        }),
      ]
      return new Response(values.map(line => line.map(csv).join(',')).join('\r\n'), { headers: {
        'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="siteops-contract-' + report + '.csv"',
        'Cache-Control': 'private, no-store',
      } })
    }
    if (query.has('csv')) {
      requireThat(isManager(user), 'Permission denied.', 403)
      const values = [['Type', 'Title', 'Status', 'Created'], ...rows.filter(row => ['work','inspections','corrections','requests'].includes(row.kind)).map(row => [row.kind, row.title, row.status, row.created])]
      return new Response(values.map(line => line.map(csv).join(',')).join('\r\n'), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename=siteops-service-report.csv', 'Cache-Control': 'private, no-store' } })
    }
    const location = query.get('location')
    const scopedSite = location ? rows.find(row => row.kind === 'sites' && row.data.qr === location && row.status === 'Active')?.id : undefined
    if (location) requireThat(scopedSite, 'This location QR is unavailable to your account.', 404)
    const accounts = user.role === 'owner' ? db.prepare(`
      SELECT a.id,COALESCE(root.email,a.email) AS email,a.role,a.scope,
      a.active,CASE WHEN (l.account IS NULL AND a.password='') OR l.accepted=0 THEN 1 ELSE 0 END AS pending
      FROM accounts a LEFT JOIN workspace_links l ON l.account=a.id LEFT JOIN accounts root ON root.id=l.identity
      WHERE a.tenant=? AND a.id<>? ORDER BY 2
    `).all(user.tenant, user.id).map(({ scope, ...account }) => ({
      ...account, role: workspaceRole({ scope: String(scope), role: String(account.role) }),
      assignable: account.role === 'manager' && (scope === '' || String(scope).startsWith('role:')),
    })) : []
    const events = isManager(user) || workspaceRole(user) === 'auditor' ? db.prepare('SELECT action,entry,at FROM audit WHERE tenant=? ORDER BY id DESC LIMIT 15').all(user.tenant) : []
    const identity = identityFor(user.id)
    return json({
      workspaces: memberships(identity).map(item => ({ id: item.id, name: item.name, role: workspaceRole(item) })),
      user: { id: user.id, mfa: !!db.prepare('SELECT 1 FROM second_factors WHERE account=? AND enabled=1').get(identity), name: user.name, role: workspaceRole(user), email: user.demo ? '' : user.email, demo: !!user.demo },
      entries: rows.map(row => {
        const { qr: locationToken, ...data } = row.data
        if (['customer', 'employee'].includes(user.role) && row.kind === 'requests') {
          return { ...row, data: { site: data.site, priority: data.priority, details: data.details, ...(data.resolution ? { resolution: data.resolution } : {}), ...(data.feedbackRating ? { feedbackRating: data.feedbackRating, feedback: data.feedback } : {}) } }
        }
        if (!isManager(user) && row.kind === 'workforce') return { ...row, data: { team: data.team, site: data.site } }
        if (!isManager(user) && row.kind === 'contracts') {
          const { attachment, ...contract } = data
          return { ...row, data: contract }
        }
        if (workspaceRole(user) === 'finance-officer' && row.kind === 'work') {
          return { ...row, data: { site: data.site, date: data.date, ...(data.completedAt ? { completedAt: data.completedAt } : {}) } }
        }
        return { ...row, data: locationToken && isManager(user) ? { ...data, hasQr: 'true' } : data }
      }),
      microsoftLinked: !user.demo && !!externalConfig('microsoft') ? !!db.prepare('SELECT 1 FROM microsoft_identities WHERE account=?').get(identity) : undefined,
      googleLinked: !user.demo && !!externalConfig('google') ? !!db.prepare('SELECT 1 FROM google_identities WHERE account=?').get(identity) : undefined,
      xeroIntegration: user.role === 'owner' && !user.demo && xeroAvailable() ? (() => {
        const connection = xeroConnection(user.tenant)
        return { connected: !!connection, writeDrafts: connection?.data.writeDrafts === 'true',
          reconciliation: connection ? reconcileXeroBills(all, connection.id) : [],
          exports: all.filter(row => row.kind === 'xero-bill-exports' && ['Pending','Sent'].includes(row.status)).map(row => ({
            invoice: row.data.invoice, status: row.status, externalId: row.data.externalId,
          })),
          bills: connection ? all.filter(row => row.kind === 'xero-bills' && row.data.connection === connection.id)
          .sort((a, b) => b.data.date.localeCompare(a.data.date)).slice(0, 100) : [] }
      })() : undefined,
      quotationIntegration: user.role === 'owner' ? all.some(row => row.kind === 'quotation-key' && row.status === 'Active') : undefined,
      complianceIntegration: user.role === 'owner' ? all.some(row => row.kind === 'compliance-key' && row.status === 'Active') : undefined,
      accountingIntegration: user.role === 'owner' ? all.some(row => row.kind === 'accounting-key' && row.status === 'Active') : undefined,
      operationalReports, permissions: customRole ? permissions : undefined,
      accounts, events, scopedSite, notificationSettings: user.demo ? undefined : deliverySettings(user.id), aiPolish: isManager(user) && !!process.env.SITEOPS_OPENAI_KEY && !user.demo,
      supportTickets: user.role === 'owner' && !user.demo
        ? db.prepare('SELECT id,subject,message,created,reply,resolved FROM support_tickets WHERE tenant=? ORDER BY created DESC,id LIMIT 50').all(user.tenant)
        : undefined,
      whatsapp: user.demo ? undefined : whatsappSetting(user.id),
      pushKey: user.demo ? undefined : pushPublicKey(),
      announcement: user.demo ? null : db.prepare('SELECT message,published FROM platform_announcement WHERE id=1').get() ?? null,
      billing: (user.role === 'owner' || workspaceRole(user) === 'finance-officer') && !user.demo ? { checkout: user.role === 'owner' && checkoutEnabled(), automatic: user.role === 'owner' && !!automaticPaymentSetting(user.tenant)?.method, invoices: db.prepare('SELECT i.id,i.plan,i.amount_minor AS amount,i.period,i.paid,i.reference,COALESCE(x.tax_minor,0) AS tax,a.status AS "automaticStatus" FROM invoices i LEFT JOIN invoice_tax x ON x.invoice=i.id LEFT JOIN automatic_payment_attempts a ON a.invoice=i.id WHERE i.tenant=? ORDER BY i.period DESC LIMIT 100').all(user.tenant) } : undefined, notifications: customRole ? [] : db.prepare('SELECT event_key AS id,message,created,read FROM notifications WHERE account=? ORDER BY created DESC LIMIT 40').all(user.id), subscription: isManager(user) ? subscription(user.tenant, user.demo) : undefined,
    })
  } catch (error) { return errorResponse(error) }
}

async function boundedBody(req: NextRequest, limit: number) {
  const reader = req.body?.getReader()
  requireThat(reader, 'Missing request body.')
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const part = await reader.read()
    if (part.done) break
    total += part.value.byteLength
    if (total > limit) {
      await reader.cancel()
      throw new Rejected('Request is too large.', 413)
    }
    chunks.push(part.value)
  }
  return Buffer.concat(chunks, total)
}

async function normalizePhoto(file: unknown) {
  requireThat(file instanceof File && file.size <= 3_000_000, 'Provide a JPEG or PNG of up to 3 MB.')
  try {
    const image = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 20_000_000 })
    const metadata = await image.metadata()
    requireThat(metadata.format === 'jpeg' || metadata.format === 'png', 'Provide a JPEG or PNG.')
    return await image.rotate().resize(1500, 1500, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 82 }).toBuffer()
  } catch { throw new Rejected('Provide a valid JPEG or PNG under 20 megapixels.') }
}

async function submitField(req: NextRequest, form: FormData) {
  const review = form.get('action') === 'field-request-review'
  const account = form.get('account')
  const operation = form.get('operation')
  const id = form.get('id')
  const version = form.get('version')
  const input = form.get('answers')
  requireThat(typeof operation === 'string' && /^[a-f0-9-]{36}$/.test(operation) && typeof id === 'string' && typeof input === 'string' && input.length <= 24_000, 'Invalid offline submission.')
  const caller = getActor(req)
  requireThat(caller.role === 'employee' && account === caller.id, 'Sign in as the employee who downloaded this work.', 403)
  let answers: unknown
  try { answers = JSON.parse(input) } catch { throw new Rejected('Invalid checklist responses.') }
  const photos = await Promise.all((['before', 'after'] as const).map(async phase => {
    const file = form.get(phase)
    return { phase, bytes: file === null ? undefined : await normalizePhoto(file) }
  }))
  const user = getActor(req)
  requireThat(user.id === caller.id && user.role === 'employee', 'Employee session unavailable.', 403)
  transaction(() => {
    const row = accessible(user, id)
    requireThat(row.kind === 'work', 'Work order unavailable.', 404)
    const prior = db.prepare('SELECT entry FROM field_submissions WHERE account=? AND operation=?').get(user.id, operation)
    if (prior) {
      const previous = entry(user.tenant, String(prior.entry))
      requireThat(review ? previous?.kind === 'field-reviews' && previous.data.work === id : prior.entry === id, 'Submission already used.', 409)
      return
    }
    requireThat((row.data.checklistVersion ?? '1') === version, 'The assignment checklist changed. Download it again.', 409)
    if (review) {
      requireThat(row.status === 'Completed', 'Only completed work can receive supplemental evidence.', 409)
      const reviewData = { work: id, site: row.data.site, employee: user.scope, answers: input }
      const checklist = { ...row, data: { ...row.data } }
      for (const { phase, bytes } of photos) {
        if (bytes) checklist.data[phase] = 'attached'
      }
      validateWorkChecklist(checklist, answers)
      const reviewId = add(user.tenant, 'field-reviews', row.title, 'Pending', reviewData)
      const evidence = entry(user.tenant, reviewId)!
      for (const { phase, bytes } of photos) {
        if (!bytes) continue
        const fileId = randomUUID()
        db.prepare('INSERT INTO files VALUES(?,?,?,?,?)').run(user.tenant, fileId, reviewId, 'image/jpeg', bytes)
        evidence.data[phase] = fileId
      }
      db.prepare('UPDATE entries SET data=? WHERE tenant=? AND id=?').run(JSON.stringify(evidence.data), user.tenant, reviewId)
      db.prepare('INSERT INTO field_submissions VALUES(?,?,?,?,?)').run(user.id, operation, user.tenant, reviewId, new Date().toISOString())
      const notice = 'Supplemental evidence awaits review: ' + row.title
      notify(user.tenant, { role: 'management' }, 'field-review:' + reviewId, notice)
      notifySiteSupervisors(user.tenant, row.data.site, 'field-review:' + reviewId, notice)
      audit(user.tenant, user.id, 'work:field-review-requested', reviewId)
      return
    }
    requireThat(row.status !== 'Completed', 'This work order already has a completion.', 409)
    for (const { phase, bytes } of photos) {
      if (!bytes) continue
      const fileId = randomUUID()
      const previous = row.data[phase]
      db.prepare('INSERT INTO files VALUES(?,?,?,?,?)').run(user.tenant, fileId, id, 'image/jpeg', bytes)
      row.data[phase] = fileId
      if (previous) db.prepare('DELETE FROM files WHERE tenant=? AND id=?').run(user.tenant, previous)
    }
    db.prepare('UPDATE entries SET data=? WHERE tenant=? AND id=?').run(JSON.stringify(row.data), user.tenant, id)
    if (row.status === 'Open') transition(user, id, 'In progress', {})
    transition(user, id, 'Completed', { answers })
    db.prepare('INSERT INTO field_submissions VALUES(?,?,?,?,?)').run(user.id, operation, user.tenant, id, new Date().toISOString())
    audit(user.tenant, user.id, 'work:field-submit', id)
  })
  return json({ ok: true })
}

export async function POST(req: NextRequest) {
  try {
    const origin = req.headers.get('origin')
    requireThat(origin && (new URL(origin).host === req.headers.get('host') || new URL(origin).host === req.headers.get('x-forwarded-host') || origin === process.env.SITEOPS_PUBLIC_URL?.replace(/\/$/, '')), 'Invalid request origin.', 403)
    const size = Number(req.headers.get('content-length') || 0)
    requireThat(size <= 4_100_000, 'Upload is too large.', 413)
    if (req.headers.get('content-type')?.startsWith('multipart/form-data')) {
      requireThat(getActor(req).role !== 'customer', 'Permission denied.', 403)
      const bytes = await boundedBody(req, 4_100_000)
      let form: FormData
      try {
        form = await new Response(new Uint8Array(bytes), { headers: { 'Content-Type': req.headers.get('content-type')! } }).formData()
      } catch { throw new Rejected('Invalid upload.') }
      if (form.get('action') === 'field-submit' || form.get('action') === 'field-request-review') return await submitField(req, form)
      const expected = form.get('expectedWorkspace')
      if (expected !== null) requireThat(expected === getActor(req).id, 'Workspace changed in another tab. Reopen this page.', 409)
      const id = String(form.get('id') || '')
      const file = form.get('file')
      const attachmentAction = form.get('action')
      if (attachmentAction === 'safety-attachment' || attachmentAction === 'contract-attachment') {
        const contract = attachmentAction === 'contract-attachment'
        const user = getActor(req)
        requireThat(isManager(user), 'Permission denied.', 403)
        requireThat(file instanceof File && file.size <= 3_000_000, 'Choose a PDF up to 3 MB.')
        const bytes = Buffer.from(await file.arrayBuffer())
        requireThat(bytes.subarray(0, 5).toString('ascii') === '%PDF-', 'Choose a valid PDF attachment.')
        transaction(() => {
          const current = getActor(req)
          requireThat(current.id === user.id && isManager(current), 'Permission denied.', 403)
          const row = accessible(current, id)
          requireThat(row.kind === (contract ? 'contracts' : 'safety-documents') && row.status === 'Draft', 'A PDF can only be changed while this record is a draft.')
          const fileId = randomUUID()
          const previous = row.data.attachment
          row.data.attachment = fileId
          if (!contract) row.data.preparedBy = current.id
          db.prepare('INSERT INTO files VALUES(?,?,?,?,?)').run(current.tenant, fileId, id, 'application/pdf', bytes)
          db.prepare('UPDATE entries SET data=? WHERE tenant=? AND id=?').run(JSON.stringify(row.data), current.tenant, id)
          if (previous) db.prepare('DELETE FROM files WHERE tenant=? AND id=?').run(current.tenant, previous)
          audit(current.tenant, current.id, contract ? 'contract:attachment' : 'safety:attachment', id)
        })
        return json({ ok: true })
      }
      const phase = String(form.get('phase'))
      requireThat(file instanceof File && file.size <= 3_000_000 && ['before','after'].includes(phase), 'Provide a JPEG or PNG of up to 3 MB.')
      const normalized = await normalizePhoto(file)
      const user = getActor(req)
      requireThat(isManager(user) || user.role === 'employee', 'Permission denied.', 403)
      transaction(() => {
        const row = accessible(user, id)
        requireThat(row.kind === 'work' && row.status !== 'Completed', 'This work order cannot accept evidence.')
        const fileId = randomUUID()
        const previous = row.data[phase]
        db.prepare('INSERT INTO files VALUES(?,?,?,?,?)').run(user.tenant, fileId, id, 'image/jpeg', normalized)
        row.data[phase] = fileId
        db.prepare('UPDATE entries SET data=? WHERE tenant=? AND id=?').run(JSON.stringify(row.data), user.tenant, id)
        if (previous) db.prepare('DELETE FROM files WHERE tenant=? AND id=?').run(user.tenant, previous)
        audit(user.tenant, user.id, 'evidence:' + phase, id)
      })
      return json({ ok: true })
    }
    requireThat(req.headers.get('content-type')?.startsWith('application/json'), 'Expected JSON.')
    const raw = (await boundedBody(req, 32_000)).toString('utf8')
    let body: Record<string, unknown>
    try { body = JSON.parse(raw) } catch { throw new Rejected('Invalid JSON.') }
    requireThat(body && typeof body === 'object' && !Array.isArray(body), 'Invalid request.')
    const action = body.action
    const provider = typeof action === 'string' ? /^(?:link-(google|microsoft)|(google|microsoft)-login|finish-(google|microsoft)-login)$/.exec(action)?.slice(1).find(Boolean) as ExternalProvider | undefined : undefined
    if (provider) {
      const config = externalConfig(provider)
      const { label, table } = externalProviderDetails[provider]
      requireThat(config, label + ' sign-in is unavailable.', 404)
      if (action === 'finish-' + provider + '-login') {
        const token = req.cookies.get(loginCookie(provider))?.value
        requireThat(token, label + ' sign-in expired.', 401)
        return transaction(() => {
          const pending = db.prepare(`SELECT account FROM account_links WHERE token=? AND purpose=? AND expires>?
            AND EXISTS (SELECT 1 FROM ${table} g JOIN second_factors m ON m.account=g.account AND m.enabled=1 WHERE g.account=account_links.account)`)
            .get(hash(token), provider + '-login', Date.now()) as { account: string } | undefined
          requireThat(pending, label + ' sign-in expired.', 401)
          const key = hash(provider + '-mfa:' + pending.account)
          const now = Date.now()
          const limit = db.prepare('INSERT INTO limits VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN limits.until<=? THEN 1 ELSE limits.hits+1 END, until=CASE WHEN limits.until<=? THEN excluded.until ELSE limits.until END RETURNING hits').get(key, now + 300_000, now, now) as { hits: number }
          if (limit.hits > 10 || !useSecondFactor(pending.account, body.code)) return json({ error: 'Enter a valid, unused authenticator code.' }, 401)
          const available = memberships(pending.account)
          requireThat(available.length, label + ' sign-in expired.', 401)
          db.prepare('DELETE FROM account_links WHERE token=?').run(hash(token))
          const response = session(req, available[0].id)
          response.cookies.set(loginCookie(provider), '', { ...oauthCookie(config.origin), maxAge: 0 })
          return response
        })
      }
      let link = ''
      if (action === 'link-' + provider) {
        const user = getActor(req)
        const identity = identityFor(user.id)
        const key = hash(provider + '-link:' + identity)
        const now = Date.now()
        const limit = db.prepare('INSERT INTO limits VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN limits.until<=? THEN 1 ELSE limits.hits+1 END, until=CASE WHEN limits.until<=? THEN excluded.until ELSE limits.until END RETURNING hits').get(key, now + 900_000, now, now) as { hits: number }
        requireThat(limit.hits <= 15, 'Too many attempts. Try again later.', 429)
        const account = db.prepare('SELECT password FROM accounts WHERE id=?').get(identity) as { password: string } | undefined
        requireThat(!user.demo && body.expectedWorkspace === user.id && account?.password &&
          typeof body.password === 'string' && body.password.length <= 128 && matches(body.password, account.password), 'The current password is incorrect.', 401)
        link = hash(req.cookies.get(cookie)?.value ?? '')
      }
      const { state, verifier, url } = externalStart(config)
      const response = json({ url })
      response.cookies.set(stateCookie(provider), externalState(config.secret, state, verifier, link), oauthCookie(config.origin))
      return response
    }
    if (action === 'login' || action === 'register' || action === 'demo' || (action === 'redeem-link' || action === 'request-reset')) {
      const source = req.headers.get('x-real-ip') || req.headers.get('x-forwarded-for')?.split(',')[0] || 'local'
      const key = hash(String(action) + ':' + source.slice(0, 128))
      const now = Date.now()
      const limit = db.prepare('INSERT INTO limits VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN limits.until<=? THEN 1 ELSE limits.hits+1 END, until=CASE WHEN limits.until<=? THEN excluded.until ELSE limits.until END RETURNING hits').get(key, now + 900_000, now, now) as { hits: number }
      requireThat(limit.hits <= 25, 'Too many attempts. Try again later.', 429)
      if (action === 'demo') {
        requireThat(process.env.SITEOPS_DEMO === '1', 'Demo access is disabled.', 403)
        return session(req, seedDemo())
      }
      if (action === 'redeem-link') {
        const redeemed = transaction(() => redeemAccountLink(String(body.token ?? ''), String(body.password ?? ''), String(body.purpose ?? '')))
        requireThat(redeemed, 'This link is invalid or expired, or the password is outside the 12 to 128 character range.')
        return json({ ok: true })
      }
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
      const password = typeof body.password === 'string' ? body.password : ''
      requireThat(!email.endsWith('@membership.siteops.invalid') && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && password.length <= 128, 'Enter a valid email and password.')
      if (action === 'request-reset') {
        if (recoveryEmailEnabled()) after(() => sendRecoveryEmail(email))
        return json({ ok: true })
      }
      if (action === 'login') {
        const account = identities(email)
        const valid = matches(password, account?.password || undefined)
        requireThat(valid && account?.password, 'Email or password is incorrect.', 401)
        return transaction(() => {
          requireThat(useSecondFactor(account.id, body.code), 'Enter a valid, unused authenticator code.', 401)
          const available = memberships(account.id)
          requireThat(available.length, 'Email or password is incorrect.', 401)
          return session(req, available[0].id)
        })
      }
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      requireThat(name.length >= 2 && name.length <= 100 && password.length >= 12, 'Enter a workspace name and a password of 12 to 128 characters.')
      const id = transaction(() => {
        requireThat(!db.prepare('SELECT 1 FROM accounts WHERE email=?').get(email), 'This email is already in use.', 409)
        return createWorkspace(name, { email, password: passwordHash(password) })
      })
      return session(req, id)
    }
    if (action === 'logout') {
      const token = req.cookies.get(cookie)?.value
      if (token) db.prepare('DELETE FROM sessions WHERE token=?').run(hash(token))
      const response = json({ ok: true })
      response.cookies.delete(cookie)
      return response
    }
    const requestUser = getActor(req)
    requireThat(body.expectedWorkspace === undefined || body.expectedWorkspace === requestUser.id, 'Workspace changed in another tab. Reopen this page.', 409)
    const id = typeof body.id === 'string' ? body.id : ''
    if (action === 'switch-workspace' || action === 'create-workspace') {
      return transaction(() => {
        const current = getActor(req)
        const identity = identityFor(current.id)
        if (action === 'switch-workspace') {
          requireThat(memberships(identity).some(item => item.id === id), 'Workspace unavailable.', 404)
          return session(req, id, true)
        }
        const name = typeof body.name === 'string' ? body.name.trim() : ''
        requireThat(!current.demo && name.length >= 2 && name.length <= 100, 'Enter a workspace name between 2 and 100 characters.')
        requireThat(memberships(identity).filter(item => item.role === 'owner').length < 20, 'Workspace account limit reached.', 409)
        return session(req, createWorkspace(name, { identity }), true)
      })
    }
    if (action === 'ask-operations') return json({ insight: await askOperations(requestUser, body.question) })
    if (action === 'draft-contract-scope') return json({ draft: await draftContractScope(requestUser, body.excerpt, body.locale) })
    if (action === 'translate-instructions') return json({ draft: await translateInstructions(requestUser, body.instructions, body.target) })
    if (action === 'insight') return json({ insight: await insight(requestUser, body.mode, body.polish === true) })
    if (action === 'setup-automatic-payment') return json({ url: await startAutomaticPaymentSetup(requestUser) })
    if (action === 'confirm-xero-draft-bill') return json(await confirmXeroDraftBill(requestUser, id, body.xeroId))
    if (action === 'send-xero-draft-bill') return json(await sendXeroDraftBill(requestUser, id, body))
    if (action === 'refresh-xero-bill') return json(await refreshXeroBill(requestUser, id))
    if (action === 'sync-xero-bills') return json(await syncXeroBills(requestUser, body.month, body.page))
    if (action === 'start-checkout') return json({ url: await startCheckout(requestUser, id) })
    const result = transaction(() => {
      const user = getActor(req)
      requireThat(user.id === requestUser.id, 'Workspace changed in another tab. Reopen this page.', 409)
      switch (action) {
        case 'link-whatsapp':
          requireThat(!user.demo, 'Permission denied.', 403)
          return { url: beginWhatsAppLink(user.id) }
        case 'disconnect-whatsapp':
          requireThat(!user.demo, 'Permission denied.', 403)
          disconnectWhatsApp(user.id)
          break
        case 'subscribe-push':
          requireThat(!user.demo, 'Permission denied.', 403)
          subscribePush(user.id, body)
          break
        case 'unsubscribe-push':
          requireThat(!user.demo, 'Permission denied.', 403)
          return { removed: unsubscribePush(user.id, body.endpoint) }
        case 'export-workspace': {
          requireThat(user.role === 'owner' && !user.demo, 'Permission denied.', 403)
          const identity = identityFor(user.id)
          if (db.prepare('SELECT 1 FROM second_factors WHERE account=? AND enabled=1').get(identity)) {
            requireThat(useSecondFactor(identity, body.code), 'Enter a valid, unused authenticator code.', 401)
          }
          const records = entries(user.tenant).filter(row => visible(user, row)).map(row => {
            const data = { ...row.data }
            delete data.qr
            return { id: row.id, kind: row.kind, title: row.title, status: row.status, created: row.created, data }
          })
          const recordIds = new Set(records.map(row => row.id))
          const attachments = db.prepare('SELECT id,entry,media,LENGTH(content) AS bytes FROM files WHERE tenant=? ORDER BY id')
            .all(user.tenant).filter(file => recordIds.has(String(file.entry)))
          audit(user.tenant, user.id, 'workspace:exported', user.tenant)
          return { archive: { version: 1, exportedAt: new Date().toISOString(), workspace: { id: user.tenant, name: user.name }, records, attachments } }
        }
        case 'submit-support-ticket': {
          requireThat(user.role === 'owner' && !user.demo, 'Permission denied.', 403)
          const subject = typeof body.subject === 'string' ? body.subject.trim() : ''
          const message = typeof body.message === 'string' ? body.message.trim() : ''
          requireThat(subject && subject.length <= 120 && message && message.length <= 750, 'Enter a support subject and a message of up to 750 characters.')
          const existing = db.prepare('SELECT id FROM support_tickets WHERE tenant=? AND subject=? AND message=? AND resolved IS NULL').get(user.tenant, subject, message)
          if (existing) return { id: existing.id }
          const ticket = randomUUID()
          db.prepare('INSERT INTO support_tickets(id,tenant,subject,message,created) VALUES(?,?,?,?,?)')
            .run(ticket, user.tenant, subject, message, new Date().toISOString())
          audit(user.tenant, user.id, 'support:submitted', ticket)
          return { id: ticket }
        }
        case 'create': return { id: create(user, String(body.module), body) }
        case 'allocate-contract-overhead': return { ids: allocateContractOverhead(user, body) }
        case 'allocate-shift-labour': return { id: allocateShiftLabour(user, id, body.hourlyRate) }
        case 'void-invoice-allocation': voidCostAllocation(user, id, body.reason); break
        case 'status':
          requireThat(body.account === undefined || body.account === user.id, 'Sign in with the account that started this work.', 403)
          transition(user, id, body.status, body)
          break
        case 'review-field-evidence': reviewFieldEvidence(user, id, body.decision, body.notes); break
        case 'assign-request': assignRequest(user, id, body.employee); break
        case 'request-feedback': recordRequestFeedback(user, id, body.rating, body.feedback); break
        case 'sla-exception': exceptSla(user, id, body.reason); break
        case 'generate': return { count: generate(user) }
        case 'amend-contract': return { id: amendContract(user, id, body) }
        case 'assign-training-batch': return { count: assignTrainingBatch(user, body) }
        case 'renew-contract': return { id: renewContract(user, id, body) }
        case 'revise-safety': return { id: reviseSafetyDocument(user, id, body) }
        case 'revise-checklist': return { id: reviseChecklist(user, id, body.items) }
        case 'publish-report': return { id: publishReport(user, body) }
        case 'notification-settings':
          requireThat(!user.demo, 'Notification settings require a registered workspace.')
          updateDelivery(user.id, body); break
        case 'read-notifications': db.prepare('UPDATE notifications SET read=1 WHERE account=? AND read=0').run(user.id); break;
        case 'transfer-stock': transferStock(user, id, body.destination, body.quantity, body.reason); break;
        case 'supplier-invoice': return { id: recordSupplierInvoice(user, id, body) }
        case 'supplier-refund': recordSupplierRefund(user, id, body); break
        case 'supplier-invoice-paid': markSupplierInvoicePaid(user, id, body.reference); break
        case 'assign-work': assignWork(user, id, body.employee); break
        case 'purchase-return': return { id: recordPurchaseReturn(user, id, body) }
        case 'purchase-receipt': return { id: recordReceipt(user, id, body) }
        case 'assess-training': assessTraining(user, id, body); break
        case 'stock': adjustStock(user, id, body.amount, body.reason, body.movement); break
        case 'qr': rotateQr(user, id); break
        case 'disable-automatic-payment': disableAutomaticPayment(user); break
        case 'unlink-microsoft':
          requireThat(!user.demo, 'Permission denied.', 403)
          db.prepare('DELETE FROM microsoft_identities WHERE account=?').run(identityFor(user.id))
          audit(user.tenant, user.id, 'account:microsoft-unlinked', user.id)
          break
        case 'unlink-google':
          requireThat(!user.demo, 'Permission denied.', 403)
          db.prepare('DELETE FROM google_identities WHERE account=?').run(identityFor(user.id))
          audit(user.tenant, user.id, 'account:google-unlinked', user.id)
          break
        case 'connect-xero': configureXero(user, body); break
        case 'disconnect-xero': disconnectXero(user); break
        case 'rotate-accounting-key':
        case 'revoke-accounting-key':
        case 'rotate-compliance-key':
        case 'revoke-compliance-key':
        case 'rotate-quotation-key':
        case 'revoke-quotation-key': {
          requireThat(user.role === 'owner' && !user.demo, 'Permission denied.', 403)
          const kind = action.endsWith('quotation-key') ? 'quotation-key' : action.endsWith('compliance-key') ? 'compliance-key' : 'accounting-key'
          for (const key of entries(user.tenant).filter(row => row.kind === kind && row.status === 'Active')) {
            db.prepare("UPDATE entries SET status='Revoked' WHERE tenant=? AND id=?").run(user.tenant, key.id)
            audit(user.tenant, user.id, 'integration:' + kind + '-revoked', key.id)
          }
          if (action.startsWith('revoke-')) break
          const secret = randomBytes(32).toString('hex')
          const keyId = add(user.tenant, kind, kind === 'quotation-key' ? 'Quotation Studio integration' : kind === 'compliance-key' ? 'Compliance integration' : 'Accounting integration', 'Active', { digest: hash(secret) })
          audit(user.tenant, user.id, 'integration:' + kind + '-issued', keyId)
          return { key: user.tenant + '.' + keyId + '.' + secret }
        }
        case 'save-custom-role': return { id: saveCustomRole(user, id, body) }
        case 'assign-account-role': assignAccountRole(user, id, body.role); break
        case 'invite': {
          const account = provision(user, body, true)
          return { token: issueAccountLink(account, 'invite') }
        }
        case 'reissue-invite': {
          requireThat(user.role === 'owner', 'Permission denied.', 403)
          requireThat(db.prepare(`SELECT 1 FROM accounts a LEFT JOIN workspace_links l ON l.account=a.id
            WHERE a.tenant=? AND a.id=? AND a.active=1 AND a.password='' AND a.role<>'owner' AND COALESCE(l.accepted,0)=0`).get(user.tenant, id), 'Invitation unavailable.', 404)
          audit(user.tenant, user.id, 'account:reissue-invitation', id)
          return { token: issueAccountLink(id, 'invite') }
        }
        case 'mfa-start':
        case 'mfa-confirm':
        case 'mfa-disable': {
          requireThat(!user.demo, 'Authenticator setup requires a registered account.')
          const identity = identityFor(user.id)
          const account = db.prepare('SELECT password FROM accounts WHERE id=?').get(identity) as { password: string }
          requireThat(typeof body.password === 'string' && body.password.length <= 128 && matches(body.password, account.password), 'The current password is incorrect.', 401)
          const factor = db.prepare('SELECT secret,enabled,last_step FROM second_factors WHERE account=?').get(identity) as { secret: string; enabled: number; last_step: number } | undefined
          if (action === 'mfa-start') {
            requireThat(!factor?.enabled, 'An authenticator is already enabled.')
            const secret = newTotpSecret()
            db.prepare('INSERT INTO second_factors VALUES(?,?,0,-1) ON CONFLICT(account) DO UPDATE SET secret=excluded.secret, enabled=0, last_step=-1').run(identity, secret)
            return { secret }
          }
          if (action === 'mfa-confirm') {
            requireThat(factor && !factor.enabled, 'Start authenticator setup first.')
            const step = verifyTotp(factor.secret, body.code, -1)
            requireThat(step !== null, 'Enter a valid authenticator code.', 401)
            db.prepare('UPDATE second_factors SET enabled=1,last_step=? WHERE account=?').run(step, identity)
          } else {
            requireThat(factor?.enabled && useSecondFactor(identity, body.code), 'Enter a valid, unused authenticator code.', 401)
            db.prepare('DELETE FROM second_factors WHERE account=?').run(identity)
          }
          clearIdentitySessions(identity, hash(req.cookies.get(cookie)?.value ?? ''))
          audit(user.tenant, user.id, action, user.id)
          break
        }
        case 'provision': provision(user, body); break
        case 'revoke':
          requireThat(user.role === 'owner', 'Permission denied.', 403)
          requireThat(db.prepare("UPDATE accounts SET active=0 WHERE tenant=? AND id=? AND role<>'owner' AND active=1").run(user.tenant, id).changes, 'Account unavailable.', 404)
          db.prepare('DELETE FROM sessions WHERE account=?').run(id)
          audit(user.tenant, user.id, 'account:revoke', id)
          break
        default: throw new Rejected('Unknown action.')
      }
      return { ok: true }
    })
    return json(result)
  } catch (error) { return errorResponse(error) }
}
