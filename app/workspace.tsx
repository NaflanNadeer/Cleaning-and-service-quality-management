'use client'

import PurchaseLineInputs from './purchase-lines'
import { lineQuantities, purchaseLines, receiptLines, supplierCreditTotal, supplierRefundBalance, supplierRefunds } from '../lib/purchasing'
import { operationalReportLabels, operationalReportStatuses, type OperationalReport } from '../lib/operational-reports'
import { customStatuses, customWritable, delegatedRoles, rolePermissions, type WorkspacePermissions } from '../lib/roles'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Activity, ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUpRight, Bell, Building2, CalendarDays, CalendarRange, ChartNoAxesCombined, Check, ChevronDown, CircleCheck, ClipboardCheck, ClipboardList, Clock3, FileCheck2, GraduationCap, LayoutGrid, LogOut, MapPin, Menu, Package, Plus, QrCode, Search, Settings, Shield, Sparkles, TriangleAlert, UsersRound, Wallet, Wrench, X, MessageSquare, ListChecks, LocateFixed, Layers3 } from 'lucide-react'
import QrScanner from './qr-scanner'
import { insightModes } from '../lib/insight-modes'
import { deleteVault } from '../lib/field-vault'
import { clearCompletions, pendingCompletions, queueCompletion, removeCompletion } from '../lib/offline'
import { contractMetrics, minorUnits as toMinor } from '../lib/contract-metrics'
import { translate, translateNotification, type Locale } from '../lib/locale'
import ChecklistInputs from './checklist-inputs'
import ChecklistDraft from './checklist-draft'
import PushControls from './push-controls'
import RequestTriage from './request-triage'
import InspectionSummary from './inspection-summary'
import { failedInspectionCriteria } from '../lib/quality-analysis'
import { checklistAnswers, checklistFields } from '../lib/checklists'
import { inspectionCriteria, modules, sections, qatarDate, type Entry } from '../lib/catalog'

const icons = { overview: LayoutGrid, work: ClipboardList, sites: Building2, customers: UsersRound, workforce: UsersRound, shifts: CalendarDays, contracts: FileCheck2, services: ClipboardList, checklists: ListChecks, schedules: CalendarRange, inspections: ClipboardCheck, corrections: LocateFixed, requests: MessageSquare, inventory: Package, assets: Wrench, safety: Shield, training: GraduationCap, costs: Wallet, reports: ChartNoAxesCombined, 'service-reports': FileCheck2, intelligence: Sparkles, settings: Settings }
type Snapshot = {
  pushKey?: string
  whatsapp?: { connected: boolean }
  announcement?: { message: string; published: string } | null
  supportTickets?: { id: string; subject: string; message: string; created: string; reply: string | null; resolved: string | null }[]
  user: { id: string; mfa: boolean; name: string; role: string; email: string; demo: boolean }
  workspaces: { id: string; name: string; role: string }[]
  entries: Entry[]
  accounts: { id: string; email: string; role: string; active: number; pending: number; assignable: boolean }[]
  permissions?: WorkspacePermissions
  operationalReports?: OperationalReport[]
  accountingIntegration?: boolean
  complianceIntegration?: boolean
  quotationIntegration?: boolean
  xeroIntegration?: { reconciliation?: ReturnType<typeof import('../lib/xero-sync').reconcileXeroBills>; connected: boolean; writeDrafts: boolean; exports: { invoice: string; status: string; externalId?: string }[]; bills: Entry[] }
  googleLinked?: boolean
  microsoftLinked?: boolean
  events: { action: string; entry: string; at: string }[]
  notifications: { id: string; message: string; created: string; read: number }[]
  billing?: { checkout: boolean; automatic: boolean; invoices: { id: string; plan: string; amount: number; period: string; paid: string | null; tax: number; automaticStatus: string | null }[] }
  notificationSettings?: { enabled: boolean; email: boolean; quietStart: number; quietEnd: number }
  aiPolish?: boolean
  scopedSite?: string
  subscription?: { plan: string; monthlyQar: number; sites: number; employees: number; trial: boolean; trialEnd: number | null; intelligence: boolean; customerReports: boolean }
}
function XeroSettings({ state, locale, busy, run }: { state: NonNullable<Snapshot['xeroIntegration']>; locale: Locale;
  busy: boolean; run: (payload: Payload, done?: (result: Record<string, unknown>) => void, message?: string) => Promise<void> }) {
  const t = (text: string) => translate(locale, text)
  const [month, setMonth] = useState(qatarDate().slice(0, 7))
  const [page, setPage] = useState<number | null>(1)
  const [syncCount, setSyncCount] = useState<number>()
  return <section className="panel operator-form">
    <h2>{t('Xero supplier bills')}</h2>
    {state.connected ? <>
      <form className="form" onSubmit={event => {
        event.preventDefault()
        void run({ action: 'sync-xero-bills', month, page: page ?? 1 }, result => {
          setSyncCount(Number(result.count))
          setPage(typeof result.nextPage === 'number' ? result.nextPage : null)
        }, '')
      }}>
        <label>{t('Month')}<input type="month" value={month} onChange={event => { setMonth(event.target.value); setPage(1); setSyncCount(undefined) }} required /></label>
        <button className="button primary" disabled={busy}>{t(page !== null && page > 1 ? 'Sync next page' : 'Sync supplier bills')}</button>
      </form>
      {syncCount !== undefined && <p role="status">{t('Bills received')} · {syncCount}</p>}
      <button className="button secondary" disabled={busy} onClick={() => {
        if (window.confirm(t('Disconnect this Xero organization?'))) void run({ action: 'disconnect-xero' })
      }}>{t('Disconnect Xero')}</button>
      {!!state.reconciliation?.length && <div className="table-scroll"><table>
        <caption>{t('Xero reconciliation of exported bills')}</caption>
        <thead><tr>{['Reference', 'SiteOps total', 'Xero total', 'SiteOps balance due', 'Xero balance due', 'Reconciliation'].map(label => <th key={label}>{t(label)}</th>)}</tr></thead>
        <tbody>{state.reconciliation.map(bill => <tr key={bill.invoice}>
          <td><bdi>{bill.reference}</bdi><br />{formatDate(bill.date, locale)}</td>
          <td>{formatCurrency(bill.total / 100, locale)}</td>
          <td>{bill.remoteTotal === null ? '—' : formatCurrency(bill.remoteTotal / 100, locale)}</td>
          <td>{formatCurrency(bill.localDue / 100, locale)}</td>
          <td>{bill.remoteDue === null ? '—' : formatCurrency(bill.remoteDue / 100, locale)}</td>
          <td>{bill.remoteStatus ? <>
            <span>{t(bill.remoteStatus)}</span><br />
            {bill.differences.length ? bill.differences.map(t).join(' · ') : t('Compared fields agree')}
            {bill.syncedAt && <><br /><time dateTime={bill.syncedAt}>{formatDate(bill.syncedAt, locale)}</time></>}
          </> : t('Awaiting Xero sync')}<br />
          <button type="button" className="button secondary" disabled={busy} onClick={() =>
            void run({ action: 'refresh-xero-bill', id: bill.invoice }, undefined, t('Xero bill refreshed.'))
          }>{t('Refresh Xero bill')}</button></td>
        </tr>)}</tbody>
      </table></div>}
      {state.bills.length > 0 && <div className="table-scroll"><table><caption>{t('Recent synchronized bills')}</caption><thead><tr>
        {['Reference', 'Date', 'Status', 'Amount', 'Balance due'].map(label => <th key={label}>{t(label)}</th>)}
      </tr></thead><tbody>{state.bills.map(bill => <tr key={bill.id}>
        <td>{bill.data.reference}</td><td>{formatDate(bill.data.date, locale)}</td><td>{t(bill.status)}</td>
        <td>{formatCurrency(Number(bill.data.amountMinor) / 100, locale)}</td><td>{formatCurrency(Number(bill.data.dueMinor) / 100, locale)}</td>
      </tr>)}</tbody></table></div>}
    </> : <form className="form" onSubmit={event => {
      event.preventDefault()
      const form = event.currentTarget
      void run({ action: 'connect-xero', ...formValues(form) }, () => { form.reset(); setPage(1); setSyncCount(undefined) })
    }}>
      <p>{t('Connect a Xero Custom Connection to read QAR supplier bills.')}</p>
      <label>{t('Client ID')}<input name="clientId" autoComplete="off" maxLength={128} required /></label>
      <label>{t('Client secret')}<input name="clientSecret" type="password" autoComplete="new-password" maxLength={256} required /></label>
      <label className="check-label"><input name="writeDrafts" type="checkbox" />{t('Allow export of draft supplier bills')}</label>
      <button className="button primary" disabled={busy}>{t('Connect Xero')}</button>
    </form>}
  </section>
}
function XeroDraftBill({ row, state, locale, busy, run }: { row: Entry; state: NonNullable<Snapshot['xeroIntegration']>;
  locale: Locale; busy: boolean; run: (payload: Payload, done?: (result: Record<string, unknown>) => void, message?: string) => Promise<void> }) {
  const t = (text: string) => translate(locale, text)
  const previous = state.exports.find(item => item.invoice === row.id)
  if (previous?.status === 'Sent') return <p>{t('Xero invoice ID')} · <bdi>{previous.externalId}</bdi></p>
  if (previous?.status === 'Pending') return <form className="form" onSubmit={event => {
    event.preventDefault()
    void run({ action: 'confirm-xero-draft-bill', id: row.id, ...formValues(event.currentTarget) })
  }}>
    <p>{t('The export is pending. Look up the draft in Xero before confirming it here.')}</p>
    <label>{t('Xero invoice ID')}<input name="xeroId" required maxLength={36} /></label>
    <button className="button secondary" disabled={busy}>{t('Confirm Xero draft')}</button>
  </form>
  if (!state.writeDrafts || row.status !== 'Matched') return null
  return <form className="form" onSubmit={event => {
    event.preventDefault()
    if (!window.confirm(t('Create this draft supplier bill in Xero?'))) return
    void run({ action: 'send-xero-draft-bill', id: row.id, ...formValues(event.currentTarget) })
  }}>
    <h3>{t('Export a draft supplier bill')}</h3>
    <label>{t('Xero contact ID')}<input name="contact" required maxLength={36} /></label>
    <label>{t('Xero expense account code')}<input name="account" required maxLength={20} /></label>
    <button className="button secondary" disabled={busy}>{t('Create Xero draft')}</button>
  </form>
}
type Forecast = ReturnType<typeof import('../lib/contract-forecast').forecastContracts>
function ContractForecast({ locale, account }: { locale: Locale; account: string }) {
  const [result, setResult] = useState<{ account: string; data?: Forecast }>()
  const t = (text: string) => translate(locale, text)
  useEffect(() => {
    const controller = new AbortController()
    void fetch(endpoint + '?contract-report=forecast', { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('Report unavailable.')
        setResult({ account, data: await response.json() })
      }).catch(() => { if (!controller.signal.aborted) setResult({ account }) })
    return () => controller.abort()
  }, [account])
  const current = result?.account === account ? result : undefined
  const currency = (value: number) => formatCurrency(value / 100, locale)
  const percent = new Intl.NumberFormat(locale === 'ar' ? 'ar-QA' : 'en-QA', { style: 'percent', maximumFractionDigits: 1 })
  return <section className="panel table-panel">
    <div className="panel-heading"><div><h2>{t('Three-month contract forecast')}</h2>
      <p>{t('Revenue follows active contract dates. Estimated costs use recorded costs per covered day from up to three completed months.')}</p>
      <p>{t('The historical range uses the lowest and highest monthly cost rates when two or more months have recorded costs.')}</p></div></div>
    {!current ? <p role="status">{t('Loading report…')}</p> : !current.data ? <p role="alert">{t('Report unavailable.')}</p> :
      !current.data.contracts.length ? <p>{t('No contracts cover the forecast period.')}</p> : <div className="table-scroll"><table>
        <thead><tr>{['Contract', 'Month', 'Scheduled revenue', 'Estimated costs', 'Historical cost range', 'Estimated contribution', 'Months with cost data'].map(label => <th key={label}>{t(label)}</th>)}</tr></thead>
        <tbody>{current.data.contracts.flatMap(contract => contract.periods.filter(period => period.coveredDays > 0).map(period =>
          <tr key={contract.id + period.month}><td>{contract.title}</td><td>{period.month}</td><td>{currency(period.revenue)}</td>
            <td>{period.costs === null ? t('Insufficient cost data') : currency(period.costs)}</td>
            <td>{period.costRange ? currency(period.costRange.low) + ' – ' + currency(period.costRange.high) : '—'}</td>
            <td>{period.contribution === null ? '—' : currency(period.contribution)}</td><td>{contract.observedMonths}</td></tr>
        ))}</tbody>
      </table></div>}
    {current?.data?.validationPeriods.some(period => period.rows.length > 0) && <><div className="panel-heading"><div>
      <h3>{t('Forecast checks for completed months')}</h3>
      <p>{t('The estimate uses costs entered before the comparison month. The comparison reflects the contract dates and ledger currently on file.')}</p>
    </div></div>{current.data.validationPeriods.filter(period => period.rows.length > 0).map(period => <div key={period.month} className="table-scroll"><table>
      <caption>{period.month} · {t('Contracts compared')}: {period.compared}/{period.rows.length} · {t('Mean absolute error')}: {period.meanAbsoluteError === null ? '—' : currency(period.meanAbsoluteError)}
        {' · '}{t('Mean signed error')}: {period.meanSignedError == null ? '—' : currency(period.meanSignedError)}
        {' · '}{t('Weighted absolute error')}: {period.weightedAbsoluteError == null ? '—' : percent.format(period.weightedAbsoluteError)}
      </caption>
      <thead><tr>{['Contract', 'Estimated costs', 'Recorded costs', 'Estimate minus recorded costs'].map(label => <th key={label}>{t(label)}</th>)}</tr></thead>
      <tbody>{period.rows.map(row => <tr key={row.id}>
        <td>{row.title}</td><td>{row.estimate === null ? t('Insufficient cost data') : currency(row.estimate)}</td>
        <td>{row.recorded === null ? t('Insufficient cost data') : currency(row.recorded)}</td>
        <td>{row.estimate === null || row.recorded === null ? '—' : currency(row.estimate - row.recorded)}</td>
      </tr>)}</tbody>
    </table></div>)}</>}
  </section>
}
type ContractDriver = {
  id: string; title: string; margin: number | null; priorMargin: number | null; materialsBudget: number | null
  materialsCost: number; overtimeMinutes: number; overtimeShifts: number; unplannedVisits: number
}
function ContractDrivers({ month, locale, account }: { month: string; locale: Locale; account: string }) {
  const [result, setResult] = useState<{ month: string; account: string; rows?: ContractDriver[] }>()
  const t = (text: string) => translate(locale, text)
  const currency = (amount: number) => formatCurrency(amount / 100, locale)
  useEffect(() => {
    const controller = new AbortController()
    void fetch(endpoint + '?contract-report=drivers&month=' + encodeURIComponent(month), { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('Report unavailable.')
        const body = await response.json()
        setResult({ month, account, rows: body.contracts })
      }).catch(() => { if (!controller.signal.aborted) setResult({ month, account }) })
    return () => controller.abort()
  }, [month, account])
  const current = result?.month === month && result.account === account ? result : undefined
  return <section className="panel table-panel">
    <div className="panel-heading"><div><h2>{t('Contract cost and margin signals')}</h2>
      <p>{t('Compare margins with the previous month. Overtime and unplanned visits use records linked to a contract.')}</p></div></div>
    {!current ? <p role="status">{t('Loading report…')}</p> : !current.rows ? <p role="alert">{t('Report unavailable.')}</p> :
      !current.rows.length ? <p>{t('No contracts cover this month.')}</p> : <div className="table-scroll"><table>
        <thead><tr>{['Contract', 'Materials cost and budget', 'Overtime', 'Unplanned visits', 'Margin change'].map(label => <th key={label}>{t(label)}</th>)}</tr></thead>
        <tbody>{current.rows.map(row => {
          const marginChange = row.margin === null || row.priorMargin === null ? null : row.margin - row.priorMargin
          return <tr key={row.id}><td>{row.title}</td><td>{currency(row.materialsCost)}{row.materialsBudget === null ? ' · ' + t('No materials budget') :
            ' / ' + currency(row.materialsBudget) + (row.materialsCost > row.materialsBudget ? ' · ' + t('Over budget') : '')}</td>
            <td>{row.overtimeMinutes} {t('min')} · {row.overtimeShifts} {t('shifts')}{row.overtimeShifts > 1 ? ' · ' + t('Repeated overtime') : ''}</td>
            <td>{row.unplannedVisits}</td><td>{marginChange === null ? '—' : marginChange.toFixed(1) + ' ' + t('percentage points')}
              {marginChange !== null && marginChange < 0 ? ' · ' + t('Declining margin') : ''}</td></tr>
        })}</tbody>
      </table></div>}
  </section>
}
function OperationalExportForm({ reports, today, locale, sites, customers }: {
  reports: OperationalReport[]; today: string; locale: Locale; sites: Entry[]; customers: Entry[]
}) {
  const [selectedReport, setSelectedReport] = useState<OperationalReport>(reports[0])
  const report = reports.includes(selectedReport) ? selectedReport : reports[0]
  const [preview, setPreview] = useState<{ report: OperationalReport; from: string; through: string; values: (string | number)[][] }>()
  const [previewError, setPreviewError] = useState('')
  const [previewBusy, setPreviewBusy] = useState(false)
  const t = (value: string) => translate(locale, value)
  const firstDay = new Date(Date.parse(today) - 29 * 86_400_000).toISOString().slice(0, 10)
  async function loadPreview(form: HTMLFormElement) {
    if (!form.reportValidity()) return
    const params = new URLSearchParams()
    for (const [key, value] of new FormData(form)) params.set(key, String(value))
    params.set('format', 'preview')
    setPreviewBusy(true)
    setPreview(undefined)
    setPreviewError('')
    try {
      const response = await fetch(endpoint + '?' + params, { cache: 'no-store' })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error)
      setPreview(result)
    } catch {
      setPreviewError('The report preview could not be loaded.')
    } finally {
      setPreviewBusy(false)
    }
  }
  return <><form className="form operational-export-controls" method="get" action={endpoint}>
    <input type="hidden" name="language" value={locale} />
    <label>{t('Report')}<select name="operational-report" required value={report} onChange={event => setSelectedReport(event.target.value as OperationalReport)}>{reports.map(report => <option key={report} value={report}>{t(operationalReportLabels[report])}</option>)}</select></label>
    <label>{t('From')}<input name="from" type="date" required defaultValue={firstDay} /></label>
    <label>{t('Through')}<input name="through" type="date" required defaultValue={today} /></label>
    <label>{t('Location')}<select name="site"><option value="">{t('All locations')}</option>{sites.map(site => <option key={site.id} value={site.id}>{site.title}</option>)}</select></label>
    {customers.length > 0 && <label>{t('Customer')}<select name="customer"><option value="">{t('All customers')}</option>{customers.map(customer => <option key={customer.id} value={customer.id}>{customer.title}</option>)}</select></label>}
    <label>{t('Status')}<select key={report} name="status"><option value="">{t('All statuses')}</option>{operationalReportStatuses(report).map(status => <option key={status} value={status}>{t(status)}</option>)}</select></label>
    <div className="heading-actions">
      <button className="button primary"><ArrowDownToLine size={17} />{t('Download CSV')}</button>
      <button className="button secondary" name="format" value="pdf">{t('Download PDF')}</button>
      <button className="button secondary" name="format" value="bilingual-pdf">{t('Bilingual PDF')}</button>
      <button type="button" className="button secondary" disabled={previewBusy} onClick={event => {
        if (event.currentTarget.form) void loadPreview(event.currentTarget.form)
      }}>{t('Preview report')}</button>
    </div>
    {previewError && <p role="alert">{t(previewError)}</p>}
  </form>
  {preview && <section className="operational-preview">
    <div className="panel-heading">
      <div><h2>{t(operationalReportLabels[preview.report])}</h2><p>{formatDate(preview.from, locale)} – {formatDate(preview.through, locale)}</p></div>
      <div className="heading-actions"><button type="button" className="button secondary" onClick={() => window.print()}>{t('Print report')}</button></div>
    </div>
    <div className="table-scroll"><table>
      <thead><tr>{preview.values[0].map(column => <th key={column}>{t(String(column))}</th>)}</tr></thead>
      <tbody>{preview.values.slice(1).map((row, index) => <tr key={index}>{row.map((cell, position) => <td key={position}>{cell}</td>)}</tr>)}</tbody>
    </table></div>
    {preview.values.length === 1 && <p className="empty">{t('No records found')}</p>}
  </section>}</>
}

