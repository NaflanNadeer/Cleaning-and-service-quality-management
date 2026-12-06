import type { Entry } from './catalog'

export function minorUnits(value: string) {
  const [whole, fraction = ''] = value.split('.')
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
}
export function qatarDay(timestamp: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(timestamp))
}

export function contractMetrics(contract: Entry, rows: Entry[], month: string, today: string) {
  const start = month + '-01'
  const date = new Date(start + 'T00:00:00Z')
  date.setUTCMonth(date.getUTCMonth() + 1, 0)
  const end = date.toISOString().slice(0, 10)
  const issued = contract.status === 'Active' || contract.status === 'Expired'
  const inTerm = (day: string) => issued && day >= contract.data.start && day <= contract.data.end && (!contract.data.supersededFrom || day < contract.data.supersededFrom)
  const work = rows.filter(row => row.kind === 'work' && row.data.site === contract.data.site && row.data.date >= start && row.data.date <= end && row.data.date < today && inTerm(row.data.date))
  const onTime = work.filter(row => row.status === 'Completed' && row.data.completedAt && qatarDay(row.data.completedAt) <= row.data.date).length
  const ledger = rows.filter(row => row.data.contract === contract.id && row.data.date >= start && row.data.date <= end)
  const costs = ledger.filter(row => row.kind === 'costs')
  const costBreakdown = new Map<string, number>()
  for (const row of costs) {
    const category = row.data.category ?? 'Uncategorized'
    costBreakdown.set(category, (costBreakdown.get(category) ?? 0) + minorUnits(row.data.amount))
  }
  const actual = [...costBreakdown.values()].reduce((total, amount) => total + amount, 0)
  const cash = ledger.filter(row => row.kind === 'contract-receipts').reduce((total, record) => total + minorUnits(record.data.amount), 0)
  let coveredDays = 0
  const days = date.getUTCDate()
  for (let day = 1; day <= days; day++) {
    if (inTerm(month + '-' + String(day).padStart(2, '0'))) coveredDays++
  }
  const revenue = coveredDays ? Math.round(minorUnits(contract.data.amount) * coveredDays / days) : null
  const budget = coveredDays && contract.data.monthlyBudget ? Math.round(minorUnits(contract.data.monthlyBudget) * coveredDays / days) : null
  const contribution = revenue === null ? null : revenue - actual
  const margin = revenue && contribution !== null ? 100 * contribution / revenue : null
  return { scheduled: work.length, onTime, costs: actual, cash, revenue, budget, contribution, margin, costBreakdown }
}
