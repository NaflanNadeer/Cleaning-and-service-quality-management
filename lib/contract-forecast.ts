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
    const key = row.data.contract + ':' + row.data.date.slice(0, 7)
    const items = ledger.get(key) ?? []
    items.push(row)
    ledger.set(key, items)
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

  const comparisonPeriods = history.map(month => {
    const first = previousReportingMonth(month)
    const second = previousReportingMonth(first)
    return { month, basisMonths: [first, second, previousReportingMonth(second)] }
  })
  const results = [...families].map(([id, family]) => {
    const issued = family.filter(contract => ['Active', 'Expired'].includes(contract.status))
    const monthly = (month: string, cutoff?: string, includeCosts = true) => {
      let observedDays = 0
      let recordedCosts = 0
      let days = 0
      let revenue = 0
      for (const contract of issued) {
        const costs = includeCosts ? (ledger.get(contract.id + ':' + month) ?? []).filter(row => {
          const { date } = row.data
          return date >= contract.data.start && date <= contract.data.end &&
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
        monthlyRates: observed.map(period => period.recordedCosts / period.observedDays),
      }
    }
    const basis = costBasis(history)
    const periods = months.map(month => {
      const { days, revenue } = monthly(month, undefined, false)
      const costs = days && basis.days ? Math.round(basis.costs * days / basis.days) : null
      const range = days && basis.monthlyRates.length > 1 ? {
        low: Math.round(Math.min(...basis.monthlyRates) * days),
        high: Math.round(Math.max(...basis.monthlyRates) * days),
      } : null
      return { month, coveredDays: days, revenue, costs, costRange: range, contribution: costs === null ? null : revenue - costs }
    })
    const title = versions.get(id)?.title ?? family[0].title
    const validation = comparisonPeriods.map(({ month, basisMonths }) => {
      const actual = monthly(month)
      if (!actual.days) return null
      const prior = costBasis(basisMonths, month + '-01')
      return {
        id, title,
        estimate: prior.days ? Math.round(prior.costs * actual.days / prior.days) : null,
        recorded: actual.observedDays ? actual.recordedCosts : null,
      }
    })
    return { forecast: { id, title, observedMonths: basis.monthlyRates.length, periods }, validation }
  })

  const validationPeriods = comparisonPeriods.map(({ month }, index) => {
    const rows = results.flatMap(result => result.validation[index] ?? [])
    const pairs = rows.flatMap(({ estimate, recorded }) =>
      estimate === null || recorded === null ? [] : [{ difference: estimate - recorded, recorded }])
    const totalError = pairs.reduce((sum, pair) => sum + Math.abs(pair.difference), 0)
    const totalRecorded = pairs.reduce((sum, pair) => sum + Math.abs(pair.recorded), 0)
    return {
      month, rows, compared: pairs.length,
      meanAbsoluteError: pairs.length ? Math.round(totalError / pairs.length) : null,
      meanSignedError: pairs.length ? Math.round(pairs.reduce((sum, pair) => sum + pair.difference, 0) / pairs.length) : null,
      weightedAbsoluteError: totalRecorded ? totalError / totalRecorded : null,
    }
  })

  return {
    months,
    contracts: results.map(result => result.forecast).filter(result => result.periods.some(period => period.coveredDays)),
    validationMonth: validationPeriods[0].month,
    validation: validationPeriods[0].rows,
    validationPeriods,
  }
}