function CustomRoleForm({ role, busy, onSave, locale }: { role?: Entry; busy: boolean; locale: Locale; onSave: (fields: Record<string, unknown>) => void }) {
  const t = (text: string) => translate(locale, text)
  const [readable, setReadable] = useState<string[]>(role ? JSON.parse(role.data.readable) : [])
  const writable: string[] = role ? JSON.parse(role.data.writable) : []
  const statuses: string[] = role ? JSON.parse(role.data.statuses) : []
  return <form className="form" onSubmit={event => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    onSave({ ...Object.fromEntries(form), readable: form.getAll('readable'), writable: form.getAll('writable'), statuses: form.getAll('statuses') })
  }}>
    <label>{t('Role name')}<input name="title" required maxLength={80} defaultValue={role?.title} /></label>
    <label>{t('Status')}<select name="status" defaultValue={role?.status ?? 'Active'}><option value="Active">{t('Active')}</option><option value="Archived">{t('Archived')}</option></select></label>
    <div className="table-scroll"><table><thead><tr><th>{t('Module')}</th><th>{t('View')}</th><th>{t('Create')}</th><th>{t('Change status')}</th></tr></thead>
      <tbody>{Object.entries(modules).filter(([kind]) => kind !== 'field-reviews').map(([kind, module]) => <tr key={kind}>
        <td>{t(module.label)}</td>
        <td><input aria-label={t('View') + ' ' + t(module.label)} name="readable" type="checkbox" value={kind} checked={readable.includes(kind)}
          onChange={event => setReadable(event.target.checked ? [...readable, kind] : readable.filter(item => item !== kind))} /></td>
        <td>{customWritable.includes(kind) && <input aria-label={t('Create') + ' ' + t(module.label)} name="writable" type="checkbox" value={kind}
          defaultChecked={writable.includes(kind)} disabled={!readable.includes(kind)} />}</td>
        <td>{customStatuses.includes(kind) && <input aria-label={t('Change status for') + ' ' + t(module.label)} name="statuses" type="checkbox" value={kind}
          defaultChecked={statuses.includes(kind)} disabled={!readable.includes(kind)} />}</td>
      </tr>)}</tbody></table></div>
    <button className="button primary" disabled={busy || !readable.length}>{t('Save custom role')}</button>
  </form>
}

