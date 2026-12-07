import type { NextRequest } from 'next/server'
import { qatarDate } from '../../../../../lib/catalog'
import { entries } from '../../../../../lib/db'
import { integrationTenant } from '../../../../../lib/integration-keys'

export function GET(request: NextRequest) {
  const headers = { 'Cache-Control': 'private, no-store' }
  const tenant = integrationTenant(request.headers.get('authorization'), 'compliance-key')
  if (!tenant) return Response.json({ error: 'Compliance integration access denied.' }, { status: 401, headers })
  const through = request.nextUrl.searchParams.get('through')
  const end = through && /^\d{4}-\d{2}-\d{2}$/.test(through) ? new Date(through + 'T00:00:00Z') : undefined
  if (!end || !Number.isFinite(end.getTime()) || end.toISOString().slice(0, 10) !== through) {
    return Response.json({ error: 'Choose a valid through date.' }, { status: 400, headers })
  }
  const today = qatarDate()
  const rows = entries(tenant)
  const activeStaff = new Set(rows.filter(row => row.kind === 'workforce' && row.status === 'Active').map(row => row.id))
  const eligible = rows.filter(row => row.data.date && row.data.date <= through)
    .sort((a, b) => a.data.date.localeCompare(b.data.date) || a.id.localeCompare(b.id))
  const due = (date: string) => date < today ? 'Overdue' : date === today ? 'Due today' : 'Upcoming'
  return Response.json({
    version: 1, asOf: today, through,
    equipment: eligible.filter(row => row.kind === 'assets' && row.status !== 'Retired').map(row => ({
      id: row.id, siteId: row.data.site, title: row.title, serviceDue: row.data.date, due: due(row.data.date),
    })),
    training: eligible.filter(row => row.kind === 'training' && activeStaff.has(row.data.employee) && !row.data.successor).map(row => ({
      id: row.id, employeeId: row.data.employee, course: row.title, status: row.status, expiry: row.data.date, due: due(row.data.date),
    })),
  }, { headers })
}
