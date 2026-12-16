import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { Actor } from './auth'
import { add, audit, entries, entry, transaction, update } from './db'
import { accessible, requireThat } from './operations'
import { minorUnits } from './contract-metrics'
import type { Entry } from './catalog'
import { supplierCreditTotal, type InvoiceLine } from './purchasing'
import { nextReportingMonth } from './contract-forecast'

type Credentials = { clientId: string; clientSecret: string }
type XeroInvoice = { id: string; reference: string; date: string; status: string; amountMinor: number; dueMinor: number }
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const encryptionKey = () => /^[a-f0-9]{64}$/i.test(process.env.SITEOPS_INTEGRATION_KEY ?? '') ? Buffer.from(process.env.SITEOPS_INTEGRATION_KEY!, 'hex') : undefined
export const xeroAvailable = () => !!encryptionKey()

export function xeroConnection(tenant: string) {
  return entries(tenant).find(row => row.kind === 'xero-connection' && row.status === 'Active')
}

export function configureXero(user: Actor, input: Record<string, unknown>) {
  requireThat(user.role === 'owner' && !user.demo, 'Permission denied.', 403)
  const { clientId, clientSecret } = input
  const key = encryptionKey()
  requireThat(key, 'Integration encryption is not configured.', 503)
  requireThat(typeof clientId === 'string' && /^[a-zA-Z0-9_-]{12,128}$/.test(clientId) &&
    typeof clientSecret === 'string' && /^[!-~]{12,256}$/.test(clientSecret), 'Enter valid Xero Custom Connection credentials.')
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(user.tenant))
  const encrypted = Buffer.concat([cipher.update(JSON.stringify({ clientId, clientSecret })), cipher.final()])
  disconnectXero(user, false)
  const id = add(user.tenant, 'xero-connection', 'Xero connection', 'Active', {
    nonce: nonce.toString('hex'), tag: cipher.getAuthTag().toString('hex'), encrypted: encrypted.toString('hex'), writeDrafts: input.writeDrafts === 'on' ? 'true' : 'false',
  })
  audit(user.tenant, user.id, 'integration:xero-connected', id)
}

export function disconnectXero(user: Actor, recordAudit = true) {
  requireThat(user.role === 'owner' && !user.demo, 'Permission denied.', 403)
  const existing = xeroConnection(user.tenant)
  if (existing) {
    update(user.tenant, { ...existing, status: 'Revoked', data: {} })
    if (recordAudit) audit(user.tenant, user.id, 'integration:xero-disconnected', existing.id)
  }
}

export function parseXeroBills(response: unknown): XeroInvoice[] {
  const invoices = (response as { Invoices?: unknown } | null)?.Invoices
  if (!Array.isArray(invoices)) throw new Error('Invalid Xero invoice response.')
  return invoices.flatMap((bill: Record<string, unknown> | null) => {
    if (!bill || bill.Type !== 'ACCPAY' || bill.CurrencyCode !== 'QAR' || typeof bill.InvoiceID !== 'string' ||
        !uuid.test(bill.InvoiceID) || typeof bill.DateString !== 'string' || !/^\d{4}-\d{2}-\d{2}(T|$)/.test(bill.DateString) ||
        typeof bill.Total !== 'number' || typeof bill.AmountDue !== 'number' || typeof bill.Status !== 'string') return []
    const amountMinor = Math.round(bill.Total * 100)
    const dueMinor = Math.round(bill.AmountDue * 100)
    if (!Number.isSafeInteger(amountMinor) || !Number.isSafeInteger(dueMinor) || amountMinor < 0 || dueMinor < 0) return []
    return [{
      id: bill.InvoiceID.toLowerCase(), reference: typeof bill.InvoiceNumber === 'string' ? bill.InvoiceNumber.slice(0, 120) : '',
      date: bill.DateString.slice(0, 10), status: bill.Status.slice(0, 30), amountMinor, dueMinor,
    }]
  })
}

