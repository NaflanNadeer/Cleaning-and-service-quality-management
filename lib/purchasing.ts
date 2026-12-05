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
