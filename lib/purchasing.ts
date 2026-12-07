import type { Entry } from './catalog'
import { minorUnits } from './contract-metrics'

export type PurchaseLine = { item: string; quantity: number; unitCost: string; received: number }
export type ReceiptLine = { item: string; quantity: number }
export type InvoiceLine = ReceiptLine & { unitCost: string }

export function purchaseLines(order: Entry): PurchaseLine[] {
  if (order.data.lines) return JSON.parse(order.data.lines)
  return [{ item: order.data.item, quantity: Number(order.data.quantity), unitCost: order.data.unitCost, received: Number(order.data.received ?? 0) }]
}
export function receiptLines(receipt: Entry): ReceiptLine[] {
  if (receipt.data.lines) return JSON.parse(receipt.data.lines)
  return [{ item: receipt.data.item, quantity: Number(receipt.data.quantity) }]
}
export function sortedLines<T extends ReceiptLine>(lines: T[]) {
  return [...lines].sort((a, b) => a.item.localeCompare(b.item))
}

export function lineQuantities(records: Entry[]) {
  const quantities = new Map<string, number>()
  for (const record of records) {
    for (const line of receiptLines(record)) {
      quantities.set(line.item, (quantities.get(line.item) ?? 0) + line.quantity)
    }
  }
  return quantities
}

export function supplierCreditTotal(returns: Entry[], invoiceId: string) {
  return returns.filter(record => record.kind === 'purchase-returns' && record.data.invoice === invoiceId)
    .reduce((total, record) => total + Number(record.data.creditMinor), 0)
}

export type SupplierRefund = { reference: string; date: string; amountMinor: number }
export function supplierRefunds(invoice: Entry): SupplierRefund[] {
  return invoice.data.refunds ? JSON.parse(invoice.data.refunds) : []
}

export function supplierRefundBalance(invoice: Entry, returns: Entry[]) {
  if (invoice.status !== 'Paid') return 0
  const invoiceTotal = Number(invoice.data.amountMinor)
  const paid = Number(invoice.data.paidMinor ?? invoice.data.amountMinor)
  const net = invoiceTotal - supplierCreditTotal(returns, invoice.id)
  return paid - net - supplierRefunds(invoice).reduce((sum, refund) => sum + refund.amountMinor, 0)
}

export function supplierAllocationRows(rows: Entry[], month: string) {
  const totals = new Map<string, number>()
  const suppliers = new Map(rows.filter(row => row.kind === 'suppliers').map(row => [row.id, row.title]))
  const credits = new Map<string, number>()
  for (const row of rows) {
    if (row.kind === 'costs' && row.status !== 'Voided' && row.data.supplierInvoice) {
      const id = row.data.supplierInvoice
      totals.set(id, (totals.get(id) ?? 0) + minorUnits(row.data.amount))
    }
    if (row.kind === 'purchase-returns' && row.data.invoice) {
      const id = row.data.invoice
      credits.set(id, (credits.get(id) ?? 0) + Number(row.data.creditMinor))
    }
  }
  return rows.filter(row => row.kind === 'supplier-invoices' && row.data.date.slice(0, 7) === month)
    .sort((a, b) => a.data.date.localeCompare(b.data.date) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id))
    .map(row => {
      const gross = Number(row.data.amountMinor)
      const credited = credits.get(row.id) ?? 0
      const net = gross - credited
      const allocated = totals.get(row.id) ?? 0
      return [row.title, suppliers.get(row.data.supplier) ?? '', row.data.date, gross / 100, credited / 100,
        net / 100, allocated / 100, Math.max(0, net - allocated) / 100, Math.max(0, allocated - net) / 100]
    })
}
