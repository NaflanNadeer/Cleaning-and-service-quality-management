export const insightModes = {
  attention: 'Sites that need attention',
  'report-draft': 'Service performance summary',
  trends: 'Recurring quality issues',
  supplies: 'Supply reorder priorities',
  staffing: 'Workload by site',
} as const
export type InsightMode = keyof typeof insightModes
