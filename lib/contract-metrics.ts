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
  const costs = rows.filter(row => row.kind === 'costs' && row.data.contract === contract.id && row.data.date >= start && row.data.date <= end).reduce((sum, row) => sum + minorUnits(row.data.amount), 0)
  const fullMonth = inTerm(start) && inTerm(end)
  return { scheduled: work.length, onTime, costs, contribution: fullMonth ? minorUnits(contract.data.amount) - costs : null }
}
