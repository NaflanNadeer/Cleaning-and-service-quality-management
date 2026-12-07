import type { Entry } from './catalog'
import { contractMetrics, previousReportingMonth, qatarDay } from './contract-metrics'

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

  const validationMonth = history[0]
  const validationHistory = [...history.slice(1), previousReportingMonth(history[2])]
  const results = [...families].map(([id, family]) => {
    const issued = family.filter(contract => ['Active', 'Expired'].includes(contract.status))
    const monthly = (month: string, cutoff?: string, includeCosts = true) => {
      let observedDays = 0
      let recordedCosts = 0
      let days = 0
      let revenue = 0
      for (const contract of issued) {
        const costs = includeCosts ? (ledger.get(contract.id) ?? []).filter(row => {
          const { date } = row.data
          return date.slice(0, 7) === month && date >= contract.data.start && date <= contract.data.end &&
            (!contract.data.supersededFrom || date < contract.data.supersededFrom) &&
            (!cutoff || qatarDay(row.created) < cutoff)
        }) : []
        const metrics = contractMetrics(contract, costs, month, today)
        days += metrics.coveredDays
        revenue += metrics.revenue ?? 0
        if (costs.length && metrics.coveredDays) {
          observedDays += metrics.coveredDays
          recordedCosts += metrics.costs
        }
      }
      return { observedDays, recordedCosts, days, revenue }
    }
    const costBasis = (periods: string[], cutoff?: string) => {
      const observed = periods.map(period => monthly(period, cutoff)).filter(period => period.observedDays)
      return {
        days: observed.reduce((sum, period) => sum + period.observedDays, 0),
        costs: observed.reduce((sum, period) => sum + period.recordedCosts, 0),
        months: observed.length,
      }
    }
    const basis = costBasis(history)
    const periods = months.map(month => {
      const { days, revenue } = monthly(month, undefined, false)
      const costs = days && basis.days ? Math.round(basis.costs * days / basis.days) : null
      return { month, coveredDays: days, revenue, costs, contribution: costs === null ? null : revenue - costs }
    })
    const title = versions.get(id)?.title ?? family[0].title
    const actual = monthly(validationMonth)
    const prior = actual.days ? costBasis(validationHistory, validationMonth + '-01') : null
    const validation = actual.days ? {
      id, title,
      estimate: prior?.days ? Math.round(prior.costs * actual.days / prior.days) : null,
      recorded: actual.observedDays ? actual.recordedCosts : null,
    } : null
    return { forecast: { id, title, observedMonths: basis.months, periods }, validation }
  })

  return {
    months,
    contracts: results.map(result => result.forecast).filter(result => result.periods.some(period => period.coveredDays)),
    validationMonth,
    validation: results.flatMap(result => result.validation ? [result.validation] : []),
  }
}
