export const insightModes = {
  'customer-feedback': 'Customer feedback analysis',
  attention: 'Sites that need attention',
  'report-draft': 'Service performance summary',
  trends: 'Recurring quality issues',
  supplies: 'Supply reorder priorities',
  'supply-forecast': '30-day supply forecast',
  staffing: 'Workload by site',
} as const
export type InsightMode = keyof typeof insightModes
