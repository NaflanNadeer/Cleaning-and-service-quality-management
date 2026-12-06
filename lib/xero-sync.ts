import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { Actor } from './auth'
import { add, audit, entries, transaction, update } from './db'
import { requireThat } from './operations'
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
    nonce: nonce.toString('hex'), tag: cipher.getAuthTag().toString('hex'), encrypted: encrypted.toString('hex'),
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

export async function syncXeroBills(user: Actor, month: unknown, page: unknown) {
  requireThat(user.role === 'owner' && !user.demo, 'Permission denied.', 403)
  requireThat(typeof month === 'string' && month >= '0001-01' && month < '9999-12' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) &&
    typeof page === 'number' && Number.isSafeInteger(page) && page >= 1, 'Select a valid reporting month and page.')
  const connection = xeroConnection(user.tenant)
  const key = encryptionKey()
  requireThat(connection && key, 'Connect Xero before syncing.', 409)
  let payload: unknown
  try {
    const cipher = createDecipheriv('aes-256-gcm', key, Buffer.from(connection.data.nonce, 'hex'))
    cipher.setAAD(Buffer.from(user.tenant))
    cipher.setAuthTag(Buffer.from(connection.data.tag, 'hex'))
    const credentials: Credentials = JSON.parse(Buffer.concat([cipher.update(Buffer.from(connection.data.encrypted, 'hex')), cipher.final()]).toString())
    const token = await fetch('https://identity.xero.com/connect/token', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Basic ' + Buffer.from(credentials.clientId + ':' + credentials.clientSecret).toString('base64') },
      body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'accounting.transactions.read' }),
    })
    if (!token.ok) throw new Error('Xero token exchange failed.')
    const response = await token.json() as { access_token?: string }
    if (typeof response.access_token !== 'string' || !response.access_token) throw new Error('Xero access token unavailable.')
    const asXeroDate = (period: string) => 'DateTime(' + period.split('-').map(Number).join(',') + ',1)'
    const endpoint = new URL('https://api.xero.com/api.xro/2.0/Invoices')
    endpoint.search = new URLSearchParams({
      where: 'Type=="ACCPAY"&&Date>=' + asXeroDate(month) + '&&Date<' + asXeroDate(nextReportingMonth(month)),
      order: 'Date ASC, InvoiceID ASC', page: String(page), pageSize: '100',
    }).toString()
    const bills = await fetch(endpoint, { headers: { Authorization: 'Bearer ' + response.access_token, Accept: 'application/json' },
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
    const existing = new Map(entries(user.tenant).filter(row => row.kind === 'xero-bills' && row.data.connection === connection.id)
      .map(row => [row.data.externalId, row]))
    for (const bill of bills) {
      const data = { connection: connection.id, externalId: bill.id, reference: bill.reference,
        date: bill.date, amountMinor: String(bill.amountMinor), dueMinor: String(bill.dueMinor), syncedAt: new Date().toISOString() }
      const row = existing.get(bill.id)
      if (row) update(user.tenant, { ...row, status: bill.status, data })
      else add(user.tenant, 'xero-bills', 'Xero supplier bill', bill.status, data)
    }
    audit(user.tenant, user.id, 'integration:xero-bills-synced', connection.id)
    const count = (payload as { Invoices: unknown[] }).Invoices.length
    return { count: bills.length, nextPage: count >= 100 ? page + 1 : null }
  })
}
