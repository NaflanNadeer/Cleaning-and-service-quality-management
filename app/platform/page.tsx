'use client'

import { translate, type Locale } from '../../lib/locale'
import { useEffect, useState, type FormEvent } from 'react'

type PlatformData = {
  asOf: string
  neonRecoveryAvailable: boolean
  announcement: { message: string; published: string } | null
  scheduledJobs: { source: 'cron' | 'worker' | 'sqlite-backup'; started: string; finished: string | null; result: string; lastSuccess: string | null }[]
  supportTickets: { id: string; workspace: string; subject: string; message: string; reply: string | null; resolved: string | null }[]
  subscriptions: { plan: string; workspaces: number; trials: number }[]
  tenants: { id: string; name: string; plan: string; trialEnd: number | null; recurringBilling: number; taxRate: number; siteLimit: number | null; employeeLimit: number | null; customerReports: number | null; intelligence: number | null; activeSites: number; activeEmployees: number; fileBytes: number; aiToday: number }[]
  jurisdictionRates?: { jurisdiction: string; period: string; rate: number }[]
  jurisdictionAssignments?: { tenant: string; name: string; jurisdiction: string; period: string }[]
  taxSchedule?: { tenant: string; name: string; period: string; rate: number }[]
  invoices: { id: string; name: string; plan: string; amount: number; period: string; paid: string | null; reference: string | null; tax: number; jurisdiction?: string | null }[]
}

