import type { Entry } from './catalog'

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
