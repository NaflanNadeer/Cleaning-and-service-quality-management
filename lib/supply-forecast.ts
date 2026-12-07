import type { Entry } from './catalog'
import { qatarDay } from './contract-metrics'
import { purchaseLines } from './purchasing'

export function supplyForecast(rows: Entry[], today: string) {
  const start = new Date(Date.parse(today) - 30 * 86_400_000).toISOString().slice(0, 10)
  const sites = new Map(rows.filter(row => row.kind === 'sites' && row.status === 'Active').map(row => [row.id, row.title]))
  const consumption = new Map<string, number>()
  const inbound = new Map<string, number>()
  for (const row of rows) {
    if (row.kind === 'stock-movement' && row.data.movement === 'consumption') {
      const date = qatarDay(row.created)
      if (date >= start && date < today) {
        const used = -Number(row.data.amount)
        if (used > 0) consumption.set(row.data.item, (consumption.get(row.data.item) ?? 0) + used)
      }
    }
    if (row.kind === 'purchase-orders' && ['Ordered', 'Partially received'].includes(row.status)) {
      for (const line of purchaseLines(row)) {
        inbound.set(line.item, (inbound.get(line.item) ?? 0) + Math.max(0, line.quantity - line.received))
      }
    }
  }
  const supplies = rows.filter(row => row.kind === 'inventory' && sites.has(row.data.site)).map(row => {
    const used = consumption.get(row.id) ?? null
    const onHand = Number(row.data.quantity)
    const minimum = Number(row.data.minimum)
    const onOrder = inbound.get(row.id) ?? 0
    return {
      id: row.id, item: row.title, site: sites.get(row.data.site)!, unit: row.data.unit,
      onHand, minimum, onOrder, forecast: used,
      additional: used === null ? null : Math.max(0, used + minimum - onHand - onOrder),
    }
  }).sort((a, b) => (b.additional ?? -1) - (a.additional ?? -1) || a.item.localeCompare(b.item) || a.id.localeCompare(b.id))
  return { start, supplies }
}