async function xeroToken(connection: Entry, key: Buffer, tenant: string, write = false) {
  const cipher = createDecipheriv('aes-256-gcm', key, Buffer.from(connection.data.nonce, 'hex'))
  cipher.setAAD(Buffer.from(tenant))
  cipher.setAuthTag(Buffer.from(connection.data.tag, 'hex'))
  const credentials: Credentials = JSON.parse(Buffer.concat([cipher.update(Buffer.from(connection.data.encrypted, 'hex')), cipher.final()]).toString())
  const token = await fetch('https://identity.xero.com/connect/token', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: { Authorization: 'Basic ' + Buffer.from(credentials.clientId + ':' + credentials.clientSecret).toString('base64') },
    body: new URLSearchParams({ grant_type: 'client_credentials', scope: write ? 'accounting.transactions' : 'accounting.transactions.read' }),
  })
  if (!token.ok) throw new Error('Xero token exchange failed.')
  const response = await token.json() as { access_token?: string }
  if (typeof response.access_token !== 'string' || !response.access_token) throw new Error('Xero access token unavailable.')
  return response.access_token
}

export async function syncXeroBills(user: Actor, month: unknown, page: unknown) {
  requireThat(user.role === 'owner' && !user.demo, 'Permission denied.', 403)
  requireThat(typeof month === 'string' && month >= '0001-01' && month < '9999-12' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) &&
    typeof page === 'number' && Number.isSafeInteger(page) && page >= 1, 'Select a valid reporting month and page.')
  const connection = xeroConnection(user.tenant)
  const key = encryptionKey()
  requireThat(connection && key, 'Connect Xero before syncing.', 409)
  let payload: unknown
  try {
    const accessToken = await xeroToken(connection, key, user.tenant)
    const asXeroDate = (period: string) => 'DateTime(' + period.split('-').map(Number).join(',') + ',1)'
    const endpoint = new URL('https://api.xero.com/api.xro/2.0/Invoices')
    endpoint.search = new URLSearchParams({
      where: 'Type=="ACCPAY"&&Date>=' + asXeroDate(month) + '&&Date<' + asXeroDate(nextReportingMonth(month)),
      order: 'Date ASC, InvoiceID ASC', page: String(page), pageSize: '100',
    }).toString()
    const bills = await fetch(endpoint, { headers: { Authorization: 'Bearer ' + accessToken, Accept: 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(8000), cache: 'no-store' })
    if (!bills.ok) throw new Error('Xero invoice request failed.')
    payload = await bills.json()
  } catch {
    requireThat(false, 'Xero could not synchronize. Check the connection and try again.', 502)
  }
  let bills: XeroInvoice[]
  try { bills = parseXeroBills(payload).filter(bill => bill.date.slice(0, 7) === month) }
  catch { requireThat(false, 'Xero could not synchronize. Check the connection and try again.', 502) }
  return transaction(() => {
    requireThat(xeroConnection(user.tenant)?.id === connection.id, 'The Xero connection changed during sync.', 409)
    saveBillSnapshots(user.tenant, connection.id, bills)
    audit(user.tenant, user.id, 'integration:xero-bills-synced', connection.id)
    const count = (payload as { Invoices: unknown[] }).Invoices.length
    return { count: bills.length, nextPage: count >= 100 ? page + 1 : null }
  })
}


function saveBillSnapshots(tenant: string, connection: string, bills: XeroInvoice[]) {
  const existing = new Map(entries(tenant).filter(row => row.kind === 'xero-bills' && row.data.connection === connection)
    .map(row => [row.data.externalId, row]))
  const syncedAt = new Date().toISOString()
  for (const bill of new Map(bills.map(bill => [bill.id, bill])).values()) {
    const data = { connection, externalId: bill.id, reference: bill.reference, date: bill.date,
      amountMinor: String(bill.amountMinor), dueMinor: String(bill.dueMinor), syncedAt }
    const row = existing.get(bill.id)
    if (row) update(tenant, { ...row, status: bill.status, data })
    else add(tenant, 'xero-bills', 'Xero supplier bill', bill.status, data)
  }
}

