import type { Entry } from './catalog'
import { contractMetrics, previousReportingMonth } from './contract-metrics'

export function nextReportingMonth(month: string) {
  const date = new Date(month + '-01T00:00:00Z')
  date.setUTCMonth(date.getUTCMonth() + 1)
  return date.toISOString().slice(0, 7)
}

export function forecastContracts(contracts: Entry[], rows: Entry[], today: string) {
  const current = today.slice(0, 7)
  const history = [previousReportingMonth(current)]
  history.push(previousReportingMonth(history[0]))
  history.push(previousReportingMonth(history[1]))
  const months = [nextReportingMonth(current)]
  months.push(nextReportingMonth(months[0]))
  months.push(nextReportingMonth(months[1]))

  const ledger = new Map<string, Entry[]>()
  for (const row of rows) {
    if (row.kind !== 'costs' || row.status === 'Voided' || !row.data.contract) continue
    const items = ledger.get(row.data.contract) ?? []
    items.push(row)
    ledger.set(row.data.contract, items)
  }
  const versions = new Map(contracts.map(contract => [contract.id, contract]))
  const families = new Map<string, Entry[]>()
  for (const contract of contracts) {
    let root = contract
    const visited = new Set([root.id])
    while (versions.has(root.data.previous) && !visited.has(root.data.previous)) {
      root = versions.get(root.data.previous)!
      visited.add(root.id)
    }
    const family = families.get(root.id) ?? []
    family.push(contract)
    families.set(root.id, family)
  }

  return { months, contracts: [...families].flatMap(([id, family]) => {
    const issued = family.filter(contract => ['Active', 'Expired'].includes(contract.status))
    const matchingCostRecords = (contract: Entry, month: string) => (ledger.get(contract.id) ?? []).filter(row => {
      const { date } = row.data
      return date.slice(0, 7) === month && date >= contract.data.start && date <= contract.data.end &&
        (!contract.data.supersededFrom || date < contract.data.supersededFrom)
    })
    let observedDays = 0
    let historicalCosts = 0
    let observedMonths = 0
    for (const month of history) {
      let monthHasRecords = false
      for (const contract of issued) {
        const records = matchingCostRecords(contract, month)
        if (!records.length) continue
        const metrics = contractMetrics(contract, records, month, today)
        if (!metrics.coveredDays) continue
        observedDays += metrics.coveredDays
        historicalCosts += metrics.costs
        monthHasRecords = true
      }
      if (monthHasRecords) observedMonths++
    }
    const periods = months.map(month => {
      const metrics = issued.map(contract => contractMetrics(contract, [], month, today)).filter(item => item.coveredDays)
      const days = metrics.reduce((sum, item) => sum + item.coveredDays, 0)
      const revenue = metrics.reduce((sum, item) => sum + (item.revenue ?? 0), 0)
      const costs = days && observedDays ? Math.round(historicalCosts * days / observedDays) : null
      return { month, coveredDays: days, revenue, costs, contribution: costs === null ? null : revenue - costs }
    })
    if (!periods.some(period => period.coveredDays)) return []
    return [{ id, title: versions.get(id)?.title ?? family[0].title, observedMonths, periods }]
  }) }
}
