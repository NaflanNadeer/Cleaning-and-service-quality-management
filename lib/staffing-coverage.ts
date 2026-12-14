import type { Entry } from './catalog'

export function staffingCoverage(rows: Entry[], today: string) {
  const through = new Date(Date.parse(today) + 6 * 86_400_000).toISOString().slice(0, 10)
  const sites = new Map(rows.filter(row => row.kind === 'sites' && row.status === 'Active').map(row => [row.id, row.title]))
  const staff = new Set(rows.filter(row => row.kind === 'workforce' && row.status === 'Active').map(row => row.id))
  const roster = new Map<string, Set<string>>()
  for (const row of rows) {
    if (row.kind !== 'shifts' || !['Scheduled', 'Checked in', 'Checked out'].includes(row.status) ||
      !staff.has(row.data.employee) || row.data.date < today || row.data.date > through) continue
    const key = row.data.site + ':' + row.data.date
    const assigned = roster.get(key) ?? new Set<string>()
    assigned.add(row.data.employee)
    roster.set(key, assigned)
  }
  const coverage = new Map<string, { id: string; site: string; date: string; staff: number; tasks: number; uncovered: number }>()
  for (const row of rows) {
    if (row.kind !== 'work' || !['Open', 'In progress'].includes(row.status) ||
      row.data.date < today || row.data.date > through) continue
    const site = sites.get(row.data.site)
    if (!site) continue
    const id = row.data.site + ':' + row.data.date
    const assigned = roster.get(id)
    const group = coverage.get(id) ?? { id, site, date: row.data.date, staff: assigned?.size ?? 0, tasks: 0, uncovered: 0 }
    group.tasks++
    if (!assigned?.has(row.data.employee)) group.uncovered++
    coverage.set(id, group)
  }
  return [...coverage.values()].sort((a, b) => b.uncovered - a.uncovered || a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
}