export async function refreshXeroBill(user: Actor, invoiceId: string) {
  requireThat(user.role === 'owner' && !user.demo, 'Permission denied.', 403)
  const connection = xeroConnection(user.tenant)
  const key = encryptionKey()
  requireThat(connection && key, 'Connect Xero before syncing.', 409)
  const link = entries(user.tenant).find(row => row.kind === 'xero-bill-exports' && row.status === 'Sent' &&
    row.data.invoice === invoiceId && row.data.connection === connection.id)
  requireThat(link && uuid.test(link.data.externalId), 'A linked Xero bill is required.', 404)
  let bill: XeroInvoice | undefined
  try {
    const accessToken = await xeroToken(connection, key, user.tenant)
    const response = await fetch('https://api.xero.com/api.xro/2.0/Invoices/' + link.data.externalId, {
      headers: { Authorization: 'Bearer ' + accessToken, Accept: 'application/json' },
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000),
    })
    if (response.ok) bill = parseXeroBills(await response.json()).find(row => row.id === link.data.externalId)
  } catch {
    // The last successful snapshot remains available if this refresh fails.
  }
  requireThat(bill, 'Xero could not refresh this bill.', 502)
  const snapshot = bill
  return transaction(() => {
    const current = entry(user.tenant, link.id)
    requireThat(xeroConnection(user.tenant)?.id === connection.id &&
      current?.status === 'Sent' && current.data.externalId === snapshot.id, 'The Xero connection changed during sync.', 409)
    saveBillSnapshots(user.tenant, connection.id, [snapshot])
    audit(user.tenant, user.id, 'integration:xero-bill-refreshed', invoiceId)
    return { externalId: snapshot.id }
  })
}

export function reconcileXeroBills(rows: Entry[], connectionId: string) {
  const invoices = new Map(rows.filter(row => row.kind === 'supplier-invoices').map(row => [row.id, row]))
  const imported = new Map(rows.filter(row => row.kind === 'xero-bills' && row.data.connection === connectionId)
    .map(row => [row.data.externalId, row]))
  const credits = rows.filter(row => row.kind === 'purchase-returns')
  return rows.filter(row => row.kind === 'xero-bill-exports' && row.status === 'Sent' && row.data.connection === connectionId)
    .flatMap(link => {
      const invoice = invoices.get(link.data.invoice)
      if (!invoice) return []
      const remote = imported.get(link.data.externalId)
      const total = Number(invoice.data.amountMinor)
      const localDue = invoice.status === 'Paid' ? 0 : Math.max(0, total - supplierCreditTotal(credits, invoice.id))
      const remoteTotal = remote ? Number(remote.data.amountMinor) : null
      const remoteDue = remote && ['AUTHORISED', 'PAID'].includes(remote.status) ? Number(remote.data.dueMinor) : null
      const differences: string[] = []
      if (remote) {
        if (remote.data.reference !== invoice.title) differences.push('Reference differs')
        if (remote.data.date !== invoice.data.date) differences.push('Invoice date differs')
        if (remoteTotal !== total) differences.push('Invoice total differs')
        if (remoteDue !== null && remoteDue !== localDue) differences.push('Balance due differs')
        if (['VOIDED', 'DELETED'].includes(remote.status)) differences.push('Bill voided or deleted in Xero')
      }
      return [{
        invoice: invoice.id, reference: invoice.title, date: invoice.data.date, externalId: link.data.externalId,
        total, localDue, remoteTotal, remoteDue, remoteStatus: remote?.status ?? null,
        syncedAt: remote?.data.syncedAt ?? null, differences,
      }]
    }).sort((a, b) => b.date.localeCompare(a.date) || a.invoice.localeCompare(b.invoice)).slice(0, 100)
}

