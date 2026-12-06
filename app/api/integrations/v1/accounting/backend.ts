import { timingSafeEqual } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { hash } from '../../../../../lib/auth'
import { entry, entries } from '../../../../../lib/db'
import { minorUnits } from '../../../../../lib/contract-metrics'
import { supplierRefunds } from '../../../../../lib/purchasing'

const json = (data: unknown, status = 200) => NextResponse.json(data, {
  status, headers: { 'Cache-Control': 'private, no-store' },
})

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
  const matching = entries(tenant).filter(row => row.data.date?.slice(0, 7) === month)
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
    supplierRefunds: entries(tenant).filter(row => row.kind === 'supplier-invoices').flatMap(row =>
      supplierRefunds(row).filter(refund => refund.date.slice(0, 7) === month).map(refund => ({ invoice: row.id, ...refund }))),
  })
}