export default function Platform() {
  const [locale, setLocale] = useState<Locale>('en')
  const t = (value: string) => translate(locale, value)
  useEffect(() => { if (localStorage.getItem('siteops-locale') === 'ar') setLocale('ar') }, [])
  useEffect(() => {
    document.documentElement.lang = locale
    document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr'
  }, [locale])
  const [data, setData] = useState<PlatformData>()
  const [error, setError] = useState('')
  const [entitlementTenant, setEntitlementTenant] = useState('')
  const [busy, setBusy] = useState(false)
  const [neonRecovery, setNeonRecovery] = useState<{ retentionSeconds: number; checkedAt: string }>()
  const [neonChecking, setNeonChecking] = useState(false)
  const [neonError, setNeonError] = useState(false)
  async function checkNeonRecovery() {
    setNeonChecking(true)
    setNeonError(false)
    setNeonRecovery(undefined)
    try {
      const response = await fetch('/api/platform?neon-recovery=1', { cache: 'no-store' })
      if (!response.ok) throw new Error()
      setNeonRecovery((await response.json()).recovery)
    } catch {
      setNeonError(true)
    } finally {
      setNeonChecking(false)
    }
  }
  async function refresh() {
    const response = await fetch('/api/platform', { cache: 'no-store' })
    const body = await response.json()
    if (!response.ok) throw new Error(body.error)
    setData(body)
  }
  useEffect(() => { void refresh().catch(error => setError(error.message)) }, [])
  async function submit(event: FormEvent<HTMLFormElement>, action: string) {
    event.preventDefault()
    const form = event.currentTarget
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/platform', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...Object.fromEntries(new FormData(form)) }),
      })
      if (!response.ok) throw new Error((await response.json()).error)
      form.reset()
      await refresh()
    } catch (error) { setError((error as Error).message) }
    finally { setBusy(false) }
  }
  const numbers = new Intl.NumberFormat(locale === 'ar' ? 'ar-QA' : 'en-QA', { maximumFractionDigits: 2 })
  const dateTime = new Intl.DateTimeFormat(locale === 'ar' ? 'ar-QA' : 'en-GB', { timeZone: 'Asia/Qatar', dateStyle: 'medium', timeStyle: 'short' })
  const jobTime = (value: string | null) => value ? dateTime.format(new Date(value)) : '—'
  const entitlement = data?.tenants.find(tenant => tenant.id === entitlementTenant)
  const featureValue = (value: number | null | undefined) => value == null ? '' : value ? 'yes' : 'no'
  const code = <label>{t('Authenticator code')}<input name="code" inputMode="numeric" pattern="[0-9]{6}" required autoComplete="one-time-code" /></label>
  const workspace = <label>{t('Workspace')}<select name="tenant" required defaultValue=""><option value="">{t('Choose workspace')}</option>{data?.tenants.map(tenant => <option key={tenant.id} value={tenant.id}>{tenant.name} · {t(tenant.plan)}</option>)}</select></label>
  return <main className="main"><div className="page-heading"><div><h1>{t('Platform administration')}</h1><p>{t('Manage subscriptions and reconcile externally received payments.')}</p></div><a href="/" className="button secondary">{t('Return to workspace')}</a></div>
    {error && <div className="alert" role="alert">{t(error)}</div>}
    {data && <>
    {data.neonRecoveryAvailable && <section className="panel operator-form">
      <h2>{t('Neon recovery settings')}</h2>
      <button type="button" className="button secondary" disabled={neonChecking} onClick={() => void checkNeonRecovery()}>
        {t(neonChecking ? 'Checking recovery settings…' : 'Check configured recovery window')}
      </button>
      {neonError && <p role="alert">{t('Neon recovery settings could not be verified.')}</p>}
      {neonRecovery && <p role="status">{t('Configured retention in hours')} · {numbers.format(neonRecovery.retentionSeconds / 3600)}
        {' · '}{t('Checked at')} {jobTime(neonRecovery.checkedAt)}</p>}
    </section>}
    <section className="panel table-panel">
      <div className="panel-heading"><div><h2>{t('Background jobs and backups')}</h2><p>Asia/Qatar</p></div></div>
      {data.scheduledJobs.length ? <div className="table-scroll"><table>
        <thead><tr>{['Job source', 'Status', 'Last start', 'Last finish', 'Last success'].map(label => <th key={label}>{t(label)}</th>)}</tr></thead>
        <tbody>{data.scheduledJobs.map(job => <tr key={job.source}>
          <td>{t(job.source === 'cron' ? 'Vercel Cron' : job.source === 'worker' ? 'Background worker' : 'SQLite backup')}</td>
          <td>{t(job.result)}</td><td>{jobTime(job.started)}</td><td>{jobTime(job.finished)}</td><td>{jobTime(job.lastSuccess)}</td>
        </tr>)}</tbody>
      </table></div> : <p className="empty">{t('No job or backup runs recorded.')}</p>}
    </section>
    <section className="panel operator-form">
      <h2>{t('Platform announcement')}</h2>
      {data.announcement && <p dir="auto">{data.announcement.message}</p>}
      <form className="form" onSubmit={event => void submit(event, 'publish-announcement')}>
        <label>{t('Announcement message')}<textarea name="message" required maxLength={500} /></label>
        {code}<button className="button primary" disabled={busy}>{t('Publish announcement')}</button>
      </form>
      {data.announcement && <form className="form" onSubmit={event => void submit(event, 'clear-announcement')}>
        {code}<button className="button secondary" disabled={busy}>{t('Clear announcement')}</button>
      </form>}
    </section>
    <section className="panel operator-form">
      <h2>{t('Platform support')}</h2>
      {!data.supportTickets.length && <p>{t('No support tickets.')}</p>}
      {data.supportTickets.map(ticket => <details key={ticket.id}>
        <summary dir="auto">{ticket.workspace} · {ticket.subject} · {t(ticket.resolved ? 'Resolved' : 'Open')}</summary>
        <p dir="auto">{ticket.message}</p>
        {ticket.resolved ? <p dir="auto">{ticket.reply}</p> : <form className="form" onSubmit={event => void submit(event, 'resolve-support-ticket')}>
          <input type="hidden" name="id" value={ticket.id} />
          <label>{t('Support reply')}<textarea name="reply" required maxLength={750} /></label>
          {code}<button className="button secondary" disabled={busy}>{t('Reply and resolve')}</button>
        </form>}
      </details>)}
    </section>
    <div className="dashboard-grid">
      <section className="panel table-panel">
        <div className="panel-heading"><h2>{t('Subscription distribution')}</h2></div>
        <div className="table-scroll"><table><thead><tr>{['Plan', 'Workspaces', 'Active trials'].map(label => <th key={label}>{t(label)}</th>)}</tr></thead>
          <tbody>{data.subscriptions.map(group => <tr key={group.plan}><td>{t(group.plan)}</td><td>{numbers.format(group.workspaces)}</td><td>{numbers.format(group.trials)}</td></tr>)}</tbody>
        </table></div>
      </section>
      <section className="panel table-panel">
        <div className="panel-heading"><div><h2>{t('Workspace usage')}</h2><p>{data.asOf} · Asia/Qatar</p></div></div>
        <div className="table-scroll"><table><thead><tr>{['Workspace', 'Active sites', 'Active employees', 'Attachments (MiB)', 'AI requests today'].map(label => <th key={label}>{t(label)}</th>)}</tr></thead>
          <tbody>{data.tenants.map(tenant => <tr key={tenant.id}><td>{tenant.name}</td><td>{numbers.format(tenant.activeSites)}</td>
            <td>{numbers.format(tenant.activeEmployees)}</td><td>{numbers.format(tenant.fileBytes / 1_048_576)}</td><td>{numbers.format(tenant.aiToday)}</td></tr>)}</tbody>
        </table></div>
      </section>
    </div>
    <div className="dashboard-grid"><section className="panel operator-form"><h2>{t('Change a plan')}</h2><form className="form" onSubmit={event => void submit(event, 'set-plan')}>{workspace}<label>{t('Plan')}<select name="plan"><option value="Starter">{t('Starter')}</option><option value="Professional">{t('Professional')}</option><option value="Business">{t('Business')}</option></select></label>{code}<button className="button primary" disabled={busy}>{t('Save plan')}</button></form></section><section className="panel operator-form"><h2>{t('Recurring billing')}</h2><form className="form" onSubmit={event => void submit(event, 'recurring-billing')}>{workspace}<label>{t('Monthly invoice generation')}<select name="enabled" required defaultValue=""><option value="" disabled>{t('Choose a setting')}</option><option value="yes">{t('Enabled')}</option><option value="no">{t('Disabled')}</option></select></label>{code}<button className="button primary" disabled={busy}>{t('Save billing setting')}</button></form><p>{t('Workspaces enabled')} · {data.tenants.filter(tenant => tenant.recurringBilling).length}</p></section>
    <section className="panel operator-form"><h2>{t('Workspace entitlements')}</h2>
      <form className="form" onSubmit={event => void submit(event, 'set-entitlements')}>
        <label>{t('Workspace')}<select name="tenant" required value={entitlementTenant} onChange={event => setEntitlementTenant(event.target.value)}>
          <option value="">{t('Choose workspace')}</option>{data.tenants.map(tenant => <option key={tenant.id} value={tenant.id}>{tenant.name}</option>)}
        </select></label>
        <fieldset key={JSON.stringify(entitlement)} className="form" disabled={!entitlement}>
          <label>{t('Site limit')}<input name="siteLimit" type="number" min={0} step={1} defaultValue={entitlement?.siteLimit ?? ''} placeholder={t('Plan default')} /></label>
          <label>{t('Employee limit')}<input name="employeeLimit" type="number" min={0} step={1} defaultValue={entitlement?.employeeLimit ?? ''} placeholder={t('Plan default')} /></label>
          {(['customerReports', 'intelligence'] as const).map(field => <label key={field}>{t(field === 'customerReports' ? 'Customer report publishing' : 'Operations intelligence')}
            <select name={field} defaultValue={featureValue(entitlement?.[field])}>
              <option value="">{t('Plan default')}</option><option value="yes">{t('Enabled')}</option><option value="no">{t('Disabled')}</option>
            </select>
          </label>)}{code}
          <button className="button primary" disabled={busy}>{t('Save entitlements')}</button>
        </fieldset>
      </form>
    </section>
    <section className="panel operator-form"><h2>{t('Invoice tax')}</h2><form className="form" onSubmit={event => void submit(event, (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'clear' ? 'clear-billing-tax' : 'billing-tax')}>
      <label>{t('Workspace')}<select name="tenant" required defaultValue=""><option value="">{t('Choose workspace')}</option>
        {data.tenants.map(tenant => <option key={tenant.id} value={tenant.id}>{tenant.name} · {tenant.taxRate / 100}%</option>)}</select></label>
      <label>{t('Tax rate (%)')}<input name="rate" type="number" min={0} max={999.99} step={0.01} required /></label>
      <label>{t('Tax effective month')}<input name="effectivePeriod" type="month" /></label>
      <p>{t('Leave the month blank to set the default rate.')}</p>
      {code}<button className="button primary" disabled={busy}>{t('Save tax rate')}</button>
      <button type="submit" value="clear" formNoValidate className="button secondary" disabled={busy}>{t('Remove workspace tax override')}</button>
    </form></section>
    <section className="panel operator-form"><h2>{t('Jurisdiction tax rates')}</h2>
      <form className="form" onSubmit={event => void submit(event, 'billing-jurisdiction-rate')}>
        <label>{t('Billing jurisdiction code')}<input name="jurisdiction" maxLength={11} placeholder="QA" required dir="ltr" /></label>
        <label>{t('Tax effective month')}<input name="effectivePeriod" type="month" required /></label>
        <label>{t('Tax rate (%)')}<input name="rate" type="number" min={0} max={999.99} step={0.01} required /></label>
        {code}<button className="button primary" disabled={busy}>{t('Save tax rate')}</button>
      </form>
    </section>
    <section className="panel operator-form"><h2>{t('Workspace billing jurisdiction')}</h2>
      <form className="form" onSubmit={event => void submit(event, 'billing-jurisdiction-assignment')}>
        {workspace}
        <label>{t('Billing jurisdiction code')}<input name="jurisdiction" maxLength={11} placeholder="QA" dir="ltr" /></label>
        <label>{t('Tax effective month')}<input name="effectivePeriod" type="month" required /></label>
        <p>{t('A blank code clears the jurisdiction starting in the selected month. Workspace tax overrides take precedence.')}</p>
        {code}<button className="button primary" disabled={busy}>{t('Save billing jurisdiction')}</button>
      </form>
    </section>
    <section className="panel operator-form"><h2>{t('Issue an invoice')}</h2><form className="form" onSubmit={event => void submit(event, 'invoice')}>{workspace}<label>{t('Billing month')}<input type="month" name="period" required /></label>{code}<button className="button primary" disabled={busy}>{t('Issue invoice')}</button></form></section></div>
    {!!data.taxSchedule?.length && <section className="panel"><div className="panel-heading"><h2>{t('Scheduled tax rates')}</h2></div>
      <div className="table-scroll"><table><thead><tr>{['Workspace', 'Tax effective month', 'Tax rate (%)'].map(label => <th key={label}>{t(label)}</th>)}</tr></thead>
        <tbody>{data.taxSchedule.map(rule => <tr key={rule.tenant + rule.period}><td>{rule.name}</td><td>{rule.period}</td><td>{numbers.format(rule.rate / 100)}</td></tr>)}</tbody>
      </table></div></section>}
    {!!data.jurisdictionRates?.length && <section className="panel"><div className="panel-heading"><h2>{t('Jurisdiction tax rates')}</h2></div>
      <div className="table-scroll"><table><thead><tr>{['Billing jurisdiction code', 'Tax effective month', 'Tax rate (%)'].map(label => <th key={label}>{t(label)}</th>)}</tr></thead>
        <tbody>{data.jurisdictionRates.map(rule => <tr key={rule.jurisdiction + rule.period}><td><bdi>{rule.jurisdiction}</bdi></td><td>{rule.period}</td><td>{numbers.format(rule.rate / 100)}</td></tr>)}</tbody>
      </table></div></section>}
    {!!data.jurisdictionAssignments?.length && <section className="panel"><div className="panel-heading"><h2>{t('Billing jurisdiction assignments')}</h2></div>
      <div className="table-scroll"><table><thead><tr>{['Workspace', 'Billing jurisdiction code', 'Tax effective month'].map(label => <th key={label}>{t(label)}</th>)}</tr></thead>
        <tbody>{data.jurisdictionAssignments.map(rule => <tr key={rule.tenant + rule.period}><td>{rule.name}</td><td><bdi>{rule.jurisdiction || '—'}</bdi></td><td>{rule.period}</td></tr>)}</tbody>
      </table></div></section>}
    <section className="panel"><div className="panel-heading"><h2>{t('Invoice ledger')}</h2></div><div className="table-scroll"><table><thead><tr><th>{t('Workspace')}</th><th>{t('Billing month')}</th><th>{t('Plan')}</th><th>{t('Tax (QAR)')}</th><th>{t('Billing jurisdiction code')}</th><th>{t('QAR')}</th><th>{t('Payment')}</th></tr></thead><tbody>{data.invoices.map(invoice => <tr key={invoice.id}><td>{invoice.name}</td><td>{invoice.period}</td><td>{t(invoice.plan)}</td><td>{(invoice.tax / 100).toFixed(2)}</td><td><bdi>{invoice.jurisdiction || '—'}</bdi></td><td>{(invoice.amount / 100).toFixed(2)}</td><td>{invoice.paid ? t('Paid') + ' · ' + invoice.reference : t('Unpaid')}</td></tr>)}</tbody></table></div></section>
    {data.invoices.some(invoice => !invoice.paid) && <section className="panel operator-form"><h2>{t('Record a payment')}</h2><form className="form" onSubmit={event => void submit(event, 'mark-paid')}><label>{t('Invoice')}<select name="id" required defaultValue=""><option value="">{t('Choose an unpaid invoice')}</option>{data.invoices.filter(invoice => !invoice.paid).map(invoice => <option key={invoice.id} value={invoice.id}>{invoice.name} · {invoice.period}</option>)}</select></label><label>{t('External payment reference')}<input name="reference" required maxLength={120} /></label>{code}<button className="button primary" disabled={busy}>{t('Record payment')}</button></form></section>}</>}
  </main>
}
