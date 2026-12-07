import { modules, type Entry } from './catalog'
import { qatarDay } from './contract-metrics'

type Cell = string | number
type Report = {
  kinds: string[]
  columns: string[]
  date: (row: Entry) => string
  cells: (row: Entry, title: (id: string) => string, now: string) => Cell[]
  include?: (row: Entry) => boolean
}
const createdDay = (row: Entry) => qatarDay(row.created)
const dueDay = (row: Entry) => row.data.date
const duration = (start: string, end: string) => start && end ? Math.max(0, Math.round((Date.parse(end) - Date.parse(start)) / 60_000)) : ''

export function slaResult(row: Entry, now: string) {
  if (row.data.slaException) return 'Exception'
  if (row.data.slaCompletedAt) return row.data.slaCompletedAt <= row.data.slaDueAt ? 'Met' : 'Breached'
  return row.data.slaDueAt < now ? 'Overdue' : 'Pending'
}

export const operationalReportLabels = {
  'service-delivery': 'Service delivery',
  attendance: 'Employee attendance',
  inspections: 'Inspection quality',
  corrections: 'Corrective actions',
  complaints: 'Complaint resolution',
  sla: 'SLA compliance',
  maintenance: 'Equipment maintenance',
  consumption: 'Inventory consumption',
  incidents: 'Safety incidents',
}
export type OperationalReport = keyof typeof operationalReportLabels

const reports: Record<OperationalReport, Report> = {
  'service-delivery': {
    kinds: ['work'], date: dueDay,
    columns: ['Work order', 'Location', 'Scheduled date', 'Status', 'Completed at (UTC)', 'On time'],
    cells: (row, title) => [row.title, title(row.data.site), row.data.date, row.status, row.data.completedAt ?? '',
      row.data.completedAt ? (qatarDay(row.data.completedAt) <= row.data.date ? 'Yes' : 'No') : ''],
  },
  attendance: {
    kinds: ['shifts'], date: dueDay,
    columns: ['Shift', 'Employee', 'Location', 'Date', 'Status', 'Check-in (UTC)', 'Check-out (UTC)', 'Elapsed minutes'],
    cells: (row, title) => [row.title, title(row.data.employee), title(row.data.site), row.data.date, row.status,
      row.data.checkedIn ?? '', row.data.checkedOut ?? '', duration(row.data.checkedIn, row.data.checkedOut)],
  },
  inspections: {
    kinds: ['inspections'], date: createdDay,
    columns: ['Inspection', 'Location', 'Date', 'Result', 'Score (%)', 'Critical failure'],
    cells: (row, title) => [row.title, title(row.data.site), createdDay(row), row.status, Number(row.data.score), row.data.critical],
  },
  corrections: {
    kinds: ['corrections'], date: dueDay,
    columns: ['Corrective action', 'Location', 'Due date', 'Status'],
    cells: (row, title) => [row.title, title(row.data.site), row.data.date, row.status],
  },
  complaints: {
    kinds: ['requests'], date: createdDay,
    columns: ['Request', 'Location', 'Opened (UTC)', 'Priority', 'Status', 'Resolution', 'Resolved (UTC)', 'Closed (UTC)', 'Rating'],
    cells: (row, title) => [row.title, title(row.data.site), row.created, row.data.priority, row.status, row.data.resolution ?? '', row.data.resolvedAt ?? '', row.data.closedAt ?? '', row.data.feedbackRating ?? ''],
  },
  sla: {
    kinds: ['requests', 'corrections'], date: row => qatarDay(row.data.slaDueAt),
    include: row => !!row.data.slaDueAt,
    columns: ['Record type', 'Title', 'Location', 'Deadline (UTC)', 'Completed (UTC)', 'Result', 'Time basis'],
    cells: (row, title, now) => [row.kind, row.title, title(row.data.site), row.data.slaDueAt, row.data.slaCompletedAt ?? '',
      slaResult(row, now), row.data.slaClock ?? 'Elapsed time'],
  },
  maintenance: {
    kinds: ['maintenance'], date: dueDay,
    columns: ['Service', 'Equipment', 'Service date', 'Next service date', 'Status'],
    cells: (row, title) => [row.title, title(row.data.asset), row.data.date, row.data.next, row.status],
  },
  consumption: {
    kinds: ['stock-movement'], date: createdDay, include: row => row.data.movement === 'consumption',
    columns: ['Supply', 'Date', 'Quantity used', 'Reason'],
    cells: (row, title) => [title(row.data.item) || row.title, createdDay(row), -Number(row.data.amount), row.data.reason],
  },
  incidents: {
    kinds: ['safety'], date: dueDay,
    columns: ['Incident', 'Location', 'Date', 'Severity', 'Status'],
    cells: (row, title) => [row.title, title(row.data.site), row.data.date, row.data.severity, row.status],
  },
}

export function availableOperationalReports(role: string, readable?: string[]): OperationalReport[] {
  const ids = Object.keys(reports) as OperationalReport[]
  if (role === 'owner' || role === 'manager') return ids
  if (role === 'supervisor') return ['service-delivery', 'inspections', 'corrections', 'complaints', 'sla']
  if (role === 'customer') return ['complaints']
  if (role === 'employee' || role === 'finance-officer') return []
  return ids.filter(id => reports[id].kinds.every(kind => readable?.includes(kind)))
}

export function isOperationalReport(id: string | null): id is OperationalReport {
  return id !== null && Object.hasOwn(reports, id)
}

export function operationalReportStatuses(id: OperationalReport) {
  if (id === 'sla') return ['Met', 'Breached', 'Overdue', 'Pending', 'Exception']
  if (id === 'consumption') return ['Recorded']
  return [...new Set(reports[id].kinds.flatMap(kind => modules[kind]?.states ?? []))]
}

type ReportFilters = { site?: string; customer?: string; status?: string }

export function operationalReportRows(id: OperationalReport, rows: Entry[], from: string, through: string, now: string, filters: ReportFilters = {}) {
  const report = reports[id]
  const records = new Map(rows.map(row => [row.id, row]))
  const location = (row: Entry) => {
    if (row.kind === 'maintenance') return records.get(row.data.asset)?.data.site
    if (row.kind === 'stock-movement') return records.get(row.data.item)?.data.site
    return row.data.site
  }
  const matching = rows.filter(row => {
    if (!report.kinds.includes(row.kind) || (report.include && !report.include(row))) return false
    if (filters.status && filters.status !== (id === 'sla' ? slaResult(row, now) : row.status)) return false
    if (!filters.site && !filters.customer) return true
    const siteId = location(row)
    if (!siteId || (filters.site && filters.site !== siteId)) return false
    return !filters.customer || records.get(siteId)?.data.customer === filters.customer
  }).map(row => ({ row, date: report.date(row) })).filter(item => item.date >= from && item.date <= through)
    .sort((a, b) => a.date.localeCompare(b.date) || a.row.title.localeCompare(b.row.title))
  return [report.columns, ...matching.map(({ row }) => report.cells(row, id => records.get(id)?.title ?? '', now))]
}
