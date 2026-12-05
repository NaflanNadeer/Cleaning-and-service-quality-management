'use client'

import { useEffect, useState, type FormEvent } from 'react'

type PlatformData = {
  tenants: { id: string; name: string; plan: string; trialEnd: number | null }[]
  invoices: { id: string; name: string; plan: string; amount: number; period: string; paid: string | null; reference: string | null }[]
}

export default function Platform() {
  const [data, setData] = useState<PlatformData>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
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
  const code = <label>Authenticator code<input name="code" inputMode="numeric" pattern="[0-9]{6}" required autoComplete="one-time-code" /></label>
  const workspace = <label>Workspace<select name="tenant" required defaultValue=""><option value="">Choose workspace</option>{data?.tenants.map(tenant => <option key={tenant.id} value={tenant.id}>{tenant.name} · {tenant.plan}</option>)}</select></label>
  return <main className="main"><div className="page-heading"><div><h1>Platform administration</h1><p>Manage subscriptions and reconcile externally received payments.</p></div><a href="/" className="button secondary">Return to workspace</a></div>
    {error && <div className="alert" role="alert">{error}</div>}
    {data && <><div className="dashboard-grid"><section className="panel operator-form"><h2>Change a plan</h2><form className="form" onSubmit={event => void submit(event, 'set-plan')}>{workspace}<label>Plan<select name="plan"><option>Starter</option><option>Professional</option><option>Business</option></select></label>{code}<button className="button primary" disabled={busy}>Save plan</button></form></section>
    <section className="panel operator-form"><h2>Issue an invoice</h2><form className="form" onSubmit={event => void submit(event, 'invoice')}>{workspace}<label>Billing month<input type="month" name="period" required /></label>{code}<button className="button primary" disabled={busy}>Issue invoice</button></form></section></div>
    <section className="panel"><div className="panel-heading"><h2>Invoice ledger</h2></div><div className="table-scroll"><table><thead><tr><th>Workspace</th><th>Billing month</th><th>Plan</th><th>QAR</th><th>Payment</th></tr></thead><tbody>{data.invoices.map(invoice => <tr key={invoice.id}><td>{invoice.name}</td><td>{invoice.period}</td><td>{invoice.plan}</td><td>{(invoice.amount / 100).toFixed(2)}</td><td>{invoice.paid ? 'Paid · ' + invoice.reference : 'Unpaid'}</td></tr>)}</tbody></table></div></section>
    {data.invoices.some(invoice => !invoice.paid) && <section className="panel operator-form"><h2>Record a payment</h2><form className="form" onSubmit={event => void submit(event, 'mark-paid')}><label>Invoice<select name="id" required defaultValue=""><option value="">Choose an unpaid invoice</option>{data.invoices.filter(invoice => !invoice.paid).map(invoice => <option key={invoice.id} value={invoice.id}>{invoice.name} · {invoice.period}</option>)}</select></label><label>External payment reference<input name="reference" required maxLength={120} /></label>{code}<button className="button primary" disabled={busy}>Record payment</button></form></section>}</>}
  </main>
}