export async function sendXeroDraftBill(user: Actor, id: string, input: Record<string, unknown>) {
  requireThat(user.role === 'owner' && !user.demo, 'Permission denied.', 403)
  const connection = xeroConnection(user.tenant)
  const key = encryptionKey()
  requireThat(connection && connection.data.writeDrafts === 'true' && key, 'Enable Xero draft export before sending bills.', 409)
  const { contact, account } = input
  requireThat(typeof contact === 'string' && uuid.test(contact) && typeof account === 'string' &&
    /^[A-Za-z0-9_-]{1,20}$/.test(account), 'Enter a Xero contact ID and account code.')

  const existingExport = () => entries(user.tenant).find(row => row.kind === 'xero-bill-exports' && row.data.invoice === id &&
    (row.status === 'Sent' || row.status === 'Pending'))
  const previous = existingExport()
  if (previous?.status === 'Sent') return { externalId: previous.data.externalId }
  requireThat(!previous, 'This bill is awaiting Xero confirmation. Check Xero before sending it again.', 409)
  let accessToken: string
  try { accessToken = await xeroToken(connection, key, user.tenant, true) }
  catch { requireThat(false, 'Xero could not authorize draft export.', 502) }

  const reserved = transaction(() => {
    requireThat(xeroConnection(user.tenant)?.id === connection.id, 'The Xero connection changed during sync.', 409)
    const raced = existingExport()
    if (raced?.status === 'Sent') return { externalId: raced.data.externalId }
    requireThat(!raced, 'This bill is awaiting Xero confirmation. Check Xero before sending it again.', 409)
    const invoice = accessible(user, id)
    requireThat(invoice.kind === 'supplier-invoices' && invoice.status === 'Matched' &&
      !entries(user.tenant).some(row => row.kind === 'purchase-returns' && row.data.invoice === id),
      'Only unpaid, uncredited supplier invoices can be exported.')
    const lines = (JSON.parse(invoice.data.lines) as InvoiceLine[]).map(line => ({
      Description: entry(user.tenant, line.item)?.title ?? 'Supply',
      Quantity: line.quantity, UnitAmount: minorUnits(line.unitCost) / 100, AccountCode: account, TaxType: 'NONE',
    }))
    const marker = add(user.tenant, 'xero-bill-exports', 'Xero draft export', 'Pending', {
      invoice: id, connection: connection.id, contact, account,
    })
    const bill = {
      Type: 'ACCPAY', Status: 'DRAFT', Contact: { ContactID: contact }, CurrencyCode: 'QAR',
      Date: invoice.data.date, InvoiceNumber: invoice.title, LineAmountTypes: 'NoTax', LineItems: lines,
    }
    return { marker, bill, total: Number(invoice.data.amountMinor) }
  })
  if (!reserved.marker) return { externalId: reserved.externalId }
  const marker = reserved.marker
  const finish = (status: string, externalId?: string) => transaction(() => {
    const record = entry(user.tenant, marker)!
    update(user.tenant, { ...record, status, data: { ...record.data, ...(externalId ? { externalId } : {}) } })
    audit(user.tenant, user.id, 'integration:xero-bill-' + status.toLowerCase(), id)
  })
  let response: Response
  try {
    response = await fetch('https://api.xero.com/api.xro/2.0/Invoices?summarizeErrors=false', {
      method: 'PUT', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Bearer ' + accessToken, Accept: 'application/json',
        'Content-Type': 'application/json', 'Idempotency-Key': 'siteops-bill-' + marker },
      body: JSON.stringify({ Invoices: [reserved.bill] }),
    })
  } catch { requireThat(false, 'Xero confirmation is pending. Review the draft in Xero.', 502) }
  if ([400, 401, 403, 422].includes(response.status)) {
    finish('Rejected')
    requireThat(false, 'Xero rejected the draft. Check the contact, account code, and connection.', 502)
  }
  requireThat(response.ok, 'Xero confirmation is pending. Review the draft in Xero.', 502)
  let payload: { Invoices?: { InvoiceID?: string; HasErrors?: boolean; ValidationErrors?: unknown[]; Status?: string; Total?: number; CurrencyCode?: string }[] }
  try { payload = await response.json() }
  catch { requireThat(false, 'Xero confirmation is pending. Review the draft in Xero.', 502) }
  const result = payload?.Invoices?.[0]
  if ((!result?.InvoiceID || result.InvoiceID === '00000000-0000-0000-0000-000000000000') && (result?.HasErrors === true || result?.ValidationErrors?.length)) {
    finish('Rejected')
    requireThat(false, 'Xero rejected the draft. Check the contact, account code, and connection.', 502)
  }
  requireThat(result?.InvoiceID && uuid.test(result.InvoiceID) && result.Status === 'DRAFT' && result.CurrencyCode === 'QAR' &&
    typeof result.Total === 'number' && Math.round(result.Total * 100) === reserved.total,
    'Xero confirmation is pending. Review the draft in Xero.', 502)
  finish('Sent', result.InvoiceID.toLowerCase())
  return { externalId: result.InvoiceID.toLowerCase() }
}

