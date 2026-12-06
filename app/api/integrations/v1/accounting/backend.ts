import { timingSafeEqual } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { hash } from '../../../../../lib/auth'
import { entry, entries } from '../../../../../lib/db'
import { minorUnits, qatarDay } from '../../../../../lib/contract-metrics'
import { supplierRefunds } from '../../../../../lib/purchasing'

const json = (data: unknown, status = 200) => NextResponse.json(data, {
  status, headers: { 'Cache-Control': 'private, no-store' },
})

function xeroStatement(rows: ReturnType<typeof entries>, month: string) {
  const titles = new Map(rows.map(row => [row.id, row.title]))
  const payments: { date: string; amount: number; payee: string; description: string; reference: string }[] = []
  for (const row of rows) {
    if (row.kind === 'contract-receipts' && row.data.date.slice(0, 7) === month) {
      payments.push({ date: row.data.date, amount: minorUnits(row.data.amount), payee: '',
        description: 'Contract receipt · ' + (titles.get(row.data.contract) ?? ''), reference: row.title })
    }
    if (row.kind !== 'supplier-invoices') continue
    const payee = titles.get(row.data.supplier) ?? ''
    if (row.data.paidAt && qatarDay(row.data.paidAt).slice(0, 7) === month) {
      payments.push({ date: qatarDay(row.data.paidAt), amount: -Number(row.data.paidMinor ?? row.data.amountMinor),
        payee, description: 'Supplier payment · ' + row.title, reference: row.data.paymentReference })
    }
    for (const refund of supplierRefunds(row)) {
      if (refund.date.slice(0, 7) === month) payments.push({ date: refund.date, amount: refund.amountMinor,
        payee, description: 'Supplier refund · ' + row.title, reference: refund.reference })
    }
  }
  const cell = (value: string) => '"' + (/^[\s]*[=+@\-\t\r]/.test(value) ? "'" + value : value).replaceAll('"', '""') + '"'
  return ['Date,Amount,Payee,Description,Reference', ...payments.sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference))
    .map(row => [row.date, (row.amount / 100).toFixed(2), cell(row.payee), cell(row.description), cell(row.reference)].join(','))].join('\r\n')
}

export function GET(request: NextRequest) {
  const authorization = /^Bearer ([a-f0-9-]{36})\.([a-f0-9-]{36})\.([a-f0-9]{64})$/.exec(request.headers.get('authorization') ?? '')
  if (!authorization) return json({ error: 'Accounting integration access denied.' }, 401)
  const [, tenant, id, secret] = authorization
  const key = entry(tenant, id)
  if (key?.kind !== 'accounting-key' || key.status !== 'Active' ||
      !timingSafeEqual(Buffer.from(key.data.digest, 'hex'), Buffer.from(hash(secret), 'hex'))) {
    return json({ error: 'Accounting integration access denied.' }, 401)
  }
  const month = request.nextUrl.searchParams.get('month')
  if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return json({ error: 'Choose a valid reporting month.' }, 400)
  const all = entries(tenant)
  const format = request.nextUrl.searchParams.get('format')
  if (format === 'xero-bank') return new Response(xeroStatement(all, month), { headers: {
    'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="siteops-xero-' + month + '.csv"',
    'Cache-Control': 'private, no-store',
  } })
  if (format && format !== 'json') return json({ error: 'Choose a valid accounting export format.' }, 400)
  const matching = all.filter(row => row.data.date?.slice(0, 7) === month)
  return json({
    version: 1, currency: 'QAR', month,
    contractCosts: matching.filter(row => row.kind === 'costs').map(row => ({
      id: row.id, contract: row.data.contract, date: row.data.date, category: row.data.category ?? 'Uncategorized', amountMinor: minorUnits(row.data.amount),
    })),
    contractReceipts: matching.filter(row => row.kind === 'contract-receipts').map(row => ({
      id: row.id, contract: row.data.contract, date: row.data.date, reference: row.title, amountMinor: minorUnits(row.data.amount),
    })),
    supplierInvoices: matching.filter(row => row.kind === 'supplier-invoices').map(row => ({
      id: row.id, reference: row.title, supplier: row.data.supplier, date: row.data.date, amountMinor: Number(row.data.amountMinor), status: row.status,
    })),
    supplierCredits: matching.filter(row => row.kind === 'purchase-returns' && row.data.invoice).map(row => ({
      id: row.id, invoice: row.data.invoice, reference: row.data.creditReference, date: row.data.date, amountMinor: Number(row.data.creditMinor),
    })),
    supplierRefunds: all.filter(row => row.kind === 'supplier-invoices').flatMap(row =>
      supplierRefunds(row).filter(refund => refund.date.slice(0, 7) === month).map(refund => ({ invoice: row.id, ...refund }))),
  })
}