type Insight = {
  asOf: string
  summary: string
  generated: boolean
  matching: number
  coverage?: ReturnType<typeof import('../lib/staffing-coverage').staffingCoverage>
  feedback?: ReturnType<typeof import('../lib/quality-analysis').feedbackRatings>
  findings?: ReturnType<typeof import('../lib/quality-analysis').recurringFindings>
  supply?: ReturnType<typeof import('../lib/supply-forecast').supplyForecast>
  sites: { location: string; scheduled: number; completed: number; overdue: number; failures: number; corrections: number; urgent: number; lowStock: number }[]
}
type Payload = Record<string, unknown> | FormData
const endpoint = '/api/siteops'
const formValues = (form: HTMLFormElement) => Object.fromEntries(new FormData(form))
const label = (key: string) => modules[key]?.label ?? ({ overview: 'Overview', reports: 'Reports', 'operational-reports': 'Operational exports', 'service-reports': 'Service reports', intelligence: 'Operations intelligence', settings: 'Settings' }[key] || key)
const formatDate = (date: string, locale: Locale) => new Intl.DateTimeFormat(locale === 'ar' ? 'ar-QA' : 'en-GB', { timeZone: 'Asia/Qatar', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(date))
const formatCurrency = (amount: number, locale: Locale) => new Intl.NumberFormat(locale === 'ar' ? 'ar-QA' : 'en-QA', { style: 'currency', currency: 'QAR' }).format(amount)
class ApiError extends Error {
  constructor(message: string, public status: number) { super(message) }
}
async function api(payload: Payload) {
  const response = await fetch(endpoint, { method: 'POST', ...(payload instanceof FormData ? { body: payload } : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }) })
  const result = await response.json()
  if (!response.ok) throw new ApiError(result.error, response.status)
  return result
}
function Brand() {
  return <div className="brand"><div className="brand-icon"><Layers3 size={22} strokeWidth={2.5} /></div><div><strong>SiteOps<span>.</span></strong><small>BY SAQRIH</small></div></div>
}
function Badge({ value, locale = 'en' }: { value: string; locale?: Locale }) {
  const tone = ['Completed', 'Passed', 'Active', 'Verified', 'In stock', 'Resolved', 'Published'].includes(value) ? 'green' : ['Failed', 'Low stock', 'Urgent', 'Absent'].includes(value) ? 'red' : ['In progress', 'In review', 'Ready for review', 'Under review'].includes(value) ? 'amber' : 'neutral'
  return <span className={'badge ' + tone}><i />{translate(locale, value)}</span>
}
export default function Workspace({ demoEnabled }: { demoEnabled: boolean }) {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [whatsappLink, setWhatsAppLink] = useState<{ account: string; url: string }>()
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [insight, setInsight] = useState<Insight>()
  const [translation, setTranslation] = useState<{ account: string; text: string }>()
  const [scopeDraft, setScopeDraft] = useState<{ account: string; text: string }>()
  const [notice, setNotice] = useState<string | { message: string; count: number }[]>('')
  const [page, setPage] = useState('overview')
  const [emailRecovery, setEmailRecovery] = useState(false)
  const [requestReset, setRequestReset] = useState(false)
  const [register, setRegister] = useState(false)
  const [mobile, setMobile] = useState(false)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [locale, setLocale] = useState<Locale>('en')
  const t = (text: string, values?: Record<string, string>) => translate(locale, text, values)
  const noticeText = typeof notice === 'string' ? t(notice) : notice
    .map(item => t(item.message, { count: String(item.count) }))
    .join(' ')
  const displayDate = (date: string) => formatDate(date, locale)
  const currency = (amount: number) => formatCurrency(amount, locale)
  const localLabel = (key: string) => t(label(key))
  function changeLocale() {
    const next = locale === 'en' ? 'ar' : 'en'
    setLocale(next)
    localStorage.setItem('siteops-locale', next)
  }
  useEffect(() => {
    if (localStorage.getItem('siteops-locale') === 'ar') setLocale('ar')
  }, [])
  useEffect(() => {
    document.documentElement.lang = locale
    document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr'
  }, [locale])
  const localeButton = <button className="button secondary locale-button" onClick={changeLocale} type="button" lang={locale === 'en' ? 'ar' : 'en'}>{locale === 'en' ? 'العربية' : 'English'}</button>
  const [accountLink, setAccountLink] = useState<{ token: string; purpose: string }>()
  const [invitation, setInvitation] = useState('')
  const [totpSecret, setTotpSecret] = useState('')
  const [needsCode, setNeedsCode] = useState(false)
  const [inspectionTemplate, setInspectionTemplate] = useState('')
  const [reinspection, setReinspection] = useState<Entry>()
  const [dialog, setDialog] = useState<string>()
  const [selected, setSelected] = useState<string>()
  const [period, setPeriod] = useState(7)
  const [selectionRole, setSelectionRole] = useState('employee')
  const [roleEditor, setRoleEditor] = useState<string>()
  const [newQr, setNewQr] = useState(0)
  const [googleSignIn, setGoogleSignIn] = useState(false)
  const [microsoftSignIn, setMicrosoftSignIn] = useState(false)
  const [externalVerify, setExternalVerify] = useState<'google' | 'microsoft'>()
  const [integrationKey, setIntegrationKey] = useState<{ account: string; kind: string; key: string }>()
  const [reportMonth, setReportMonth] = useState(qatarDate().slice(0, 7))
  const [siteFilter, setSiteFilter] = useState('')
  const [pendingIds, setPendingIds] = useState<string[]>([])
  const syncing = useRef(false)

  function apply(next: Snapshot) {
    setSnapshot(next)
    if (next.scopedSite) {
      setSiteFilter(next.scopedSite)
      setPage(next.user.role === 'customer' ? 'sites' : 'work')
    }
  }
  async function load(useLocation = true) {
    const location = useLocation && new URLSearchParams(window.location.search).get('location')
    const response = await fetch(endpoint + (location ? '?location=' + encodeURIComponent(location) : ''), { cache: 'no-store' })
    if (response.status === 401) { setSnapshot(undefined); return false }
    if (!response.ok) {
      if (location && response.status === 404) {
        setNotice((await response.json()).error)
        return load(false)
      }
      throw new Error('Unable to load your workspace.')
    }
    apply(await response.json())
    return true
  }
  useEffect(() => {
    let cancelled = false
    async function boot() {
      try {
        const query = new URLSearchParams(window.location.search)
        const external = query.get('external')
        if (external) {
          const provider = query.get('external-provider') === 'microsoft' ? 'microsoft' : 'google'
          const label = provider === 'microsoft' ? 'Microsoft' : 'Google'
          setExternalVerify(external === 'verify' ? provider : undefined)
          if (external === 'failed') setError(label + ' sign-in failed. Link ' + label + ' from your profile first.')
          if (external === 'linked') setNotice(label + ' account linked.')
          window.history.replaceState({}, '', '/')
        }
        const billingReturn = new URLSearchParams(window.location.search).get('billing')
        if (billingReturn === 'submitted' || billingReturn === 'cancelled' || billingReturn === 'setup-submitted') {
          setPage('settings')
          setNotice(billingReturn === 'setup-submitted' ? 'Stripe is confirming automatic payment setup.' : billingReturn === 'submitted' ? 'Checkout submitted. Payment status updates after provider confirmation.' : 'Checkout cancelled.')
        }
        const fragment = new URLSearchParams(window.location.hash.slice(1))
        for (const purpose of ['invite', 'reset']) {
          const token = fragment.get(purpose)
          if (token) {
            setAccountLink({ token, purpose })
            window.history.replaceState({}, '', window.location.pathname + window.location.search)
            return
          }
        }
        const signedIn = await load()
        if (!signedIn && !cancelled) {
          const response = await fetch(endpoint + '?capabilities', { cache: 'no-store' })
          if (response.ok && !cancelled) {
            const capabilities = await response.json()
            setEmailRecovery(!!capabilities.recoveryEmail)
            setGoogleSignIn(!!capabilities.googleSignIn)
            setMicrosoftSignIn(!!capabilities.microsoftSignIn)
          }
        }
        if (!signedIn && !cancelled && demoEnabled && new URLSearchParams(window.location.search).get('demo') === '1') {
          window.history.replaceState({}, '', '/')
          await api({ action: 'demo' })
          await load()
        }
      } catch (failure) { if (!cancelled) setError((failure as Error).message) }
      finally { if (!cancelled) setLoading(false) }
    }
    void boot()
    return () => { cancelled = true }
    // The URL and session are read when the workspace first opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demoEnabled])
  const accountId = snapshot?.user.id
  useEffect(() => {
    if (!accountId || typeof indexedDB === 'undefined') return
    const account = accountId
    let cancelled = false
    async function sync() {
      if (syncing.current) return
      syncing.current = true
      try {
        const records = await pendingCompletions(account)
        if (cancelled) return
        setPendingIds(records.map(record => record.id))
        if (!navigator.onLine || !records.length) return
        let sent = 0
        let rejected = 0
        for (const record of records) {
          if (cancelled) return
          try {
            await api({ action: 'status', status: 'Completed', id: record.id, account, answers: record.answers })
            await removeCompletion(record.key)
            sent++
          } catch (error) {
            if (!(error instanceof ApiError) || ![400, 403, 404].includes(error.status)) break
            await removeCompletion(record.key)
            rejected++
          }
        }
        if (cancelled) return
        setPendingIds((await pendingCompletions(account)).map(record => record.id))
        if (sent || rejected) {
          await load()
          setNotice([
            { message: '{count} offline completion(s) synced.', count: sent },
            { message: '{count} completion(s) were rejected. Review the affected work orders.', count: rejected },
          ].filter(item => item.count > 0))
        }
      } catch {
        if (!cancelled) setNotice('Offline completions could not be loaded from this device.')
      } finally { syncing.current = false }
    }
    void sync()
    window.addEventListener('online', sync)
    return () => { cancelled = true; window.removeEventListener('online', sync) }
    // Each replay is bound to the account that originally queued it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId])

  async function run(payload: Payload, done?: (result: Record<string, unknown>) => void, message = 'Changes saved.') {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (accountId && payload instanceof FormData) payload.set('expectedWorkspace', accountId)
      const scoped = accountId && !(payload instanceof FormData) ? { ...payload, expectedWorkspace: accountId } : payload
      const result = await api(scoped)
      if (!(payload instanceof FormData) && payload.action === 'logout') {
        if (accountId) {
          try { await Promise.all((snapshot?.workspaces ?? []).map(async workspace => {
            await clearCompletions(workspace.id)
            await deleteVault(workspace.id)
          })) } catch { /* Storage may be disabled. */ }
        }
        setPendingIds([])
        setSnapshot(undefined)
        setDialog(undefined)
        setSelected(undefined)
        navigate('overview')
      } else await load()
      done?.(result)
      if (message) setNotice(message)
    } catch (failure) {
      if (!(payload instanceof FormData) && payload.action === 'status' && payload.status === 'Completed' && payload.account === accountId && accountId && typeof payload.id === 'string' && Array.isArray(payload.answers) && failure instanceof TypeError && !navigator.onLine) {
        try {
          await queueCompletion(accountId, payload.id, payload.answers)
          setPendingIds(items => [...new Set([...items, payload.id as string])])
          setNotice('Completion saved on this device. It will sync when you reconnect.')
        } catch { setError('Could not save this completion offline. Keep this page open and try again when connected.') }
      } else {
        const message = (failure as Error).message
        if (!(payload instanceof FormData) && payload.action === 'login' && message.includes('authenticator code')) setNeedsCode(true)
        if (!(payload instanceof FormData) && payload.action === 'send-xero-draft-bill') {
          try { await load(false) } catch { /* Keep the export error visible if the workspace cannot refresh. */ }
        }
        setError(message)
      }
    } finally { setBusy(false) }
  }
  function navigate(key: string) {
    setPage(key)
    setInsight(undefined)
    setSearch('')
    setStatus('')
    setSiteFilter('')
    setSelected(undefined)
    setMobile(false)
    setError('')
    setNotice('')
    window.scrollTo(0, 0)
  }
  function showInvitation(result: Record<string, unknown>) {
    const url = new URL('/', window.location.origin)
    url.hash = 'invite=' + result.token
    setInvitation(url.href)
    setDialog('invitation')
  }
  function open(key: string) {
    setTotpSecret('')
    setInspectionTemplate('')
    setReinspection(undefined)
    setError('')
    setNotice('')
    setDialog(key)
  }
  if (loading) return <div className="loading"><Brand /><p>{t('Loading workspace…')}</p></div>
  if (accountLink) return <div className="auth"><aside className="auth-story"><Brand /></aside><main className="auth-main"><div className="auth-card">
    <h1>{accountLink.purpose === 'invite' ? 'Accept your invitation' : 'Reset your password'}</h1>
    <form className="form" onSubmit={event => {
      event.preventDefault()
      void run({ action: 'redeem-link', ...accountLink, ...formValues(event.currentTarget) }, () => setAccountLink(undefined), accountLink.purpose === 'invite' ? 'Invitation accepted. Sign in to see your workspaces.' : 'Password saved. Sign in with your new password.')
    }}>{accountLink.purpose === 'invite' && <p>{t('Already registered? Leave the password blank to keep your existing sign-in. Set a password if this is your first workspace.')}</p>}<label>{t('New password')}<input name="password" required={accountLink.purpose === 'reset'} type="password" minLength={12} maxLength={128} autoComplete="new-password" /></label>
    {error && <div role="alert" className="alert">{t(error)}</div>}
    <button className="button primary" disabled={busy}>{accountLink.purpose === 'invite' ? 'Accept invitation' : 'Save password'}</button></form>
  </div></main></div>
  if (!snapshot && requestReset) return <div className="auth"><aside className="auth-story"><Brand /></aside><main className="auth-main"><div className="auth-card">
    <h1>{t('Reset your password')}</h1><form className="form" onSubmit={event => {
      event.preventDefault()
      void run({ action: 'request-reset', ...formValues(event.currentTarget) }, () => setRequestReset(false), 'If that email belongs to an account, a reset link will be sent.')
    }}><label>Email address<input name="email" type="email" required maxLength={254} autoComplete="email" /></label>{error && <div className="alert" role="alert">{t(error)}</div>}
    <button className="button primary" disabled={busy}>{t('Send reset link')}</button><button className="text-button" type="button" onClick={() => { setError(''); setRequestReset(false) }}>{t('Back to sign in')}</button></form>
  </div></main></div>
  if (externalVerify) return <main className="auth-main"><div className="auth-card">{localeButton}<h1>{t('Authenticator code')}</h1>
    {error && <div className="alert" role="alert">{t(error)}</div>}
    <form className="form" onSubmit={event => {
      event.preventDefault()
      void run({ action: 'finish-' + externalVerify + '-login', ...formValues(event.currentTarget) }, () => setExternalVerify(undefined), '')
    }}><label>{t('Authenticator code')}<input name="code" inputMode="numeric" pattern="[0-9]{6}" required /></label>
    <button className="button primary" disabled={busy}>{t('Sign in')}</button>
    <button type="button" className="button secondary" onClick={() => setExternalVerify(undefined)}>{t('Cancel')}</button></form>
  </div></main>
  if (!snapshot) return <div className="auth">
    <aside className="auth-story"><Brand /><div><span className="eyebrow">{t('CLEANING OPERATIONS SOFTWARE')}</span><h1>{t('Every service.')}<br /><em>{t('Verified.')}</em></h1><p>Plan work, verify service quality, and keep customers informed from one workspace.</p></div><span>Designed for Qatar · Asia/Qatar · QAR</span></aside>
    <main className="auth-main"><div className="auth-card">{localeButton}<a href="/field" className="button secondary locale-button">Offline assignments</a><h1>{t(register ? 'Create a workspace' : 'Welcome to SiteOps')}</h1><p>{t(register ? 'Set up your company’s operations workspace.' : 'Sign in to your cleaning operations workspace.')}</p>
      <form className="form" onSubmit={event => { event.preventDefault(); void run({ action: register ? 'register' : 'login', ...formValues(event.currentTarget) }, undefined, '') }}>
        {register && <label>{t('Company name')}<input name="name" required minLength={2} maxLength={100} autoComplete="organization" /></label>}
        <label>{t('Email address')}<input required type="email" name="email" autoComplete="email" maxLength={254} /></label>
        <label>{t('Password')}<input required type="password" name="password" minLength={register ? 12 : undefined} maxLength={128} autoComplete={register ? 'new-password' : 'current-password'} /></label>
        {!register && needsCode && <label>{t('Authenticator code')}<input name="code" inputMode="numeric" pattern="[0-9]{6}" required autoComplete="one-time-code" /></label>}
        {noticeText && <div className="notice" role="status">{noticeText}</div>}
        {error && <div className="alert" role="alert">{t(error)}</div>}
        <button className="button primary" disabled={busy}>{t(register ? 'Create workspace' : 'Sign in')} <ArrowRight size={17} /></button>
      </form>
      {googleSignIn && !register && <button className="button secondary" disabled={busy} onClick={() =>
        void run({ action: 'google-login' }, result => { window.location.assign(String(result.url)) }, '')
      }>{t('Continue with Google')}</button>}
      {microsoftSignIn && !register && <button className="button secondary" disabled={busy} onClick={() =>
        void run({ action: 'microsoft-login' }, result => { window.location.assign(String(result.url)) }, '')
      }>{t('Continue with Microsoft')}</button>}
      <button className="text-button" onClick={() => { setRegister(!register); setError('') }}>{t(register ? 'Already have an account? Sign in' : 'New to SiteOps? Create a workspace')}</button>
      {emailRecovery && !register && <button className="text-button" onClick={() => { setError(''); setNotice(''); setRequestReset(true) }}>{t('Forgot password?')}</button>}
      {demoEnabled && <button className="button secondary demo-button" disabled={busy} onClick={() => void run({ action: 'demo' }, undefined, '')}><Sparkles size={16} /> Explore demo workspace</button>}
    </div></main>
  </div>

  const { entries, user, accounts, events, notifications, subscription, billing, xeroIntegration } = snapshot
  const rows = (kind: string) => entries.filter(row => row.kind === kind)
  const named = (id: string) => entries.find(row => row.id === id)?.title ?? '—'
  const manager = user.role === 'owner' || user.role === 'manager'
  const supervisor = user.role === 'supervisor'
  const permissions = snapshot.permissions ?? rolePermissions(user.role)
  const customRoles = rows('custom-roles')
  const assignableRoles = customRoles.filter(item => item.status === 'Active')
  const roleName = (role: string) => customRoles.find(item => 'custom:' + item.id === role)?.title ??
    (role === user.role ? snapshot.permissions?.label : undefined) ?? t(rolePermissions(role)?.label ?? role)
  const inventoryManager = user.role === 'inventory-manager'
  const canReview = manager || supervisor || user.role === 'quality-officer'
  const canResolveRequests = manager || supervisor
  const canEditWork = manager || user.role === 'employee'
  const rolePages = manager ? undefined : permissions ? permissions.pages : supervisor ? ['overview', 'work', 'sites', 'workforce', 'field-reviews', 'inspection-templates', 'inspections', 'corrections', 'requests', 'safety-documents'] : user.role === 'customer' ? ['overview', 'sites', 'requests', 'service-reports'] : ['overview', 'work', 'sites', 'shifts', 'corrections', 'training', 'safety-documents', 'requests']
  const exports = snapshot.operationalReports ?? []
  const allowed = rolePages && (exports.length ? [...rolePages, 'operational-reports'] : rolePages)
  const current = allowed && !allowed.includes(page) ? 'overview' : page
  const module = modules[current]
  const work = rows('work')
  const today = qatarDate()
  const todayWork = work.filter(row => row.data.date === today)
  const completed = todayWork.filter(row => row.status === 'Completed').length
  const openActions = rows('corrections').filter(row => row.status !== 'Verified').length
  const inspections = rows('inspections')
  const average = inspections.length ? Math.round(inspections.reduce((sum, row) => sum + Number(row.data.score), 0) / inspections.length) : null
  const sites = rows('sites').filter(row => row.status === 'Active')
  const shown = rows(current).filter(row => (!siteFilter || (current === 'sites' ? row.id : row.data.site) === siteFilter) && (!status || row.status === status) && (!search || [row.title, row.status, ...Object.values(row.data).map(value => named(value) === '—' ? value : named(value))].join(' ').toLowerCase().includes(search.toLowerCase())))
  const record = entries.find(row => row.id === selected)
  const canCreate = (manager && !['stock-movement', 'purchase-receipts', 'purchase-returns', 'supplier-invoices', 'field-reviews'].includes(current)) || !!permissions?.writable.includes(current) || (supervisor && ['inspections', 'corrections', 'requests'].includes(current)) || (user.role === 'customer' && current === 'requests')

  function createForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const results = fields.getAll('criterion')
    const extraLines = fields.getAll('lineItem').map((item, index) => ({
      item, quantity: fields.getAll('lineQuantity')[index], unitCost: fields.getAll('lineUnitCost')[index],
    }))
    for (const key of ['lineItem','lineQuantity','lineUnitCost']) fields.delete(key)
    fields.delete('criterion')
    void run({ action: 'create', module: dialog, ...Object.fromEntries(fields), ...(dialog === 'purchase-orders' ? { lines: extraLines } : {}), ...(inspectionTemplate ? { results, template: inspectionTemplate } : {}), ...(reinspection ? { reinspection: reinspection.id, work: reinspection.data.work } : {}) }, result => {
      setDialog(undefined)
      if (typeof result.id === 'string') setSelected(result.id)
    })
  }
  function openRecord(row: Entry) {
    navigate(row.kind)
    setSelected(row.id)
  }
  function reportChart() {
    const days = Array.from({ length: period }, (_, index) => {
      const date = new Date(today + 'T00:00:00Z')
      date.setUTCDate(date.getUTCDate() + index - period + 1)
      const key = date.toISOString().slice(0, 10)
      const scheduled = work.filter(row => row.data.date === key)
      return { key, name: new Intl.DateTimeFormat(locale === 'ar' ? 'ar-QA' : 'en', { weekday: 'short', timeZone: 'UTC' }).format(date), total: scheduled.length, done: scheduled.filter(row => row.status === 'Completed').length }
    })
    const max = Math.max(4, ...days.map(day => day.total))
    return <div className="chart">
      <div className="chart-ticks">{[1, .75, .5, .25, 0].map(fraction => <span key={fraction}>{Math.round(max * fraction)}</span>)}</div>
      <div className="chart-grid">{[0, 1, 2, 3, 4].map(line => <i key={line} />)}</div>
      <div className="chart-columns">{days.map(day => <div className="chart-column" key={day.key} title={displayDate(day.key) + ' · ' + t('{done} of {total} completed', { done: String(day.done), total: String(day.total) })}><div className="chart-bars"><span style={{ height: day.total / max * 100 + '%' }} /><span style={{ height: day.done / max * 100 + '%' }} /></div><small>{period === 7 ? day.name : day.key.slice(-2)}</small></div>)}</div>
    </div>
  }
  function table(items: Entry[], overview = false) {
    return items.length ? <div className="table-scroll"><table><thead><tr><th>{t(overview ? 'Work order' : 'Name')}</th><th>{t('Location / details')}</th><th>{t('Status')}</th><th>{t(overview ? 'Due date' : 'Created')}</th><th aria-label={t('Open record')} /></tr></thead><tbody>
      {items.map(row => <tr key={row.id}><td><button className="table-name" onClick={() => openRecord(row)}><span className="row-icon">{overview ? <ClipboardList size={17} /> : <Layers3 size={16} />}</span>{row.title}</button></td><td>{row.data.site ? named(row.data.site) : row.data.customer ? named(row.data.customer) : row.data.kind || row.data.team || row.data.contact || '—'}</td><td><Badge locale={locale} value={pendingIds.includes(row.id) ? 'Pending sync' : row.status} /></td><td>{displayDate(overview ? row.data.date : row.created)}</td><td><button className="icon-button" aria-label={t('Open {record}', { record: row.title })} onClick={() => openRecord(row)}><ArrowUpRight size={16} /></button></td></tr>)}
    </tbody></table></div> : <div className="empty"><ClipboardList size={26} /><strong>{t('No records found')}</strong><span>{t(search || status ? 'Try a different search or filter.' : 'Records will appear here as they are added.')}</span></div>
  }
  const stats = [
    { name: 'Active locations', value: String(sites.length), hint: 'Across your workspace', icon: Building2, tone: 'mint', page: 'sites' },
    { name: 'Work orders today', value: String(todayWork.length), hint: completed + ' completed today', icon: ClipboardList, tone: 'lime', page: 'work' },
    { name: 'Quality score', value: average === null ? '—' : average + '%', hint: 'Average inspection score', icon: CircleCheck, tone: 'blue', page: 'inspections' },
    { name: 'Open corrections', value: String(openActions), hint: 'Awaiting resolution', icon: TriangleAlert, tone: 'sand', page: 'corrections' },
  ]
  function recordActions(row: Entry): ReactNode {
    if (manager && row.kind === 'shifts' && row.status === 'Checked out' && row.data.contract) {
      const allocated = entries.find(cost => cost.kind === 'costs' && cost.status !== 'Voided' && cost.data.sourceShift === row.id)
      if (allocated) return <button className="button secondary" onClick={() => openRecord(allocated)}>{t('View labour allocation')}</button>
      return <form className="form action-form" onSubmit={event => {
        event.preventDefault()
        const { hourlyRate } = formValues(event.currentTarget)
        void run({ action: 'allocate-shift-labour', id: row.id, hourlyRate })
      }}>
        <label>{t('Hourly labour rate (QAR)')}<input name="hourlyRate" inputMode="decimal" required maxLength={9} /></label>
        <button className="button secondary" disabled={busy}>{t('Allocate shift labour')}</button>
      </form>
    }
    if (row.kind === 'costs' && (row.data.supplierInvoice || row.data.sourceShift || row.data.overheadReference)) {
      if (row.status === 'Voided') return <p>{t('Void reason')} · {row.data.voidReason}</p>
      if (manager || user.role === 'finance-officer') return <form className="form action-form" onSubmit={event => {
        event.preventDefault()
        const { reason } = formValues(event.currentTarget)
        void run({ action: 'void-invoice-allocation', id: row.id, reason })
      }}>
        {row.data.overheadReference && <p>{t('Voiding this entry voids the entire shared overhead allocation.')}</p>}
        <label>{t('Void reason')}<input name="reason" required maxLength={250} /></label>
        <button className="button secondary" disabled={busy}>{t('Void allocation')}</button>
      </form>
    }
    const pending = pendingIds.includes(row.id)
    const refundBalance = row.kind === 'supplier-invoices' ? supplierRefundBalance(row, entries) : 0
    const orderInvoices = ['purchase-orders', 'purchase-receipts'].includes(row.kind)
      ? rows('supplier-invoices').filter(invoice => invoice.data.order === (row.kind === 'purchase-orders' ? row.id : row.data.order))
      : []
    const orderCredits = row.kind === 'purchase-orders' ? rows('purchase-returns').filter(item => item.data.order === row.id && item.data.invoice) : []
    const billed = lineQuantities(orderInvoices)
    const credited = lineQuantities(orderCredits)
    const slaResult = row.data.slaDueAt ? row.data.slaException ? 'Approved exception'
      : row.data.slaCompletedAt ? row.data.slaCompletedAt <= row.data.slaDueAt ? 'Met' : 'Breached'
      : row.data.slaDueAt < new Date().toISOString() ? 'Breached' : 'Pending' : ''
    const originalInspection = row.data.inspection ? entries.find(item => item.kind === 'inspections' && item.id === row.data.inspection) : undefined
    const needsReinspection = !!originalInspection?.data.template

    const next = pending || (!canEditWork && row.kind === 'work') || user.role === 'auditor' ? undefined : row.kind === 'work' ? { Open: 'In progress', 'In progress': 'Completed' }[row.status]
      : row.kind === 'shifts' ? { Scheduled: 'Checked in', 'Checked in': 'Checked out' }[row.status]
      : row.kind === 'corrections' ? { Open: 'Ready for review', 'Ready for review': canReview && !needsReinspection ? 'Verified' : undefined }[row.status]
      : row.kind === 'requests' && canResolveRequests ? { Open: 'In review', 'In review': 'Resolved', Assigned: 'In progress', 'In progress': 'Resolved', Resolved: 'Closed' }[row.status]
      : row.kind === 'requests' && user.role === 'employee' ? { Assigned: 'In progress', 'In progress': 'Resolved' }[row.status]
      : row.kind === 'training' && manager && row.status === 'Assigned' && row.data.passingScore === undefined ? 'Completed' : undefined
    const actionName = next ? ({ 'In progress': row.kind === 'requests' ? 'Start request' : 'Start work', Closed: 'Close request', Completed: row.kind === 'work' ? 'Complete work' : 'Mark completed', 'Checked in': 'Check in', 'Checked out': 'Check out', 'Ready for review': 'Submit for review', Verified: 'Verify correction', 'In review': 'Start review', Resolved: 'Resolve request' }[next] || next) : ''
    return <>
      {row.kind === 'inspections' && <InspectionSummary inspection={row} locale={locale} openRecord={openRecord}
        corrections={rows('corrections').filter(item => item.data.inspection === row.id || item.id === row.data.reinspection)} />}
      {row.kind === 'corrections' && row.status !== 'Verified' && <section className="action-form">
        <h3>{t('Corrective-action follow-up')}</h3>
        {originalInspection?.data.critical === 'Yes' && <p><strong>{t('Address the critical findings first and follow your site safety procedure.')}</strong></p>}
        <p>{t(row.status === 'Open' ? 'Record what was corrected and any work that remains before submitting for review.' : needsReinspection ? 'Arrange an independent reinspection to verify the correction.' : 'Review the recorded remediation before verifying.')}</p>
        {originalInspection && (failedInspectionCriteria(originalInspection) ?? []).map((item, index) =>
          <p key={index} dir="auto">{item.title}{item.level === 'critical' && <> · {t('Critical')}</>}</p>)}
      </section>}
      {row.kind === 'corrections' && row.data.remediation && <section className="action-form">
        <h3>{t('Remediation notes')}</h3><p dir="auto">{row.data.remediation}</p>
      </section>}
      {canReview && needsReinspection && row.status === 'Ready for review' && originalInspection?.data.inspector !== user.id && <button className="button primary" onClick={() => {
        setReinspection({ ...row, data: { ...row.data, work: originalInspection!.data.work } })
        setInspectionTemplate(originalInspection!.data.template)
        setDialog('inspections')
      }}>{t('Record independent reinspection')}</button>}
      {pending && <div className="notice" role="status"><Clock3 size={16} /> Completion pending sync</div>}
      {next && <form className="form action-form" onSubmit={event => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        void run({ action: 'status', id: row.id, status: next, account: user.id, answers: row.kind === 'work' && next === 'Completed' ? checklistAnswers(checklistFields(row.data.items), data) : [], resolution: data.get('resolution'), remediation: data.get('remediation') })
      }}>
                {row.kind === 'work' && next === 'Completed' && <ChecklistInputs key={row.id} fields={checklistFields(row.data.items)} evidence={{ before: !!row.data.before, after: !!row.data.after }} translate={t} />}
        {row.kind === 'corrections' && next === 'Ready for review' && <label>{t('Remediation notes')}<textarea name="remediation" maxLength={1000} defaultValue={row.data.remediation} /></label>}
        {next === 'Resolved' && <label>{t('Resolution')}<textarea required maxLength={1000} name="resolution" /></label>}
        <button className="button primary" disabled={busy}><Check size={16} />{t(actionName)}</button>
      </form>}
      {canReview && row.kind === 'corrections' && row.status === 'Ready for review' && <button className="button secondary" disabled={busy} onClick={() => void run({ action: 'status', id: row.id, status: 'Open' })}>{t('Reopen correction')}</button>}
      {manager && row.kind === 'shifts' && row.status === 'Scheduled' && <button className="button secondary" disabled={busy} onClick={() => void run({ action: 'status', id: row.id, status: 'Absent' })}>{t('Mark absent')}</button>}
      {((manager && ['customers','sites','workforce','services','closures','seasonal-hours','suppliers','inspection-templates','checklists','schedules','assets','safety'].includes(row.kind)) || (customStatuses.includes(row.kind) && permissions?.statuses.includes(row.kind))) && <label className="status-editor">{t('Change status')}<select value={row.status} disabled={busy} onChange={event => void run({ action: 'status', id: row.id, status: event.target.value })}>{modules[row.kind].states.map(value => <option key={value} value={value}>{t(value)}</option>)}</select></label>}
      {row.kind === 'work' && row.status === 'Completed' && row.data.answers && <div className="action-form"><h3>{t('Checklist responses')}</h3><dl className="record-data">{checklistFields(row.data.items).map((field, index) => {
        const value: unknown = JSON.parse(row.data.answers)[index]
        if (value === null) return null
        return <div key={index}><dt>{field.title}</dt><dd>{value === true ? 'Confirmed' : String(value ?? '')}</dd></div>
      })}</dl></div>}
      {manager && row.kind === 'contracts' && !row.data.supersededFrom && !entries.some(item => item.id === row.data.successor && item.data.amendment === 'true') && (row.status === 'Draft' || (row.status === 'Active' && !row.data.amendment)) && <label className="status-editor">Change status
        <select value={row.status} disabled={busy} onChange={event => void run({ action: 'status', id: row.id, status: event.target.value })}>
          {(row.status === 'Active' ? ['Active','Expired'] : row.data.previous ? ['Draft','Active','Cancelled'] : ['Draft','Active']).map(value => <option key={value} value={value}>{t(value)}</option>)}
        </select></label>}
      {row.kind === 'contracts' && (row.data.previous || row.data.supersededFrom) && <div className="action-form">
        <h3>Contract version {row.data.version || '1'}</h3>
        {row.data.supersededFrom && <p>Superseded from {displayDate(row.data.supersededFrom)}</p>}
        {row.data.automaticRenewal === 'true' && <p>{t(row.data.renewalActivation === 'Activate on effective date' ? 'Scheduled to activate on the effective date.' : 'Generated automatically for management review.')}</p>}
        {row.data.amendmentReason && <p>{row.data.amendmentReason}</p>}
        {row.data.previous && entries.some(item => item.id === row.data.previous) && <button className="button secondary" onClick={() => setSelected(row.data.previous)}>{t('Open previous version')}</button>}
      </div>}
      {manager && row.kind === 'contracts' && <div className="action-form">
        {row.data.attachment && <a className="button secondary" href={endpoint + '?file=' + encodeURIComponent(row.data.attachment)}><ArrowDownToLine size={16} /> Download signed agreement</a>}
        {row.status === 'Draft' && <label className="upload">{row.data.attachment ? 'Replace signed agreement PDF' : 'Attach signed agreement PDF'}<input type="file" accept="application/pdf" disabled={busy} onChange={event => {
          const input = event.currentTarget
          const file = input.files?.[0]
          if (!file) return
          const form = new FormData()
          form.set('action', 'contract-attachment')
          form.set('id', row.id)
          form.set('file', file)
          void run(form)
          input.value = ''
        }} /></label>}
      </div>}
      {manager && row.kind === 'contracts' && row.status === 'Active' && !row.data.successor && <form className="form action-form" onSubmit={event => {
        event.preventDefault()
        void run({ action: 'amend-contract', id: row.id, ...formValues(event.currentTarget) }, result => {
          if (typeof result.id === 'string') setSelected(result.id)
        }, 'Contract amendment drafted.')
      }}><h3>{t('Draft an amendment')}</h3>
        <label>Effective date<input name="start" type="date" min={today} max={row.data.end} required /></label>
        <label>{t('End date')}<input name="end" type="date" defaultValue={row.data.end} required /></label>
        <label>Monthly value (QAR)<input name="amount" inputMode="decimal" defaultValue={row.data.amount} required /></label>
        <label>{t('On-time target (%)')}<input name="target" type="number" min={0} max={100} defaultValue={row.data.target} required /></label>
        <label>Inspection SLA target (%)<input name="qualityTarget" type="number" min={0} max={100} defaultValue={row.data.qualityTarget} /></label>
        <label>Complaint response SLA (minutes)<input name="responseMinutes" type="number" min={1} max={43200} defaultValue={row.data.responseMinutes} /></label>
        <label>Service scope<textarea name="scope" maxLength={250} defaultValue={row.data.scope} required /></label>
        <label>{t('Automatic renewal term (days)')}<input name="renewalDays" type="number" min={1} max={3650} defaultValue={row.data.renewalDays} /></label>
        <label>{t('Renewal notice period (days)')}<input name="renewalNoticeDays" type="number" min={0} max={3650} defaultValue={row.data.renewalNoticeDays} /></label>
        <label>{t('Automatic renewal approval')}<select name="renewalActivation" defaultValue={row.data.renewalActivation ?? ''}><option value="">{t('Management review')}</option><option value="Activate on effective date">{t('Activate on effective date')}</option></select></label>
        <label>{t('Notify site supervisors after breach (minutes)')}<input name="slaSupervisorMinutes" type="number" min={0} max={43200} defaultValue={row.data.slaSupervisorMinutes} /></label>
        <label>{t('Notify management after breach (minutes)')}<input name="slaManagementMinutes" type="number" min={0} max={43200} defaultValue={row.data.slaManagementMinutes} /></label>
        <label>{t('Escalate to owners after breach (minutes)')}<input name="slaEscalationMinutes" type="number" min={1} max={43200} defaultValue={row.data.slaEscalationMinutes} /></label>
        <label>Monthly cost budget (QAR)<input name="monthlyBudget" inputMode="decimal" defaultValue={row.data.monthlyBudget} /></label>
        <label>{t('Monthly materials budget (QAR)')}<input name="materialsBudget" inputMode="decimal" defaultValue={row.data.materialsBudget} /></label>
        <label>{t('Amendment reason')}<textarea name="reason" required maxLength={1000} /></label>
        <button className="button secondary" disabled={busy}>{t('Create amendment draft')}</button>
      </form>}
      {manager && row.kind === 'checklists' && row.status === 'Published' && <form className="form action-form" onSubmit={event => { event.preventDefault(); const values = formValues(event.currentTarget); void run({ action: 'revise-checklist', id: row.id, items: values.items }, result => { if (typeof result.id === 'string') setSelected(result.id) }, 'Checklist version saved.') }}><label>{t('Revise checklist items')}<textarea name="items" required maxLength={4000} defaultValue={row.data.items} /></label><button className="button secondary" disabled={busy}>{t('Publish new version')}</button></form>}
      {(manager || inventoryManager) && row.kind === 'inventory' && <form className="form action-form" onSubmit={event => { event.preventDefault(); const values = formValues(event.currentTarget); void run({ action: 'stock', id: row.id, amount: Number(values.units), reason: values.reason, movement: values.movement }) }}><label>{t('Quantity adjustment')}<input required type="number" name="units" placeholder="e.g. −3 or 10" /></label><label>{t('Movement type')}<select name="movement"><option value="adjustment">{t('Adjustment')}</option><option value="consumption">{t('Consumption')}</option></select></label><label>Reason<input required name="reason" maxLength={250} /></label><button className="button primary" disabled={busy}>{t('Record movement')}</button></form>}
      {slaResult && <div className="action-form"><h3>Contract SLA · {slaResult}</h3>
        <p>{row.data.slaClock ? row.data.slaClock + ' · ' : ''}Deadline {new Intl.DateTimeFormat(locale === 'ar' ? 'ar-QA' : 'en-GB', { timeZone: 'Asia/Qatar', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(row.data.slaDueAt))}</p>
        {row.data.slaException && <p>{row.data.slaException}</p>}
        {manager && !row.data.slaException && <form className="form" onSubmit={event => {
          event.preventDefault()
          void run({ action: 'sla-exception', id: row.id, ...formValues(event.currentTarget) })
        }}><label>{t('Exception reason')}<textarea name="reason" required maxLength={1000} /></label><button className="button secondary" disabled={busy}>{t('Approve SLA exception')}</button></form>}
      </div>}
      {row.data.slaQualityTarget !== undefined && <div className="action-form"><h3>Contract quality SLA · {row.data.slaQualityResult}</h3><p>Target {row.data.slaQualityTarget}%</p></div>}
      {row.kind === 'purchase-orders' && <div className="action-form">
        <div className="table-scroll"><table><thead><tr><th>Supply</th><th>Ordered</th><th>Received</th><th>{t('Unit cost')}</th></tr></thead><tbody>
          {purchaseLines(row).map(line => <tr key={line.item}><td>{named(line.item)}</td><td>{line.quantity}</td><td>{line.received}</td><td>{currency(toMinor(line.unitCost) / 100)}</td></tr>)}
        </tbody></table></div>
        {(manager || inventoryManager) && <><div className="heading-actions">{row.status === 'Draft' && <button className="button secondary" disabled={busy} onClick={() => void run({ action: 'status', id: row.id, status: 'Ordered' })}>{t('Mark ordered')}</button>}
        {['Draft','Ordered'].includes(row.status) && <button className="button secondary" disabled={busy} onClick={() => void run({ action: 'status', id: row.id, status: 'Cancelled' })}>{t('Cancel order')}</button>}</div>
        {['Ordered','Partially received'].includes(row.status) && <form className="form action-form" onSubmit={event => {
          event.preventDefault()
          const form = formValues(event.currentTarget)
          const lines = purchaseLines(row).map(line => ({ item: line.item, quantity: Number(form['receive-' + line.item]) })).filter(line => line.quantity > 0)
          void run({ action: 'purchase-receipt', id: row.id, reference: form.reference, lines })
        }}><h3>{t('Record a delivery')}</h3><label>Delivery reference<input name="reference" required maxLength={120} /></label>
        {purchaseLines(row).filter(line => line.received < line.quantity).map(line => <label key={line.item}>{named(line.item)}<input name={'receive-' + line.item} type="number" min={0} max={Math.min(1_000_000, line.quantity - line.received)} placeholder="0" /></label>)}
        <button className="button primary" disabled={busy}>{t('Receive stock')}</button></form>}</>}
        {(manager || user.role === 'finance-officer') && ['Partially received','Received'].includes(row.status) && <form className="form action-form" onSubmit={event => {
          event.preventDefault()
          const form = formValues(event.currentTarget)
          const lines = purchaseLines(row).map(line => ({ item: line.item, quantity: Number(form['invoice-' + line.item]) })).filter(line => line.quantity > 0)
          void run({ action: 'supplier-invoice', id: row.id, reference: form.reference, date: form.date, amount: form.amount, lines }, result => {
            if (typeof result.id === 'string') { navigate('supplier-invoices'); setSelected(result.id) }
          }, 'Supplier invoice matched.')
        }}><h3>{t('Match supplier invoice')}</h3><label>{t('Invoice reference')}<input name="reference" required maxLength={120} /></label>
        <label>{t('Invoice date')}<input name="date" type="date" defaultValue={today} required /></label>
        {purchaseLines(row).filter(line => line.received > 0).map(line => {
          const available = line.received - (billed.get(line.item) ?? 0) + (credited.get(line.item) ?? 0)
          return <label key={line.item}>{named(line.item)} · {available} available to match<input name={'invoice-' + line.item} type="number" min={0} max={Math.min(1_000_000, available)} placeholder="0" /></label>
        })}
        <label>{t('Invoice total (QAR)')}<input name="amount" inputMode="decimal" required /></label>
        <button className="button primary" disabled={busy}>{t('Match invoice')}</button></form>}
      </div>}
      {['purchase-receipts','purchase-returns','supplier-invoices'].includes(row.kind) && <div className="action-form">
        <dl className="record-data">{receiptLines(row).map(line => <div key={line.item}><dt>{named(line.item)}</dt><dd>{line.quantity}</dd></div>)}</dl>
        {row.kind === 'purchase-receipts' && (manager || inventoryManager) && <form className="form" onSubmit={event => {
          event.preventDefault()
          const form = formValues(event.currentTarget)
          const lines = receiptLines(row).map(line => ({ item: line.item, quantity: Number(form['return-' + line.item]) })).filter(line => line.quantity > 0)
          void run({ action: 'purchase-return', id: row.id, reference: form.reference, reason: form.reason, invoice: form.invoice, creditReference: form.creditReference, lines }, result => {
            if (typeof result.id === 'string') { navigate('purchase-returns'); setSelected(result.id) }
          }, 'Supplier return recorded.')
        }}><h3>{manager ? 'Return stock' : 'Return unbilled stock'}</h3>
          <label>{t('Return reference')}<input name="reference" required maxLength={120} /></label>
          {receiptLines(row).map(line => <label key={line.item}>{named(line.item)}<input name={'return-' + line.item} type="number" min={0} max={line.quantity} placeholder="0" /></label>)}
          <label>Reason<input name="reason" required maxLength={250} /></label>
          {manager && orderInvoices.length > 0 && <>
            <label>{t('Invoice for billed goods')}<select name="invoice"><option value="">{t('Unbilled goods')}</option>{orderInvoices.map(invoice => <option key={invoice.id} value={invoice.id}>{invoice.title}</option>)}</select></label>
            <label>{t('Supplier credit note reference')}<input name="creditReference" maxLength={120} /></label>
          </>}
          <button className="button secondary" disabled={busy}>{t('Record return')}</button>
        </form>}
        {row.kind === 'supplier-invoices' && user.role === 'owner' && xeroIntegration?.connected &&
          <XeroDraftBill key={row.id} row={row} state={xeroIntegration} locale={locale} busy={busy} run={run} />}
        {row.kind === 'purchase-returns' && row.data.invoice && <p>{t('Credit note')} {row.data.creditReference} · {named(row.data.invoice)} · {currency(Number(row.data.creditMinor) / 100)}</p>}
        {row.kind === 'supplier-invoices' && rows('purchase-returns').filter(item => item.data.invoice === row.id).map(item =>
          <p key={item.id}>{t('Credit note')} {item.data.creditReference} · {currency(Number(item.data.creditMinor) / 100)}</p>
        )}
        {row.kind === 'supplier-invoices' && row.status === 'Matched' && <p>{t('Balance due')} {currency((Number(row.data.amountMinor) - supplierCreditTotal(entries, row.id)) / 100)}</p>}
        {row.kind === 'supplier-invoices' && row.data.paymentReference && <p>{t('Payment reference')} {row.data.paymentReference} · {currency(Number(row.data.paidMinor ?? row.data.amountMinor) / 100)}</p>}
        {row.kind === 'supplier-invoices' && supplierRefunds(row).map(refund =>
          <p key={refund.reference}>{t('Refund')} {refund.reference} · {displayDate(refund.date)} · {currency(refund.amountMinor / 100)}</p>
        )}
        {refundBalance > 0 && <p>{t('Supplier refund due')} {currency(refundBalance / 100)}</p>}
        {refundBalance > 0 && (manager || user.role === 'finance-officer') && <form className="form" onSubmit={event => {
          event.preventDefault()
          void run({ action: 'supplier-refund', id: row.id, ...formValues(event.currentTarget) })
        }}>
          <label>{t('External refund reference')}<input name="reference" required maxLength={120} /></label>
          <label>{t('Refund date')}<input name="date" type="date" defaultValue={today} max={today} required /></label>
          <label>{t('Refund received (QAR)')}<input name="amount" inputMode="decimal" required /></label>
          <button className="button secondary" disabled={busy}>{t('Record supplier refund')}</button>
        </form>}
        {row.kind === 'supplier-invoices' && row.status === 'Matched' && (manager || user.role === 'finance-officer') && <form className="form" onSubmit={event => {
          event.preventDefault()
          void run({ action: 'supplier-invoice-paid', id: row.id, reference: formValues(event.currentTarget).reference })
        }}><label>External payment reference<input name="reference" required maxLength={120} /></label><button className="button secondary" disabled={busy}>Record payment</button></form>}
      </div>}
      {row.kind === 'safety-documents' && <div className="action-form">
        {row.data.revision && <p>Revision {row.data.revision}</p>}
        {row.data.attachment && <p><a className="button secondary" href={endpoint + '?file=' + row.data.attachment}><ArrowDownToLine size={16} /> Download safety PDF</a></p>}
        {manager && row.status === 'Draft' && <label className="upload">{t('Attach a PDF')}<input type="file" accept="application/pdf" disabled={busy} onChange={event => {
          const input = event.currentTarget
          const file = input.files?.[0]
          if (!file) return
          const form = new FormData()
          form.set('action', 'safety-attachment')
          form.set('id', row.id)
          form.set('file', file)
          void run(form)
          input.value = ''
        }} /></label>}
        {manager && <div className="heading-actions">{row.status === 'Draft' && <button className="button primary" disabled={busy} onClick={() => void run({ action: 'status', id: row.id, status: 'In review' })}>{t('Submit for approval')}</button>}{row.status === 'In review' && <><button className="button secondary" disabled={busy} onClick={() => void run({ action: 'status', id: row.id, status: 'Draft' })}>{t('Return to draft')}</button>{row.data.preparedBy !== user.id && <button className="button primary" disabled={busy} onClick={() => void run({ action: 'status', id: row.id, status: 'Active' })}>{t('Approve document')}</button>}</>}{row.status === 'Active' && !row.data.successor && <button className="button secondary" disabled={busy} onClick={() => void run({ action: 'status', id: row.id, status: 'Archived' })}>{t('Archive document')}</button>}</div>}
      </div>}
      {manager && row.kind === 'safety-documents' && row.status === 'Active' && !row.data.successor && <form className="form action-form" onSubmit={event => {
        event.preventDefault()
        void run({ action: 'revise-safety', id: row.id, ...formValues(event.currentTarget) }, result => { if (typeof result.id === 'string') setSelected(result.id) }, 'Safety revision draft created.')
      }}>
        <h3>{t('Draft a new revision')}</h3>
        <label>{t('Next review date')}<input name="date" type="date" defaultValue={row.data.date} required /></label>
        <label>{t('Updated procedure')}<textarea name="details" maxLength={4000} defaultValue={row.data.details} required /></label>
        <button className="button secondary" disabled={busy}>{t('Create revision draft')}</button>
      </form>}
      {row.kind === 'training' && row.data.renewalDue && <p>Renewal due {displayDate(row.data.renewalDue)}</p>}
      {row.kind === 'training' && row.data.passingScore !== undefined && <div className="action-form">
        {row.data.assessmentScore !== undefined && <p>Assessment score {row.data.assessmentScore}% · {row.data.assessmentNotes}</p>}
        {manager && row.status === 'Assigned' && <form className="form" onSubmit={event => {
          event.preventDefault()
          const form = formValues(event.currentTarget)
          void run({ action: 'assess-training', id: row.id, ...form, score: Number(form.score) })
        }}><label>{t('Assessment score (%)')}<input name="score" type="number" min={0} max={100} required /></label><label>{t('Assessment notes')}<textarea name="notes" maxLength={1000} required /></label><button className="button primary" disabled={busy}>{t('Record assessment')}</button></form>}
      </div>}
      {manager && row.kind === 'contracts' && ['Active','Expired'].includes(row.status) && !row.data.successor && <form className="form action-form" onSubmit={event => {
        event.preventDefault()
        void run({ action: 'renew-contract', id: row.id, ...formValues(event.currentTarget) }, result => { if (typeof result.id === 'string') setSelected(result.id) }, 'Renewal draft created.')
      }}><h3>{t('Renew contract')}</h3><label>Effective date<input type="date" name="start" min={row.data.end} required /></label><label>Renewal date<input type="date" name="end" required /></label><label>Monthly value (QAR)<input name="amount" inputMode="decimal" defaultValue={row.data.amount} required /></label><label>SLA target (%)<input name="target" type="number" min={0} max={100} defaultValue={row.data.target} required /></label><label>Service scope<input name="scope" maxLength={250} defaultValue={row.data.scope} required /></label><button className="button secondary" disabled={busy}>{t('Create renewal draft')}</button></form>}
      {(manager || inventoryManager) && row.kind === 'inventory' && row.data.sku && rows('inventory').some(item => item.id !== row.id && item.data.sku === row.data.sku && item.data.unit === row.data.unit) && <form className="form action-form" onSubmit={event => {
        event.preventDefault()
        const form = formValues(event.currentTarget)
        void run({ action: 'transfer-stock', id: row.id, ...form, quantity: Number(form.quantity) })
      }}><h3>{t('Transfer stock')}</h3><label>{t('Destination')}<select name="destination" required defaultValue=""><option value="">{t('Select destination')}</option>{rows('inventory').filter(item => item.id !== row.id && item.data.sku === row.data.sku && item.data.unit === row.data.unit).map(item => <option key={item.id} value={item.id}>{item.title} · {named(item.data.site)}</option>)}</select></label><label>{t('Quantity')}<input name="quantity" type="number" min={1} required /></label><label>Reason<input name="reason" required maxLength={140} /></label><button className="button secondary" disabled={busy}>{t('Transfer')}</button></form>}
      {manager && row.kind === 'sites' && <div className="qr-section"><div className="panel-heading"><div><h3>{t('Location QR')}</h3><p>{t('Open assigned work at this location.')}</p></div><QrCode size={20} /></div>{row.data.hasQr && <a href={endpoint + '?qr=' + row.id + '&v=' + newQr} target="_blank" rel="noreferrer" className="qr-image"><img alt="Printable location QR code" src={endpoint + '?qr=' + row.id + '&v=' + newQr} width={136} height={136} /></a>}<button className="button secondary" disabled={busy} onClick={() => void run({ action: 'qr', id: row.id }, () => setNewQr(value => value + 1), row.data.hasQr ? 'The old code has been revoked.' : 'Location QR generated.')}>{row.data.hasQr ? 'Rotate QR code' : 'Generate QR code'}</button></div>}
      {(manager || user.role === 'team-leader') && row.kind === 'work' && row.status === 'Open' && !row.data.before && !row.data.after && <form className="form action-form" onSubmit={event => {
        event.preventDefault()
        void run({ action: 'assign-work', id: row.id, ...formValues(event.currentTarget) }, undefined, 'Work order reassigned.')
      }}><h3>{t('Reassign work')}</h3><label>{t('Employee')}<select name="employee" required defaultValue=""><option value="">{t('Choose employee')}</option>{rows('workforce').filter(item => item.status === 'Active' && item.id !== row.data.employee).map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label><button className="button secondary" disabled={busy}>{t('Reassign')}</button></form>}
      {row.kind === 'requests' && canResolveRequests && ['In review', 'Assigned', 'In progress'].includes(row.status) && <form className="form action-form" onSubmit={event => {
        event.preventDefault()
        void run({ action: 'assign-request', id: row.id, ...formValues(event.currentTarget) })
      }}>
        <label>{t('Assigned employee')}<select name="employee" required defaultValue={row.data.employee ?? ''}>
          <option value="" disabled>{t('Choose employee')}</option>{rows('workforce').filter(worker => worker.status === 'Active').map(worker =>
            <option key={worker.id} value={worker.id}>{worker.title}</option>)}
        </select></label>
        <button className="button secondary" disabled={busy}>{t('Assign request')}</button>
      </form>}
      {row.kind === 'requests' && row.data.feedbackRating && <section className="action-form">
        <h3>{t('Customer feedback')}</h3><p>{row.data.feedbackRating} / 5</p>{row.data.feedback && <p>{row.data.feedback}</p>}
      </section>}
      {row.kind === 'requests' && user.role === 'customer' && ['Resolved', 'Closed'].includes(row.status) && !row.data.feedbackRating && <form className="form action-form" onSubmit={event => {
        event.preventDefault()
        void run({ action: 'request-feedback', id: row.id, ...formValues(event.currentTarget) })
      }}>
        <h3>{t('Customer feedback')}</h3>
        <label>{t('Rating')}<select name="rating" required defaultValue=""><option value="" disabled>{t('Select rating')}</option>
          {[1, 2, 3, 4, 5].map(value => <option key={value} value={value}>{value} / 5</option>)}
        </select></label>
        <label>{t('Feedback notes')}<textarea name="feedback" maxLength={1000} /></label>
        <button className="button primary" disabled={busy}>{t('Submit feedback')}</button>
      </form>}
      {row.kind === 'work' && (manager || supervisor) && rows('field-reviews').filter(item => item.data.work === row.id).map(review =>
        <button key={review.id} className="button secondary" onClick={() => setSelected(review.id)}>{t('Supplemental field evidence')} · {t(review.status)}</button>
      )}
      {row.kind === 'field-reviews' && (manager || supervisor) && <section className="action-form">
          <h3>{t('Supplemental field evidence')}</h3>
          <button className="button secondary" onClick={() => setSelected(row.data.work)}>{t('Open original completion')}</button>
          <dl className="record-data">{checklistFields(entries.find(work => work.id === row.data.work)?.data.items ?? '').map((field, index) => {
            const answer: unknown = JSON.parse(row.data.answers)[index]
            return answer === null ? null : <div key={index}><dt>{field.title}</dt><dd>{answer === true ? 'Confirmed' : String(answer ?? '')}</dd></div>
          })}</dl>
          <div className="heading-actions">{(['before', 'after'] as const).filter(phase => row.data[phase]).map(phase =>
            <a key={phase} className="button secondary" href={endpoint + '?file=' + encodeURIComponent(row.data[phase])} target="_blank" rel="noreferrer">{t(phase === 'before' ? 'View before photo' : 'View after photo')}</a>
          )}</div>
          {row.status === 'Pending' ? <form className="form" onSubmit={event => {
            event.preventDefault()
            void run({ action: 'review-field-evidence', id: row.id, ...formValues(event.currentTarget) })
          }}>
            <label>{t('Decision')}<select name="decision" required defaultValue=""><option value="" disabled>{t('Choose a decision')}</option><option value="Accepted">{t('Accepted')}</option><option value="Dismissed">{t('Dismissed')}</option></select></label>
            <label>{t('Review notes')}<textarea name="notes" required maxLength={1000} /></label>
            <button className="button secondary" disabled={busy}>{t('Record evidence review')}</button>
          </form> : <p>{row.data.reviewNotes} · {row.data.reviewedBy}</p>}
        </section>}
      {row.kind === 'work' && <div className="evidence"><h3>{t('Photo evidence')}</h3>{['before', 'after'].map(phase => <div key={phase} className="evidence-item"><span>{phase === 'before' ? 'Before' : 'After'}</span>{row.data[phase] && <a href={endpoint + '?file=' + row.data[phase]} target="_blank" rel="noreferrer">{t('View photo')} <ArrowUpRight size={13} /></a>}{row.status !== 'Completed' && canEditWork && <label className="upload">{row.data[phase] ? 'Replace' : 'Upload'}<input type="file" accept="image/jpeg,image/png" disabled={busy} onChange={event => { const file = event.target.files?.[0]; if (!file) return; const form = new FormData(); form.set('id', row.id); form.set('phase', phase); form.set('file', file); void run(form); event.currentTarget.value = '' }} /></label>}</div>)}</div>}
    </>
  }

  return <div className="shell">
    {mobile && <button aria-label={t('Close navigation')} className="scrim" onClick={() => setMobile(false)} />}
    <aside className={'sidebar ' + (mobile ? 'expanded' : '')}>
      <Brand />
      <button type="button" className="workspace-switch" onClick={() => open('workspaces')} aria-label={t('Switch workspace')}><span className="workspace-avatar">{user.name.trim().charAt(0)}</span><div><strong>{user.name}</strong><small>{t(user.demo ? 'Demo workspace' : 'Company workspace')}</small></div><ChevronDown size={14} /></button>
      <nav aria-label={t('Workspace navigation')}>{sections.map(section => {
        const keys = section.keys.filter(key => !allowed || allowed.includes(key))
        return keys.length > 0 && <div className="nav-group" key={t(section.title)}><span>{t(section.title)}</span>{keys.map(key => {
          const Icon = icons[key as keyof typeof icons] ?? ClipboardList
          return <button key={key} className={current === key ? 'active' : ''} aria-current={current === key ? 'page' : undefined} onClick={() => navigate(key)}><Icon size={17} />{localLabel(key)}</button>
        })}</div>
      })}</nav>
      <div className="sidebar-footer"><span className="region-dot" /> Qatar workspace <span>EN</span></div>
    </aside>
    <div className="body">
      <header className="topbar"><div><button className="icon-button mobile-trigger" aria-label={t('Open navigation')} onClick={() => setMobile(!mobile)}><Menu size={21} /></button><span>{t('Workspace')}</span><b>/</b><strong>{localLabel(current)}</strong></div><div>
        {localeButton}<button className="icon-button notifications" aria-label={t('Notifications')} onClick={() => open('notifications')}><Bell size={19} />{notifications.some(item => !item.read) && <i />}</button>
        <button className="profile-button" aria-label={t('Account and sign out')} onClick={() => open('profile')}><span>{user.name.split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]).join('').toUpperCase()}</span><ChevronDown size={14} /></button>
      </div></header>
      <main className="main">
        {noticeText && <div className="notice" role="status"><CircleCheck size={17} />{noticeText}<button className="icon-button" aria-label={t('Dismiss message')} onClick={() => setNotice('')}><X size={16} /></button></div>}
        {snapshot.announcement && <aside className="notice" aria-label={t('Platform announcement')}>
          <Bell size={17} /><div><strong>{t('Platform announcement')}</strong><p dir="auto">{snapshot.announcement.message}</p></div>
        </aside>}
        {error && !dialog && !record && <div className="alert" role="alert">{t(error)}</div>}
        {current === 'overview' && <><div className="page-heading"><div><div className="eyebrow"><i /> OPERATIONS OVERVIEW</div><h1>{t(manager ? 'Operations dashboard' : user.role === 'customer' ? 'Customer workspace' : 'My work')}</h1><p>{t(manager ? 'Monitor service delivery, quality, and activity across your locations.' : user.role === 'customer' ? 'View your locations and follow service requests.' : 'See your assigned work, shifts, and follow-up actions.')}</p></div><div className="heading-actions"><span className="date-pill"><CalendarDays size={16} />{displayDate(today)}</span>{manager && <button className="button primary" onClick={() => open('work')}><Plus size={18} /> New work order</button>}{user.role === 'customer' && <button className="button primary" onClick={() => { navigate('requests'); open('requests') }}><Plus size={18} /> New request</button>}</div></div>
          <div className="metrics">{stats.filter(stat => !allowed || allowed.includes(stat.page)).map(stat => <button className="metric" key={t(stat.name)} onClick={() => navigate(stat.page)}><div><span className={'metric-icon ' + stat.tone}><stat.icon size={20} /></span><ArrowUpRight className="metric-arrow" size={17} /></div><small>{t(stat.name)}</small><strong>{stat.value}</strong><p>{t(stat.hint)}</p></button>)}</div>
          {user.role !== 'customer' && <div className="dashboard-grid"><section className="panel"><div className="panel-heading"><div><h2>{t('Service delivery')}</h2><p>{t('Scheduled and completed work orders')}</p></div><select aria-label={t('Service delivery period')} value={period} onChange={event => setPeriod(Number(event.target.value))}><option value={7}>{t('Last 7 days')}</option><option value={14}>{t('Last 14 days')}</option></select></div>{reportChart()}<div className="legend"><span><i /> {t('Scheduled')}</span><span><i /> {t('Completed')}</span></div></section>
          <section className="panel progress-panel"><div className="panel-heading"><div><h2>{t('Today’s progress')}</h2><p>{t('Work order completion')}</p></div><Clock3 size={20} /></div><div className="donut" style={{ '--complete': (todayWork.length ? completed / todayWork.length * 100 : 0) + '%' } as React.CSSProperties}><div><strong>{todayWork.length ? Math.round(completed / todayWork.length * 100) : 0}%</strong><span>{t('completed')}</span></div></div><div className="progress-key"><div><i /><span>{t('Completed')}</span><strong>{completed}</strong></div><div><i /><span>{t('In progress')}</span><strong>{todayWork.filter(row => row.status === 'In progress').length}</strong></div><div><i /><span>{t('Open')}</span><strong>{todayWork.filter(row => row.status === 'Open').length}</strong></div></div></section></div>}
          <section className="panel table-panel"><div className="panel-heading"><div><h2>{t(user.role === 'customer' ? 'Recent service requests' : 'Recent work orders')}</h2><p>{t(user.role === 'customer' ? 'Track requests and resolutions' : 'Latest assignments across your locations')}</p></div><button className="button secondary" onClick={() => navigate(user.role === 'customer' ? 'requests' : 'work')}>View all <ArrowRight size={16} /></button></div>{table((user.role === 'customer' ? rows('requests') : work.toSorted((a, b) => b.data.date.localeCompare(a.data.date))).slice(0, 5), user.role !== 'customer')}</section>
        </>}
        {module && <><div className="page-heading"><div><div className="eyebrow"><i /> {sections.find(section => section.keys.includes(current))?.title.toUpperCase()}</div><h1>{t(module.label)}</h1><p>{t(module.description)}</p></div><div className="heading-actions">{current === 'schedules' && manager && <button className="button secondary" disabled={busy} onClick={() => void run({ action: 'generate' }, result => setNotice([{ message: '{count} work orders generated.', count: Number(result.count) }]), '')}><CalendarRange size={17} /> {t('Generate work orders')}</button>}{current === 'work' && <button className="button secondary" onClick={() => open('scan-location')}><QrCode size={17} /> {t('Scan location')}</button>}{current === 'training' && manager && <button className="button secondary" onClick={() => open('training-batch')}>{t('Assign to multiple employees')}</button>}{canCreate && <button className="button primary" onClick={() => open(current)}><Plus size={18} /> {t('New {record}', { record: t(module.singular) })}</button>}</div></div>
          <section className="panel table-panel"><div className="toolbar"><div className="search"><Search size={17} /><input aria-label={t('Search') + ' ' + t(module.label)} placeholder={t('Search') + ' ' + (locale === 'ar' ? t(module.label) : module.label.toLowerCase()) + '…'} value={search} onChange={event => setSearch(event.target.value)} /></div><select aria-label={t('Filter by status')} value={status} onChange={event => setStatus(event.target.value)}><option value="">{t('All statuses')}</option>{module.states.map(value => <option key={value} value={value}>{t(value)}</option>)}</select>{siteFilter && <button className="button secondary" onClick={() => setSiteFilter('')}><MapPin size={15} />{named(siteFilter)} <X size={14} /></button>}</div>{table(shown, current === 'work')}</section>
        </>}
        {current === 'operational-reports' && exports.length > 0 && <><div className="page-heading">
          <div><h1>{t('Operational exports')}</h1><p>{t('Download records for a selected period.')}</p></div>
        </div><section className="panel operator-form"><OperationalExportForm key={user.id} reports={exports} today={today} locale={locale} sites={rows('sites')} customers={rows('customers')} /></section></>}
        {current === 'reports' && <><div className="page-heading"><div><div className="eyebrow"><i /> {t('MANAGEMENT')}</div><h1>{t('Reports')}</h1><p>{t('Review operational activity and recorded contract costs.')}</p></div><div className="heading-actions"><button className="button secondary" onClick={() => window.print()}>{t('Print report')}</button>{manager && <a className="button primary" href={endpoint + '?csv'}><ArrowDownToLine size={17} /> {t('Download service CSV')}</a>}{(manager || user.role === 'finance-officer') && <a className="button secondary" href={endpoint + '?contract-report=renewals'}><ArrowDownToLine size={17} /> {t('Download renewal CSV')}</a>}</div></div><section className="panel"><div className="panel-heading"><div><h2>{t('Service delivery')}</h2><p>{t('Scheduled and completed work orders')}</p><p className="print-report-period">{t(period === 7 ? 'Last 7 days' : 'Last 14 days')}</p></div><select value={period} aria-label={t('Reporting period')} onChange={event => setPeriod(Number(event.target.value))}><option value={7}>{t('Last 7 days')}</option><option value={14}>{t('Last 14 days')}</option></select></div>{reportChart()}<div className="legend"><span><i /> {t('Scheduled')}</span><span><i /> {t('Completed')}</span></div></section><section className="panel table-panel"><div className="panel-heading"><div><h2>{t('Contract values and costs')}</h2><p>{t('Scheduled revenue and cost budgets are prorated across the contract term. Cash receipts and recorded costs are shown separately.')}</p></div><label>{t('Month')} <input type="month" value={reportMonth} onChange={event => { if (event.target.value) setReportMonth(event.target.value) }} /></label>{(manager || user.role === 'finance-officer') && <a className="button secondary" href={endpoint + '?contract-report=contribution&month=' + encodeURIComponent(reportMonth)}><ArrowDownToLine size={17} /> {t('Download contribution CSV')}</a>}{(manager || user.role === 'finance-officer') && <a className="button secondary" href={endpoint + '?contract-report=supplier-allocations&month=' + encodeURIComponent(reportMonth)}>{t('Download supplier allocations CSV')}</a>}</div><div className="table-scroll"><table><thead><tr><th>{t('Contract')}</th><th>{t('Scheduled revenue')}</th><th>{t('Cash received')}</th><th>{t('Cost budget')}</th><th>{t('Recorded costs')}</th><th>{t('Estimated contribution')}</th><th>{t('Margin')}</th><th>{t('Completed on time')}</th><th>{t('Renewal')}</th></tr></thead><tbody>{rows('contracts').map(contract => {
          const metrics = contractMetrics(contract, entries, reportMonth, today)
          const percentage = metrics.scheduled ? t('{percentage} · Target {target}', { percentage: Math.round(100 * metrics.onTime / metrics.scheduled) + '%', target: contract.data.target + '%' }) : '—'
          return <tr key={contract.id}><td>{contract.title}</td><td>{metrics.revenue === null ? '—' : currency(metrics.revenue / 100)}</td><td>{currency(metrics.cash / 100)}</td><td>{metrics.budget === null ? '—' : currency(metrics.budget / 100)}</td><td>{currency(metrics.costs / 100)}</td><td>{metrics.contribution === null ? '—' : currency(metrics.contribution / 100)}</td><td>{metrics.margin === null ? '—' : metrics.margin.toFixed(1) + '%'}</td><td>{percentage}</td><td>{displayDate(contract.data.end)}</td></tr>
        })}</tbody></table></div>{!rows('contracts').length && <div className="empty">{t('Add a contract to see financial records.')}</div>}</section></>}
        {current === 'reports' && (manager || user.role === 'finance-officer') && <section className="panel operator-form">
          <h2>{t('Allocate shared overhead')}</h2>
          <form className="form" onSubmit={event => {
            event.preventDefault()
            const form = new FormData(event.currentTarget)
            void run({ action: 'allocate-contract-overhead', ...Object.fromEntries(form), contracts: form.getAll('contracts') })
          }}>
            <label>{t('Overhead reference')}<input name="reference" required maxLength={120} /></label>
            <label>{t('Incurred date')}<input name="date" type="date" required defaultValue={today} max={today} /></label>
            <label>{t('Cost (QAR)')}<input name="amount" inputMode="decimal" required maxLength={11} /></label>
            <label>{t('Contracts')}<select name="contracts" multiple required>
              {rows('contracts').filter(row => ['Active', 'Expired'].includes(row.status)).map(row =>
                <option value={row.id} key={row.id}>{row.title} · {row.data.start} – {row.data.end}</option>)}
            </select></label>
            <p>{t('The cost is divided equally across the selected contracts.')}</p>
            <button className="button secondary" disabled={busy}>{t('Allocate shared overhead')}</button>
          </form>
        </section>}
        {current === 'reports' && (manager || user.role === 'finance-officer') && <ContractForecast locale={locale} account={user.id} />}
        {current === 'reports' && (manager || user.role === 'finance-officer') && <ContractDrivers month={reportMonth} locale={locale} account={user.id} />}
        {current === 'service-reports' && <><div className="page-heading"><div><div className="eyebrow"><i /> {t('SERVICE PERFORMANCE')}</div><h1>{t('Service reports')}</h1><p>{t('Published service summaries for customer locations.')}</p></div>{manager && subscription?.customerReports && <button className="button primary" onClick={() => open('publish-report')}><Plus size={18} /> Publish report</button>}</div><section className="panel table-panel">{rows('service-reports').length ? <div className="table-scroll"><table><thead><tr><th>{t('Location')}</th><th>{t('Period')}</th><th>{t('Work completed')}</th><th>{t('Inspections')}</th><th>{t('Quality score')}</th><th>{t('SLA compliance')}</th><th>{t('Download')}</th></tr></thead><tbody>{rows('service-reports').map(report => <tr key={report.id}><td>{report.data.location}</td><td>{displayDate(report.data.start)} – {displayDate(report.data.end)}</td><td>{report.data.completed} / {report.data.scheduled}</td><td>{report.data.inspections}</td><td>{report.data.average}</td><td>{report.data.slaMet === undefined ? '—' : t('Met') + ' ' + report.data.slaMet + ' · ' + t('Missed') + ' ' + report.data.slaMissed}</td><td><a className="button secondary" href={endpoint + '?report-pdf=' + encodeURIComponent(report.id) + '&language=' + locale}><ArrowDownToLine size={15} /> PDF</a> <a className="button secondary" href={endpoint + '?report-pdf=' + encodeURIComponent(report.id) + '&language=bilingual'}>{t('Bilingual PDF')}</a> {manager && <a className="button secondary" target="_blank" rel="noopener noreferrer" href={'https://wa.me/?text=' + encodeURIComponent(t('A service report is available for {period}. Sign in to SiteOps to view it.', { period: displayDate(report.data.start) + ' – ' + displayDate(report.data.end) }))}>{t('Share via WhatsApp')}</a>}</td></tr>)}</tbody></table></div> : <div className="empty"><FileCheck2 size={26} /><strong>{t('No published reports')}</strong></div>}</section></>}
        {current === 'intelligence' && <><div className="page-heading"><div><div className="eyebrow"><i /> {t('MANAGEMENT')}</div><h1>{t('Operations intelligence')}</h1><p>{t('Analyze actual workload, service quality and stock levels across your locations.')}</p></div></div>
          {subscription?.intelligence ? <section className="panel operator-form"><h2>{t('Run an analysis')}</h2><form className="form" onSubmit={event => {
            event.preventDefault()
            const form = formValues(event.currentTarget)
            setInsight(undefined)
            void run({ action: 'insight', mode: form.mode, polish: form.polish === 'on' }, result => setInsight(result.insight as Insight), '')
          }}><label>{t('Analysis')}<select name="mode">{Object.entries(insightModes).map(([key, title]) => <option key={key} value={key}>{t(title)}</option>)}</select></label>
          {snapshot.aiPolish && <label className="check-label"><input name="polish" type="checkbox" /> Draft a summary using aggregate counts only</label>}
          <button className="button primary" disabled={busy}><Sparkles size={16} />{t('Run analysis')}</button></form></section>
          : <section className="panel operator-form"><h2>{t('Operations intelligence')}</h2><p>{t('Operations intelligence is unavailable for this workspace.')}</p></section>}
          {subscription?.intelligence && <section className="panel operator-form">
            <h2>{t('Ask operations')}</h2>
            <form className="form" onSubmit={event => {
              event.preventDefault()
              const form = formValues(event.currentTarget)
              setInsight(undefined)
              void run({ action: 'ask-operations', question: form.question }, result => setInsight(result.insight as Insight), '')
            }}>
              <label>{t('Operations question')}<input name="question" required maxLength={250} placeholder={t('Where are the staffing gaps?')} /></label>
              <button className="button secondary" disabled={busy}>{t('Show matching analysis')}</button>
            </form>
          </section>}
          {subscription?.intelligence && snapshot.aiPolish && !user.demo && <section className="panel operator-form">
            <h2>{t('Translate work instructions')}</h2>
            <form className="form" onSubmit={event => {
              event.preventDefault()
              const form = formValues(event.currentTarget)
              setTranslation(undefined)
              void run({ action: 'translate-instructions', ...form }, result => setTranslation({ account: user.id, text: String(result.draft) }), '')
            }}>
              <label>{t('Instructions to translate')}<textarea name="instructions" required maxLength={1200} /></label>
              <label>{t('Target language')}<select name="target" defaultValue={locale === 'ar' ? 'en' : 'ar'}>
                <option value="en">English</option><option value="ar">العربية</option>
              </select></label>
              <p>{t('The instructions you enter are sent to the translation provider.')}</p>
              <button className="button secondary" disabled={busy}>{t('Draft translation')}</button>
            </form>
            {translation?.account === user.id && <label>{t('Review the draft before sharing')}<textarea dir="auto" key={translation.text} defaultValue={translation.text} /></label>}
          </section>}
          {subscription?.intelligence && snapshot.aiPolish && !user.demo && <section className="panel operator-form">
            <h2>{t('Draft contract scope')}</h2>
            <form className="form" onSubmit={event => {
              event.preventDefault()
              const { excerpt } = formValues(event.currentTarget)
              setScopeDraft(undefined)
              void run({ action: 'draft-contract-scope', excerpt, locale }, result => setScopeDraft({ account: user.id, text: String(result.draft) }), '')
            }}>
              <label>{t('Contract excerpt')}<textarea name="excerpt" required maxLength={2500} /></label>
              <p>{t('The excerpt you enter is sent to the drafting provider.')}</p>
              <button className="button secondary" disabled={busy}>{t('Extract proposed requirements')}</button>
            </form>
            {scopeDraft?.account === user.id && <label>{t('Review the draft before sharing')}<textarea dir="auto" key={scopeDraft.text} defaultValue={scopeDraft.text} /></label>}
          </section>}
          {insight?.supply && <section className="panel table-panel">
            <div className="panel-heading"><div><h2>{t('30-day supply forecast')}</h2><p>{t('Uses consumption from the 30 completed Qatar calendar days before {date}.', { date: displayDate(insight.asOf) })}</p></div></div>
            <p className="operator-form">{t('Additional units assume that open orders arrive during the forecast period and include the minimum stock level.')}</p>
            {insight.supply.supplies.length ? <div className="table-scroll"><table>
              <thead><tr>{['Supply', 'Location', 'Unit', 'On hand', 'Minimum stock', 'On order', 'Estimated usage', 'Additional units'].map(label => <th key={label}>{t(label)}</th>)}</tr></thead>
              <tbody>{insight.supply.supplies.map(row => <tr key={row.id}>
                <td>{row.item}</td><td>{row.site}</td><td>{row.unit}</td><td>{row.onHand}</td><td>{row.minimum}</td><td>{row.onOrder}</td>
                <td>{row.forecast ?? t('No recorded consumption')}</td><td>{row.additional ?? '—'}</td>
              </tr>)}</tbody>
            </table></div> : <p className="empty">{t('No records found')}</p>}
          </section>}
          {insight?.feedback && <section className="panel table-panel">
            <div className="panel-heading"><div><h2>{t('Customer feedback analysis')}</h2><p>{t('Ratings submitted this month in Qatar time.')}</p></div></div>
            {insight.feedback.length ? <div className="table-scroll"><table>
              <thead><tr>{['Request category', 'Responses', 'Average rating', 'Ratings of 1 or 2'].map(label => <th key={label}>{t(label)}</th>)}</tr></thead>
              <tbody>{insight.feedback.map(row => <tr key={row.category}><td>{t(row.category)}</td>
                <td>{row.responses}</td><td>{(row.scoreTotal / row.responses).toFixed(1)} / 5</td><td>{row.lowRatings}</td>
              </tr>)}</tbody>
            </table></div> : <p className="empty">{t('No customer ratings this month.')}</p>}
          </section>}
          {insight?.findings && <section className="panel table-panel">
            <div className="panel-heading"><div><h2>{t('Repeated inspection failures')}</h2><p>{t('Criteria that failed in at least two inspections at the same location this month.')}</p></div></div>
            {insight.findings.length ? <div className="table-scroll"><table>
              <thead><tr>{['Location', 'Criterion', 'Failed inspections', 'Critical failures'].map(label => <th key={label}>{t(label)}</th>)}</tr></thead>
              <tbody>{insight.findings.map(row => <tr key={row.id}><td>{row.site}</td><td dir="auto">{row.criterion}</td>
                <td>{row.failures}</td><td>{row.critical}</td></tr>)}</tbody>
            </table></div> : <p className="empty">{t('No repeated criteria this month.')}</p>}
          </section>}
          {insight?.coverage && <section className="panel table-panel">
            <div className="panel-heading"><div><h2>{t('Seven-day staffing coverage')}</h2><p>{t('Matches open work to staff shifts by location and Qatar calendar date.')}</p></div></div>
            {insight.coverage.length ? <div className="table-scroll"><table>
              <thead><tr>{['Location', 'Date', 'Staff on roster', 'Open work orders', 'Without matching shift', 'Suggested follow-up'].map(label => <th key={label}>{t(label)}</th>)}</tr></thead>
              <tbody>{insight.coverage.map(row => <tr key={row.id}><td>{row.site}</td><td>{displayDate(row.date)}</td>
                <td>{row.staff}</td><td>{row.tasks}</td><td>{row.uncovered}</td>
                <td>{row.uncovered ? t(row.staff ? 'Review work assignments' : 'Review the shift roster') : '—'}</td></tr>)}</tbody>
            </table></div> : <p className="empty">{t('No open work orders in the next seven days.')}</p>}
          </section>}
          {insight && !insight.supply && !insight.feedback && <section className="panel"><div className="panel-heading"><div><h2>{insight.generated ? 'Draft summary' : 'Summary'}</h2><p>{insight.asOf} · {insight.matching} matching locations</p></div></div>
          <div className="operator-form"><p>{insight.summary}</p></div>
          {!!insight.sites.length && <div className="table-scroll"><table><thead><tr><th>{t('Location')}</th><th>{t('Scheduled')}</th><th>{t('Completed')}</th><th>{t('Overdue')}</th><th>{t('Failed inspections')}</th><th>{t('Overdue corrections')}</th><th>{t('Urgent requests')}</th><th>{t('Low-stock items')}</th></tr></thead>
          <tbody>{insight.sites.map((site, index) => <tr key={index}><td>{site.location}</td><td>{site.scheduled}</td><td>{site.completed}</td><td>{site.overdue}</td><td>{site.failures}</td><td>{site.corrections}</td><td>{site.urgent}</td><td>{site.lowStock}</td></tr>)}</tbody></table></div>}</section>}</>}
        {current === 'settings' && <><div className="page-heading"><div><div className="eyebrow"><i /> {t('MANAGEMENT')}</div><h1>{t('Workspace settings')}</h1><p>{t('Review workspace information and manage access.')}</p></div>{user.role === 'owner' && <button className="button primary" onClick={() => open('provision')}><Plus size={18} /> {t('Add account')}</button>}</div><section className="panel"><div className="panel-heading"><div><h2>{user.name}</h2><p>{t('Operational defaults')}</p></div></div><div className="settings-grid"><span><small>{t('Time zone')}</small>Asia/Qatar</span><span><small>{t('Currency')}</small>QAR</span><span><small>{t('Language')}</small>{locale === 'ar' ? 'العربية' : 'English'}</span><span><small>{t('Account role')}</small>{roleName(user.role)}</span>{subscription && <><span><small>{t('Plan')}</small>{t(subscription.plan)}{subscription.trial && subscription.trialEnd ? ' ' + t('trial through') + ' ' + displayDate(new Date(subscription.trialEnd).toISOString()) : ''}</span><span><small>{t('Plan limits')}</small>{subscription.sites} {t('sites')} · {subscription.employees} {t('employees')}</span></>}</div></section>{user.role === 'owner' && <section className="panel table-panel"><div className="panel-heading"><div><h2>{t('Workspace accounts')}</h2><p>{t('Provision and revoke access to this workspace.')}</p></div></div>{accounts.length ? <div className="table-scroll"><table><thead><tr><th>{t('Email')}</th><th>{t('Role')}</th><th>{t('Status')}</th><th /></tr></thead><tbody>{accounts.map(account => <tr key={account.id}><td>{account.email}</td><td>{roleName(account.role)}</td><td><Badge locale={locale} value={account.active ? account.pending ? 'Invited' : 'Active' : 'Revoked'} /></td><td> {!!account.active && account.assignable && customRoles.length > 0 && <form className="heading-actions" onSubmit={event => {
          event.preventDefault()
          void run({ action: 'assign-account-role', id: account.id, ...formValues(event.currentTarget) })
        }}><select key={account.role} name="role" aria-label={'Role for ' + account.email} defaultValue={account.role}>
          {!assignableRoles.some(item => 'custom:' + item.id === account.role) && <option value={account.role}>{roleName(account.role)}</option>}
          {account.role !== 'manager' && <option value="manager">{t('Manager')}</option>}
          {Object.entries(delegatedRoles).filter(([key]) => key !== 'team-leader' && key !== account.role).map(([key, permission]) => <option key={key} value={key}>{t(permission.label)}</option>)}
          {assignableRoles.map(item => <option key={item.id} value={'custom:' + item.id}>{item.title}</option>)}
        </select><button className="button secondary" disabled={busy}>{t('Save role')}</button></form>}{!!account.active && !!account.pending && <button className="button secondary" disabled={busy} onClick={() => void run({ action: 'reissue-invite', id: account.id }, showInvitation, '')}>{t('New link')}</button>}{!!account.active && <button className="button secondary" disabled={busy} onClick={() => { if (window.confirm('Revoke access for ' + account.email + '?')) void run({ action: 'revoke', id: account.id }) }}>{t('Revoke')}</button>}</td></tr>)}</tbody></table></div> : <div className="empty"><UsersRound size={26} /><strong>{t('No additional accounts')}</strong></div>}</section>}</>}
        {current === 'settings' && user.role === 'owner' && <section className="panel operator-form">
          <h2>{t('Custom roles')}</h2>
          <div className="heading-actions"><button className="button secondary" onClick={() => setRoleEditor('new')}>{t('New role')}</button>
            {customRoles.map(item => <button key={item.id} className="button secondary" onClick={() => setRoleEditor(item.id)}>{item.title} · {item.status}</button>)}
          </div>
          {roleEditor && <CustomRoleForm key={roleEditor} locale={locale} role={customRoles.find(item => item.id === roleEditor)} busy={busy} onSave={fields => {
            void run({ action: 'save-custom-role', id: roleEditor === 'new' ? '' : roleEditor, ...fields }, () => setRoleEditor(undefined))
          }} />}
        </section>}
        {current === 'settings' && user.role === 'owner' && !user.demo && <section className="panel operator-form">
          <h2>{t('Workspace data export')}</h2>
          <p>{t('Download operational records and attachment metadata as JSON.')}</p>
          <form className="form" onSubmit={event => {
            event.preventDefault()
            const form = event.currentTarget
            void run({ action: 'export-workspace', ...formValues(form) }, result => {
              const url = URL.createObjectURL(new Blob([JSON.stringify(result.archive, null, 2)], { type: 'application/json' }))
              const link = document.createElement('a')
              link.href = url
              link.download = 'siteops-workspace.json'
              link.click()
              window.setTimeout(() => URL.revokeObjectURL(url), 1000)
              form.reset()
            }, '')
          }}>
            {user.mfa && <label>{t('Authenticator code')}<input name="code" inputMode="numeric" pattern="[0-9]{6}" required autoComplete="one-time-code" /></label>}
            <button className="button secondary" disabled={busy}>{t('Download workspace JSON')}</button>
          </form>
        </section>}
        {current === 'settings' && snapshot.supportTickets && <section className="panel operator-form">
          <h2>{t('Platform support')}</h2>
          <form className="form" onSubmit={event => {
            event.preventDefault()
            const form = event.currentTarget
            void run({ action: 'submit-support-ticket', ...formValues(form) }, () => form.reset())
          }}>
            <label>{t('Support subject')}<input name="subject" required maxLength={120} /></label>
            <label>{t('Support message')}<textarea name="message" required maxLength={750} /></label>
            <button className="button primary" disabled={busy}>{t('Submit support ticket')}</button>
          </form>
          {snapshot.supportTickets.map(ticket => <details key={ticket.id}>
            <summary dir="auto">{ticket.subject} · {t(ticket.resolved ? 'Resolved' : 'Open')}</summary>
            <p dir="auto">{ticket.message}</p>
            {ticket.reply && <p dir="auto">{ticket.reply}</p>}
          </details>)}
        </section>}
        {current === 'settings' && snapshot.xeroIntegration && <XeroSettings key={user.id} state={snapshot.xeroIntegration} locale={locale} busy={busy} run={run} />}
        {current === 'settings' && user.role === 'owner' && !user.demo && ([
          { kind: 'accounting', path: 'accounting', enabled: snapshot.accountingIntegration, title: 'Accounting integration', description: 'Use a bearer key to export financial records by month.' },
          { kind: 'compliance', path: 'compliance', enabled: snapshot.complianceIntegration, title: 'Compliance integration', description: 'Use a bearer key to export equipment and training due dates.' },
          { kind: 'quotation', path: 'quotations', enabled: snapshot.quotationIntegration, title: 'Quotation Studio integration', description: 'Use a bearer key to import quotations as draft service contracts.' },
        ]).map(({ kind, path, enabled, title, description }) => {
          return <section className="panel operator-form" key={kind}>
            <h2>{t(title)}</h2>
            <p>{t(description)}</p>
            <code dir="ltr">/api/integrations/v1/{path}</code>
            <div className="heading-actions">
              <button className="button secondary" disabled={busy} onClick={() => {
                if (enabled && !window.confirm(t('Rotate this integration key?'))) return
                void run({ action: 'rotate-' + kind + '-key' }, result => setIntegrationKey({ account: user.id, kind, key: String(result.key) }))
              }}>{t(enabled ? 'Rotate key' : 'Create key')}</button>
              {enabled && <button className="button secondary" disabled={busy} onClick={() => {
                if (window.confirm(t('Revoke this integration key?'))) void run({ action: 'revoke-' + kind + '-key' }, () => setIntegrationKey(undefined))
              }}>{t('Revoke key')}</button>}
            </div>
            {integrationKey?.account === user.id && integrationKey.kind === kind &&
              <label>{t('Copy this key now. It is shown once.')}<input dir="ltr" readOnly value={integrationKey.key} /></label>}
          </section>
        })}
        {current === 'settings' && user.role === 'owner' && billing && (billing.checkout || billing.automatic) && <section className="panel operator-form">
          <h2>{t('Automatic subscription payments')}</h2>
          <p>{t(billing.automatic ? 'Automatic payments are enabled for future invoices.' : 'Authorize Stripe to charge a saved card for future subscription invoices.')}</p>
          {billing.automatic ? <button className="button secondary" disabled={busy} onClick={() =>
            void run({ action: 'disable-automatic-payment' })
          }>{t('Disable automatic payments')}</button> : <button className="button primary" disabled={busy} onClick={() =>
            void run({ action: 'setup-automatic-payment' }, result => { window.location.assign(String(result.url)) }, '')
          }>{t('Set up automatic payments')}</button>}
        </section>}
        {current === 'settings' && billing && billing.invoices.length > 0 && <section className="panel table-panel">
          <div className="panel-heading"><div><h2>{t('Invoices')}</h2><p>{t('Payments are confirmed after the payment provider reports settlement.')}</p></div></div>
          <div className="table-scroll"><table><thead><tr><th>Billing month</th><th>Plan</th><th>{t('Amount')}</th><th>{t('Status')}</th><th /></tr></thead><tbody>
          {billing.invoices.map(invoice => <tr key={invoice.id}><td>{invoice.period}</td><td>{invoice.plan}</td><td>{currency(invoice.amount / 100)}{invoice.tax > 0 && <small> · {t('Tax')} {currency(invoice.tax / 100)}</small>}</td><td>{t(invoice.paid ? 'Paid' : invoice.automaticStatus === 'pending' ? 'Awaiting Stripe' : 'Unpaid')}</td>
          <td>{billing.checkout && !invoice.paid && invoice.automaticStatus !== 'pending' && <button className="button primary" disabled={busy} onClick={() => void run({ action: 'start-checkout', id: invoice.id }, result => {
            if (typeof result.url === 'string') window.location.assign(result.url)
          }, '')}>{t('Pay invoice')}</button>}</td></tr>)}
          </tbody></table></div></section>}
        <footer>SiteOps by Saqrih <span>Asia/Qatar · QAR</span></footer>
      </main>
    </div>
    {(dialog || record) && <div className="modal-shade" onClick={() => { if (!busy) { setDialog(undefined); setSelected(undefined); setError('') } }}><section role="dialog" aria-modal="true" aria-label={dialog ? t('Workspace action') : record?.title} className="modal" onClick={event => event.stopPropagation()}>
      <div className="modal-heading"><div><span className="eyebrow">{dialog ? t('WORKSPACE') : t(label(record!.kind))}</span><h2>{dialog === 'training-batch' ? t('Assign training to employees') : dialog === 'notification-settings' ? t('Notification settings') : dialog === 'scan-location' ? t('Scan a location QR') : dialog === 'workspaces' ? t('Your workspaces') : dialog === 'invitation' ? t('Invitation link') : dialog === 'profile' ? user.name : dialog === 'activity' ? t('Recent activity') : dialog === 'notifications' ? t('Notifications') : dialog === 'provision' ? t('Add an account') : dialog === 'publish-report' ? t('Publish service report') : dialog && modules[dialog] ? (locale === 'ar' ? t('Create') : 'New') + ' ' + t(modules[dialog].singular) : record?.title}</h2></div><button className="icon-button" aria-label={t('Close dialog')} onClick={() => { setDialog(undefined); setSelected(undefined); setError('') }}><X size={22} /></button></div>
      {error && <div className="alert" role="alert">{t(error)}</div>}
      {dialog === 'scan-location' && <QrScanner translate={t} />}
      {dialog === 'workspaces' && <div className="form">
        {snapshot.workspaces.map(workspace => <button key={workspace.id} type="button" className="button secondary" disabled={busy || workspace.id === user.id} onClick={() =>
          void run({ action: 'switch-workspace', id: workspace.id }, () => { setDialog(undefined); navigate('overview') }, '')
        }>{workspace.name} · {workspace.role}{workspace.id === user.id ? ' · Current workspace' : ''}</button>)}
        {!user.demo && <form className="form" onSubmit={event => {
          event.preventDefault()
          void run({ action: 'create-workspace', ...formValues(event.currentTarget) }, () => { setDialog(undefined); navigate('overview') }, 'Workspace created.')
        }}><label>{t('New company name')}<input name="name" required minLength={2} maxLength={100} /></label>
        <button className="button primary" disabled={busy}>Create workspace</button></form>}
      </div>}
      {dialog === 'training-batch' && <form className="form" onSubmit={event => {
        event.preventDefault()
        const fields = new FormData(event.currentTarget)
        void run({ action: 'assign-training-batch', ...Object.fromEntries(fields), employees: fields.getAll('employees') }, result => {
          setDialog(undefined)
          setNotice(String(result.count) + ' new training assignment(s).')
        }, '')
      }}>
        <label>Course name<input name="title" required maxLength={250} /></label>
        <label>{t('Active employees')}<select name="employees" multiple required size={6}>{rows('workforce').filter(item => item.status === 'Active').map(item => <option key={item.id} value={item.id}>{item.title} · {item.data.team}</option>)}</select></label>
        <label>Expiry date<input name="date" type="date" defaultValue={today} required /></label>
        <label>Passing score (%)<input name="passingScore" type="number" min={0} max={100} /></label>
        <label>{t('Renew after (days)')}<input name="renewAfterDays" type="number" min={30} max={3650} /></label>
        <button className="button primary" disabled={busy}>{t('Assign training')}</button>
      </form>}
      {dialog === 'notification-settings' && snapshot.notificationSettings && <form className="form" onSubmit={event => {
        event.preventDefault()
        const form = formValues(event.currentTarget)
        void run({ action: 'notification-settings', enabled: form.email === 'on', quietStart: Number(form.quietStart), quietEnd: Number(form.quietEnd) }, () => setDialog('profile'), 'Notification settings saved.')
      }}><label className="check-label"><input type="checkbox" name="email" defaultChecked={snapshot.notificationSettings.email} /> Email new notifications</label>
        <p>{t('Quiet hours use Qatar local time. Use the same hour for both values to disable quiet hours.')}</p>
        <label>{t('Quiet hours start')}<input type="number" name="quietStart" min={0} max={23} required defaultValue={snapshot.notificationSettings.quietStart} /></label>
        <label>{t('Quiet hours end')}<input type="number" name="quietEnd" min={0} max={23} required defaultValue={snapshot.notificationSettings.quietEnd} /></label>
        <button className="button primary" disabled={busy}>{t('Save notification settings')}</button>
      </form>}
      {dialog === 'invitation' && <div className="form"><p>{t('Share this one-time link with the intended recipient. It expires in 24 hours.')}</p><label>{t('Invitation link')}<input readOnly value={invitation} onFocus={event => event.currentTarget.select()} /></label></div>}
      {dialog === 'profile' && (['google', 'microsoft'] as const).map(provider => {
        const linked = provider === 'google' ? snapshot.googleLinked : snapshot.microsoftLinked
        if (linked === undefined) return null
        const label = provider === 'google' ? 'Google' : 'Microsoft'
        return <section key={provider} className="action-form"><h3>{t(label + ' sign-in')}</h3>
          {linked ? <button className="button secondary" disabled={busy} onClick={() => {
            if (window.confirm(t('Unlink this ' + label + ' account?'))) void run({ action: 'unlink-' + provider })
          }}>{t('Unlink ' + label)}</button> : <form className="form" onSubmit={event => {
            event.preventDefault()
            void run({ action: 'link-' + provider, ...formValues(event.currentTarget) }, result => { window.location.assign(String(result.url)) }, '')
          }}><label>{t('Current password')}<input type="password" name="password" required autoComplete="current-password" maxLength={128} /></label>
            <button className="button secondary" disabled={busy}>{t('Link ' + label + ' account')}</button>
          </form>}
        </section>
      })}
      {dialog === 'profile' && snapshot.whatsapp && <section className="action-form">
        <h3>{t('WhatsApp notifications')}</h3>
        {snapshot.whatsapp.connected ? <button type="button" className="button secondary" disabled={busy} onClick={() =>
          void run({ action: 'disconnect-whatsapp' }, () => setWhatsAppLink(undefined))}>{t('Disconnect WhatsApp')}</button> :
          <button type="button" className="button secondary" disabled={busy} onClick={() =>
            void run({ action: 'link-whatsapp' }, result => setWhatsAppLink({ account: user.id, url: String(result.url) }), '')}>{t('Link WhatsApp')}</button>}
        {!snapshot.whatsapp.connected && whatsappLink?.account === user.id && <p>
          <a href={whatsappLink.url} target="_blank" rel="noopener noreferrer">{t('Send the verification message in WhatsApp')}</a>
          {' · '}{t('Refresh SiteOps after sending the message.')}
        </p>}
      </section>}
      {dialog === 'profile' && snapshot.pushKey && <PushControls key={user.id} account={user.id} publicKey={snapshot.pushKey} translate={t} />}
      {dialog === 'profile' && <div className="form">{snapshot.notificationSettings?.enabled && <button className="button secondary" onClick={() => open('notification-settings')}>{t('Notification settings')}</button>}{user.role === 'employee' && <a href="/field" className="button secondary">Offline assignments</a>}<p>{user.demo ? 'Synthetic demo workspace' : user.email} · {user.role}</p>{!user.demo && <form className="form" onSubmit={event => {
        event.preventDefault()
        const action = user.mfa ? 'mfa-disable' : totpSecret ? 'mfa-confirm' : 'mfa-start'
        void run({ action, ...formValues(event.currentTarget) }, result => setTotpSecret(typeof result.secret === 'string' ? result.secret : ''), action === 'mfa-start' ? '' : 'Authenticator settings saved.')
      }}><h3>{t('Authenticator app')}</h3><label>{t('Current password')}<input required name="password" type="password" maxLength={128} autoComplete="current-password" /></label>
      {totpSecret && <label>{t('Setup key')}<input readOnly value={totpSecret} onFocus={event => event.currentTarget.select()} /><small>{t('Add a time-based account in your authenticator app using this key.')}</small></label>}
      {(user.mfa || totpSecret) && <label>{t('Authenticator code')}<input name="code" inputMode="numeric" pattern="[0-9]{6}" required autoComplete="one-time-code" /></label>}
      <button className="button secondary" disabled={busy}>{user.mfa ? 'Disable authenticator' : totpSecret ? 'Confirm authenticator' : 'Set up authenticator'}</button></form>}
      <button className="button secondary" disabled={busy} onClick={() => void run({ action: 'logout' }, undefined, '')}><LogOut size={17} /> Sign out</button></div>}
      {dialog === 'notifications' && <><div className="activity-list">{notifications.length ? notifications.map(item => <div key={item.id}><Bell size={17} /><div>{item.read ? translateNotification(locale, item.message) : <strong>{translateNotification(locale, item.message)}</strong>}<span>{displayDate(item.created)}</span></div></div>) : <p>{t('You have no notifications.')}</p>}</div><div className="form-footer">{notifications.some(item => !item.read) && <button className="button secondary" disabled={busy} onClick={() => void run({ action: 'read-notifications' }, undefined, '')}>{t('Mark all read')}</button>}{(manager || user.role === 'auditor') && <button className="button secondary" onClick={() => open('activity')}>{t('Audit activity')}</button>}</div></>}
      {dialog === 'activity' && <div className="activity-list">{events.length ? events.map((event, index) => <div key={index}><Activity size={17} /><div><strong>{event.action.replaceAll(':', ' · ')}</strong><span>{named(event.entry) !== '—' ? named(event.entry) + ' · ' : ''}{displayDate(event.at)}</span></div></div>) : <p>{t('No recent activity.')}</p>}</div>}
      {dialog === 'publish-report' && <form className="form" onSubmit={event => { event.preventDefault(); void run({ action: 'publish-report', ...formValues(event.currentTarget) }, () => setDialog(undefined), 'Service report published.') }}><label>{t('Location')}<select name="site" required defaultValue=""><option value="" disabled>{t('Select a location')}</option>{sites.map(site => <option key={site.id} value={site.id}>{site.title}</option>)}</select></label><label>{t('Start date')}<input name="start" type="date" required defaultValue={today} /></label><label>{t('End date')}<input name="end" type="date" required defaultValue={today} /></label><button className="button primary" disabled={busy}>{t('Publish to customer')}</button></form>}
      {dialog === 'provision' && <form className="form" onSubmit={event => { event.preventDefault(); const fields = new FormData(event.currentTarget); void run({ action: 'invite', ...Object.fromEntries(fields), ...(selectionRole === 'supervisor' ? { scope: fields.getAll('scope') } : {}) }, showInvitation, '') }}><label>{t('Account role')}<select name="role" value={selectionRole} onChange={event => setSelectionRole(event.target.value)}><option value="employee">{t('Employee')}</option><option value="customer">{t('Customer')}</option><option value="manager">{t('Manager')}</option><option value="supervisor">{t('Site supervisor')}</option>{Object.entries(delegatedRoles).map(([role, permission]) => <option key={role} value={role}>{t(permission.label)}</option>)}{assignableRoles.map(item => <option key={item.id} value={'custom:' + item.id}>{item.title}</option>)}</select></label>{['employee','customer','supervisor'].includes(selectionRole) && <label>{t(selectionRole === 'supervisor' ? 'Assigned locations' : 'Access scope')}<select key={selectionRole} name="scope" required multiple={selectionRole === 'supervisor'} defaultValue={selectionRole === 'supervisor' ? [] : ''}>{selectionRole !== 'supervisor' && <option value="" disabled>{t('Select a record')}</option>}{rows(selectionRole === 'employee' ? 'workforce' : selectionRole === 'supervisor' ? 'sites' : 'customers').map(row => <option key={row.id} value={row.id}>{row.title}</option>)}</select></label>}{selectionRole === 'team-leader' && <label>{t('Assigned team')}<select name="scope" required defaultValue=""><option value="">{t('Select a team')}</option>{[...new Set(rows('workforce').filter(item => item.status === 'Active').map(item => item.data.team))].sort().map(team => <option key={team}>{team}</option>)}</select></label>}<label>{t('Email')}<input name="email" type="email" required /></label><button className="button primary" disabled={busy}>{t('Create invitation')}</button></form>}
      {dialog && modules[dialog] && <form className="form" onSubmit={createForm}>{modules[dialog].fields.filter(field => !(dialog === 'inspections' && ((inspectionTemplate && ['score','critical'].includes(field.key)) || (reinspection && field.key === 'work')))).map(field => dialog === 'checklists' && field.key === 'items' ? <ChecklistDraft key={field.key} locale={locale} label={t(field.label)} /> : <label key={field.key}>{t(field.label)}{field.optional && <small>{t('Optional')}</small>}{field.source || field.options ? <select name={field.key} required={!field.optional || (dialog === 'inspections' && !inspectionTemplate && field.key === 'critical')} defaultValue={dialog === 'inspections' && field.key === 'template' ? undefined : ''} value={dialog === 'inspections' && field.key === 'template' ? inspectionTemplate : undefined} onChange={dialog === 'inspections' && field.key === 'template' ? event => setInspectionTemplate(event.target.value) : undefined} disabled={dialog === 'inspections' && field.key === 'template' && !!reinspection}><option value="">{field.optional ? t('None') : t('Select') + ' ' + (locale === 'ar' ? t(field.label) : field.label.toLowerCase())}</option>{field.options?.map(option => <option key={option} value={option}>{t(option)}</option>)}{field.source && rows(field.source).map(row => <option key={row.id} value={row.id}>{row.title}</option>)}</select> : field.type === 'textarea' ? <textarea name={field.key} required={!field.optional} maxLength={4000} /> : <input name={field.key} type={field.type === 'money' ? 'text' : field.type ?? 'text'} inputMode={field.type === 'money' ? 'decimal' : undefined} required={!field.optional} min={field.type === 'number' ? 0 : undefined} maxLength={250} defaultValue={field.type === 'date' ? today : undefined} />}</label>)}{dialog === 'requests' && <RequestTriage translate={t} />}{dialog === 'purchase-orders' && <PurchaseLineInputs stock={rows('inventory')} translate={t} />}{dialog === 'inspections' && inspectionTemplate && inspectionCriteria(entries.find(item => item.id === inspectionTemplate)?.data.criteria ?? '').map((criterion, index) => <label key={inspectionTemplate + index}>{criterion.title} · {criterion.weight}{criterion.level === 'critical' ? ' · ' + t('Critical') : ''}<select name="criterion" required defaultValue=""><option value="">{t('Select result')}</option><option value="pass">{t('Pass')}</option><option value="fail">{t('Fail')}</option></select></label>)}<div className="form-footer"><button type="button" className="button secondary" onClick={() => setDialog(undefined)}>{t('Cancel')}</button><button className="button primary" disabled={busy}><Plus size={17} /> {t('Create')} {t(modules[dialog].singular)}</button></div></form>}
      {!dialog && record && <><Badge locale={locale} value={record.status} /><dl className="record-data">{modules[record.kind].fields.filter(field => field.key !== 'title' && record.data[field.key]).map(field => <div key={field.key}><dt>{t(field.label)}</dt><dd>{field.source ? named(record.data[field.key]) : field.type === 'money' ? currency(toMinor(record.data[field.key]) / 100) : record.data[field.key]}</dd></div>)}{(record.data.version || record.data.checklistVersion) && <div><dt>{t('Checklist version')}</dt><dd>{record.data.version || record.data.checklistVersion}</dd></div>}{record.data.resolution && <div><dt>{t('Resolution')}</dt><dd>{record.data.resolution}</dd></div>}</dl>{recordActions(record)}</>}
    </section></div>}
  </div>
}
