import { inspectionCriteria, type Entry } from './catalog'
import { qatarDay } from './contract-metrics'

export function failedInspectionCriteria(inspection: Entry) {
  const criteria = inspectionCriteria(inspection.data.criteria ?? '')
  let answers: unknown
  try { answers = JSON.parse(inspection.data.results ?? 'null') } catch { return null }
  if (!Array.isArray(answers) || !criteria.length || answers.length !== criteria.length ||
    !answers.every(answer => answer === 'pass' || answer === 'fail')) return null
  return criteria.filter((_, index) => answers[index] === 'fail')
}

export function recurringFindings(rows: Entry[], today: string) {
  const sites = new Map(rows.filter(row => row.kind === 'sites').map(row => [row.id, row.title]))
  const counts = new Map<string, { id: string; site: string; criterion: string; failures: number; critical: number }>()
  const month = today.slice(0, 7)
  for (const row of rows) {
    if (row.kind !== 'inspections' || !sites.has(row.data.site)) continue
    const day = qatarDay(row.created)
    if (day.slice(0, 7) !== month || day > today) continue
    const unique = new Map<string, { title: string; critical: boolean }>()
    for (const finding of failedInspectionCriteria(row) ?? []) {
      const key = finding.title.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()
      if (!key) continue
      unique.set(key, { title: finding.title, critical: finding.level === 'critical' || !!unique.get(key)?.critical })
    }
    for (const [key, finding] of unique) {
      const id = JSON.stringify([row.data.site, key])
      const value = counts.get(id) ?? { id, site: sites.get(row.data.site)!, criterion: finding.title, failures: 0, critical: 0 }
      value.failures++
      if (finding.critical) value.critical++
      counts.set(id, value)
    }
  }
  return [...counts.values()].filter(row => row.failures > 1)
    .sort((a, b) => b.critical - a.critical || b.failures - a.failures || a.id.localeCompare(b.id))
}

export function feedbackRatings(rows: Entry[], today: string) {
  const categories = new Map<string, { category: string; responses: number; scoreTotal: number; lowRatings: number }>()
  for (const row of rows) {
    if (row.kind !== 'requests' || !/^[1-5]$/.test(row.data.feedbackRating ?? '') ||
      !Number.isFinite(Date.parse(row.data.feedbackAt))) continue
    const date = qatarDay(row.data.feedbackAt)
    if (date.slice(0, 7) !== today.slice(0, 7) || date > today) continue
    const category = row.data.category || 'Uncategorized'
    const group = categories.get(category) ?? { category, responses: 0, scoreTotal: 0, lowRatings: 0 }
    const rating = Number(row.data.feedbackRating)
    group.responses++
    group.scoreTotal += rating
    if (rating <= 2) group.lowRatings++
    categories.set(category, group)
  }
  return [...categories.values()].sort((a, b) => b.lowRatings - a.lowRatings || b.responses - a.responses || a.category.localeCompare(b.category))
}