export async function confirmXeroDraftBill(user: Actor, invoiceId: string, xeroId: unknown) {
  requireThat(user.role === 'owner' && !user.demo, 'Permission denied.', 403)
  requireThat(typeof xeroId === 'string' && uuid.test(xeroId), 'Enter a valid Xero invoice ID.')
  const invoice = accessible(user, invoiceId)
  const record = entries(user.tenant).find(row => row.kind === 'xero-bill-exports' && row.data.invoice === invoiceId && row.status === 'Pending')
  const connection = xeroConnection(user.tenant)
  const key = encryptionKey()
  requireThat(invoice.kind === 'supplier-invoices' && record && connection && key && record.data.connection === connection.id,
    'A pending export on the current Xero connection is required.', 409)
  let payload: { Invoices?: { InvoiceID?: string; Type?: string; Status?: string; CurrencyCode?: string; InvoiceNumber?: string;
    DateString?: string; Total?: number; Contact?: { ContactID?: string } }[] }
  try {
    const accessToken = await xeroToken(connection, key, user.tenant)
    const response = await fetch('https://api.xero.com/api.xro/2.0/Invoices/' + xeroId, {
      headers: { Authorization: 'Bearer ' + accessToken, Accept: 'application/json' },
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) throw new Error('Xero invoice lookup failed.')
    payload = await response.json()
  } catch { requireThat(false, 'Xero could not verify this invoice.', 502) }
  const remote = payload?.Invoices?.[0]
  requireThat(remote?.InvoiceID?.toLowerCase() === xeroId.toLowerCase() && remote.Type === 'ACCPAY' &&
    remote.Status !== 'VOIDED' && remote.Status !== 'DELETED' && remote.CurrencyCode === 'QAR' &&
    remote.InvoiceNumber === invoice.title && remote.DateString?.slice(0, 10) === invoice.data.date &&
    remote.Contact?.ContactID?.toLowerCase() === record.data.contact.toLowerCase() &&
    typeof remote.Total === 'number' && Math.round(remote.Total * 100) === Number(invoice.data.amountMinor),
    'The Xero invoice does not match the pending export.', 409)
  return transaction(() => {
    const current = entry(user.tenant, record.id)
    requireThat(current?.status === 'Pending' && xeroConnection(user.tenant)?.id === connection.id, 'The Xero connection changed during sync.', 409)
    const externalId = xeroId.toLowerCase()
    requireThat(!entries(user.tenant).some(row => row.kind === 'xero-bill-exports' && row.status === 'Sent' &&
      row.data.connection === connection.id && row.data.externalId === externalId), 'This Xero invoice is already linked to an export.', 409)
    update(user.tenant, { ...current, status: 'Sent', data: { ...current.data, externalId } })
    audit(user.tenant, user.id, 'integration:xero-bill-confirmed', invoiceId)
    return { externalId }
  })
}
