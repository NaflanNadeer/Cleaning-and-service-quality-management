import { slaResult } from './operational-reports'
import { customPermissionSet, customStatuses, customWritable, isCustomRole, isDelegatedRole, rolePermissions, workspaceRole } from './roles'
import { hourMinutes, serviceDeadline } from './service-hours'
import { lineQuantities, purchaseLines, receiptLines, sortedLines, supplierCreditTotal, supplierRefundBalance, supplierRefunds, type InvoiceLine, type PurchaseLine, type ReceiptLine } from './purchasing'
import { randomBytes, randomUUID } from 'node:crypto'
import { add, audit, db, entries, entry, transaction, update } from './db'
import { checklistFields, checklistVisibility, validChecklistField } from './checklists'
import { inspectionCriteria, modules, qatarDate, type Entry } from './catalog'
import { contractMetrics, minorUnits, qatarDay } from './contract-metrics'
import { notify } from './notifications'
import { subscription } from './subscriptions'
import { addMembership, identities } from './workspaces'
import { passwordHash, type Actor } from './auth'

export class Rejected extends Error {
  constructor(message: string, public status = 400) { super(message) }
}
export function requireThat(condition: unknown, message = 'This action is unavailable.', status = 400): asserts condition {
  if (!condition) throw new Rejected(message, status)
}
export function accountPermissions(user: Pick<Actor, 'tenant' | 'role' | 'scope'>) {
  const role = workspaceRole(user)
  if (!isCustomRole(role)) return rolePermissions(role)
  const record = entry(user.tenant, role.slice(7))
  if (record?.kind !== 'custom-roles' || record.status !== 'Active') return customPermissionSet('Unavailable role', [], [], [])
  return customPermissionSet(record.title, JSON.parse(record.data.readable), JSON.parse(record.data.writable), JSON.parse(record.data.statuses))
}

export function saveCustomRole(user: Actor, id: string, input: Record<string, unknown>) {
  requireThat(user.role === 'owner', 'Permission denied.', 403)
  const { title, readable, writable, statuses } = input
  requireThat(typeof title === 'string' && title.trim().length > 0 && title.trim().length <= 80, 'Enter a role name up to 80 characters.')
  const status = input.status ?? 'Active'
  requireThat(status === 'Active' || status === 'Archived', 'Choose a valid role status.')
  const allowedRead = Object.keys(modules).filter(kind => kind !== 'field-reviews')
  const checked = (values: unknown, allowed: string[]) => {
    requireThat(Array.isArray(values) && values.length <= allowed.length &&
      values.every(value => typeof value === 'string' && allowed.includes(value)), 'Choose valid module permissions.')
    return [...new Set<string>(values)]
  }
  const read = checked(readable, allowedRead)
  const write = checked(writable, customWritable.filter(kind => read.includes(kind)))
  const editStatus = checked(statuses, customStatuses.filter(kind => read.includes(kind)))
  requireThat(read.length > 0, 'Choose at least one module to view.')
  const data = { readable: JSON.stringify(read), writable: JSON.stringify(write), statuses: JSON.stringify(editStatus) }
  requireThat(!entries(user.tenant).some(row => row.kind === 'custom-roles' && row.id !== id &&
    row.title.toLowerCase() === title.trim().toLowerCase()), 'This role name is already used.', 409)
  const role = id ? accessible(user, id) : undefined
  requireThat(!role || role.kind === 'custom-roles', 'Custom role unavailable.', 404)
  if (role) db.prepare('UPDATE entries SET title=?, status=?, data=? WHERE tenant=? AND id=?')
    .run(title.trim(), status, JSON.stringify(data), user.tenant, role.id)
  const roleId = role?.id ?? add(user.tenant, 'custom-roles', title.trim(), status, data)
  audit(user.tenant, user.id, 'account:custom-role-saved', roleId)
  return roleId
}

export function assignAccountRole(user: Actor, id: string, role: unknown) {
  requireThat(user.role === 'owner', 'Permission denied.', 403)
  const account = db.prepare("SELECT scope FROM accounts WHERE tenant=? AND id=? AND role='manager' AND active=1").get(user.tenant, id)
  requireThat(account && (account.scope === '' || String(account.scope).startsWith('role:')), 'Choose an active workspace manager or delegated account.', 404)
  const scope = role === 'manager' ? '' : 'role:' + assignableRole(user, role)
  db.prepare('UPDATE accounts SET scope=? WHERE tenant=? AND id=?').run(scope, user.tenant, id)
  audit(user.tenant, user.id, 'account:role-updated', id)
}

function assignableRole(user: Actor, role: unknown) {
  if (isDelegatedRole(role)) {
    requireThat(role !== 'team-leader', 'Assign team leaders through a scoped invitation.')
    return role
  }
  requireThat(isCustomRole(role), 'Invalid role.')
  const record = entry(user.tenant, role.slice(7))
  requireThat(record?.kind === 'custom-roles' && record.status === 'Active', 'Custom role unavailable.', 404)
  return role
}

export function isManager(user: Actor) {
  return user.role === 'owner' || (user.role === 'manager' && !user.scope)
}
export function isSiteSupervisor(user: Actor) {
  return workspaceRole(user) === 'supervisor'
}
function withinSite(user: Actor, siteId: string | undefined) {
  const seen = new Set<string>()
  const roots = new Set(user.scope.startsWith('sites:') ? user.scope.slice(6).split(',') : [user.scope])
  let site = siteId
  while (site && !seen.has(site)) {
    const location = entry(user.tenant, site)
    if (location?.kind !== 'sites' || location.status !== 'Active') return false
    if (roots.has(site)) return true
    seen.add(site)
    site = location.data.parent
  }
  return false
}
export function visible(user: Actor, row: Entry, permission = accountPermissions(user)) {
  if (['accounting-key', 'compliance-key', 'quotation-key', 'xero-connection', 'xero-bills', 'xero-bill-exports'].includes(row.kind)) return false
  if (row.kind === 'custom-roles') return user.role === 'owner'
  if (isManager(user)) return true
  const role = workspaceRole(user)
  if (role === 'team-leader') {
    const team = user.scope.slice(5)
    const onTeam = (employee: string) => {
      const person = employee && entry(user.tenant, employee)
      return person && person.kind === 'workforce' && person.data.team === team
    }
    if (row.kind === 'workforce') return row.data.team === team
    if (row.kind === 'work' || row.kind === 'shifts') return !!onTeam(row.data.employee)
    return row.kind === 'sites' && entries(user.tenant).some(item =>
      (item.kind === 'work' || item.kind === 'shifts') && item.data.site === row.id && onTeam(item.data.employee))
  }
  if (permission) return permission.readable.includes(row.kind) && (row.kind !== 'safety-documents' || row.status === 'Active')
  if (isSiteSupervisor(user)) {
    if (row.kind === 'sites') return withinSite(user, row.id)
    if (row.kind === 'safety-documents') return row.status === 'Active' && withinSite(user, row.data.site)
    if (['work', 'inspections', 'corrections', 'requests', 'field-reviews'].includes(row.kind)) return withinSite(user, row.data.site)
    if (row.kind === 'workforce') return withinSite(user, row.data.site) || entries(user.tenant).some(task => task.kind === 'work' && task.data.employee === row.id && withinSite(user, task.data.site))
    if (row.kind === 'inspection-templates') return row.status === 'Published' ||
      entries(user.tenant).some(record => record.kind === 'inspections' && record.data.template === row.id && withinSite(user, record.data.site))
    return false
  }
  if (user.role === 'customer') {
    if (row.kind === 'sites') return row.data.customer === user.scope
    if (row.kind === 'service-reports') return row.data.customer === user.scope
    if (row.kind === 'requests') return entry(user.tenant, row.data.site)?.data.customer === user.scope
    return false
  }
  if (user.role === 'employee' && row.kind === 'requests') return row.data.employee === user.scope
  if (row.kind === 'safety-documents' && row.status === 'Active') {
    const staff = entry(user.tenant, user.scope)
    return staff?.data.site === row.data.site || entries(user.tenant).some(task => task.kind === 'work' && task.data.employee === user.scope && task.data.site === row.data.site)
  }
  if (row.kind === 'sites') return entries(user.tenant).some(task => task.data.employee === user.scope && task.data.site === row.id && ['work', 'shifts', 'corrections', 'requests'].includes(task.kind))
  return ['work', 'shifts', 'corrections', 'training'].includes(row.kind) && row.data.employee === user.scope
}
export function validateWorkChecklist(row: Entry, answers: unknown) {
  const fields = checklistFields(row.data.items)
  requireThat(Array.isArray(answers) && answers.length === fields.length, 'Complete every checklist item before submitting work.')
  const visibleFields = checklistVisibility(fields, answers)
  fields.forEach((field, index) => {
    if (!visibleFields[index]) {
      requireThat(answers[index] === null, 'Only answer checklist fields that apply to this work.')
      return
    }
    const answer: unknown = answers[index]
    if (field.type === 'check') requireThat(answer === true, 'Confirm every checklist item before completing work.')
    else if (field.type === 'before' || field.type === 'after') requireThat(answer === true && row.data[field.type], 'Upload the required photo evidence.')
    else if (field.type === 'choice') requireThat(typeof answer === 'string' && field.options.includes(answer), 'Select an available checklist option.')
    else if (field.type === 'number') requireThat(typeof answer === 'string' && /^-?\d{1,9}(\.\d{1,6})?$/.test(answer), 'Enter a valid checklist number.')
    else requireThat(typeof answer === 'string' && answer.trim() && answer.length <= 300, 'Enter a checklist response of up to 300 characters.')
  })
}

export function reviewFieldEvidence(user: Actor, id: string, decision: unknown, notes: unknown) {
  requireThat(isManager(user) || isSiteSupervisor(user), 'Permission denied.', 403)
  const review = accessible(user, id)
  requireThat(review.kind === 'field-reviews' && (decision === 'Accepted' || decision === 'Dismissed') &&
    typeof notes === 'string' && notes.trim() && notes.length <= 1000, 'Choose a review decision and enter review notes.')
  if (review.status !== 'Pending') {
    requireThat(review.status === decision && review.data.reviewNotes === notes.trim(), 'A decision has already been recorded.', 409)
    return
  }
  review.status = decision
  review.data.reviewNotes = notes.trim()
  review.data.reviewedBy = user.email
  review.data.reviewedAt = new Date().toISOString()
  update(user.tenant, review)
  audit(user.tenant, user.id, 'work:field-evidence-reviewed', id)
}

export function accessible(user: Actor, id: string) {
  const row = entry(user.tenant, id)
  requireThat(row && visible(user, row), 'Record unavailable.', 404)
  return row
}
function nextDay(date: string, offset: number) {
  const value = new Date(date + 'T00:00:00Z')
  value.setUTCDate(value.getUTCDate() + offset)
  return value.toISOString().slice(0, 10)
}
function assertDate(value: string) {
  requireThat(/^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && nextDay(value, 0) === value, 'Enter a valid date.')
}
function applicableContract(tenant: string, site: string) {
  const date = qatarDate()
  const contracts = entries(tenant).filter(row => row.kind === 'contracts' && row.status === 'Active' && row.data.start <= date && row.data.end >= date && (!row.data.supersededFrom || date < row.data.supersededFrom))
    .sort((a, b) => b.data.start.localeCompare(a.data.start) || b.created.localeCompare(a.created) || a.id.localeCompare(b.id))
  const seen = new Set<string>()
  let location = site
  while (location && !seen.has(location)) {
    seen.add(location)
    const matched = contracts.find(contract => contract.data.site === location)
    if (matched) return matched
    location = entry(tenant, location)?.data.parent ?? ''
  }
}

function slaDeadline(tenant: string, data: Entry['data'], contract: Entry | undefined, minutes: string | undefined) {
  if (!contract || !minutes || Number(minutes) < 1) return
  const { slaOpens, slaCloses, slaWeekdays, slaSupervisorMinutes, slaManagementMinutes, slaEscalationMinutes } = contract.data
  const sites = new Set<string>()
  let location = data.site
  while (location && !sites.has(location)) {
    sites.add(location)
    location = entry(tenant, location)?.data.parent ?? ''
  }
  const applicable = slaOpens && slaCloses && slaWeekdays
    ? entries(tenant).filter(row => row.status === 'Active' && ['closures', 'seasonal-hours'].includes(row.kind) && (!row.data.site || sites.has(row.data.site)))
    : []
  const specificity = new Map([...sites].map((id, index) => [id, index]))
  const hours = slaOpens && slaCloses && slaWeekdays ? {
    opens: slaOpens, closes: slaCloses, weekdays: slaWeekdays,
    closures: applicable.filter(row => row.kind === 'closures').map(row => ({ start: row.data.start, end: row.data.end })),
    seasonal: applicable.filter(row => row.kind === 'seasonal-hours')
      .sort((a, b) => (specificity.get(a.data.site) ?? sites.size) - (specificity.get(b.data.site) ?? sites.size) ||
        b.data.start.localeCompare(a.data.start) || b.created.localeCompare(a.created) || a.id.localeCompare(b.id))
      .map(({ data: { start, end, opens, closes, weekdays } }) => ({ start, end, opens, closes, weekdays })),
  } : undefined
  data.slaContract = contract.id
  data.slaDueAt = serviceDeadline(Date.now(), Number(minutes), hours)
  data.slaClock = hours ? 'Working hours' : 'Elapsed time'
  const escalations = [
    ['slaSupervisorAt', slaSupervisorMinutes],
    ['slaManagementAt', slaManagementMinutes],
    ['slaEscalateAt', slaEscalationMinutes],
  ]
  for (const [stage, delay] of escalations) {
    if (delay !== undefined) data[stage] = new Date(Date.parse(data.slaDueAt) + Number(delay) * 60_000).toISOString()
  }
}

export function create(user: Actor, kind: string, input: Record<string, unknown>) {
  requireThat(isManager(user) || accountPermissions(user)?.writable.includes(kind) || (isSiteSupervisor(user) && ['inspections', 'corrections', 'requests'].includes(kind)) || (user.role === 'customer' && kind === 'requests'), 'Permission denied.', 403)
  requireThat(Object.hasOwn(modules, kind), 'Unknown module.')
  requireThat(!['stock-movement','purchase-receipts','purchase-returns','supplier-invoices','field-reviews'].includes(kind), 'This record is generated by its source workflow.')
  const module = modules[kind]
  const data: Entry['data'] = {}
  for (const field of module.fields) {
    const raw = input[field.key]
    requireThat(raw == null || typeof raw === 'string', 'Enter valid field values.')
    const value = typeof raw === 'string' ? raw.trim() : ''
    requireThat(value.length <= (field.type === 'textarea' ? 4000 : 250), field.label + ' is too long.')
    if (!value && field.optional) continue
    requireThat(value, field.label + ' is required.')
    if (field.source) requireThat(accessible(user, value).kind === field.source, 'Invalid reference.')
    if (field.options) requireThat(field.options.includes(value), 'Invalid selection.')
    if (field.type === 'date') assertDate(value)
    if (field.type === 'time') requireThat(/^([01]\d|2[0-3]):[0-5]\d$/.test(value), 'Invalid time.')
    if (field.type === 'email') requireThat(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), 'Invalid email.')
    if (field.type === 'number') requireThat(/^\d{1,8}$/.test(value), 'Enter a non-negative whole number.')
    if (field.type === 'money') requireThat(/^\d{1,8}(\.\d{1,2})?$/.test(value), 'Enter a QAR amount with up to two decimal places.')
    data[field.key] = field.type === 'email' ? value.toLowerCase() : value
  }
  if (kind === 'workforce' || (kind === 'sites' && data.kind === 'Site')) requireCapacity(user, kind)
  const title = data.title
  delete data.title
  let status = module.states[0]
  if (kind === 'sites' && data.parent) requireThat(entry(user.tenant, data.parent)?.data.customer === data.customer, 'Parent must belong to the same customer.')
  if (kind === 'work' || kind === 'shifts') {
    if (data.contract) {
      const contract = accessible(user, data.contract)
      requireThat(contract.status === 'Active' && data.date >= contract.data.start && data.date <= contract.data.end &&
        (!contract.data.supersededFrom || data.date < contract.data.supersededFrom),
      'Choose an active contract covering this date.')
      let location = data.site
      const visited = new Set<string>()
      while (location && location !== contract.data.site && !visited.has(location)) {
        visited.add(location)
        location = entry(user.tenant, location)?.data.parent ?? ''
      }
      requireThat(location === contract.data.site, 'The contract must cover the work location.')
    }
    if (data.visitType === 'Unplanned') requireThat(data.contract, 'Select the contract for the unplanned visit.')
  }
  if (kind === 'costs' && data.supplierInvoice) {
    const invoice = accessible(user, data.supplierInvoice)
    const amount = minorUnits(data.amount)
    requireThat(amount > 0, 'Enter a positive allocation amount.')
    const records = entries(user.tenant)
    const allocations = records.filter(row => row.kind === 'costs' && row.data.supplierInvoice === invoice.id)
    const duplicate = allocations.find(row => row.data.contract === data.contract && row.title.toLowerCase() === title.toLowerCase())
    if (duplicate) {
      requireThat(duplicate.data.date === data.date && duplicate.data.category === data.category &&
        minorUnits(duplicate.data.amount) === amount, 'This invoice allocation reference is already used.', 409)
      return duplicate.id
    }
    const allocated = allocations.filter(row => row.status !== 'Voided').reduce((total, row) => total + minorUnits(row.data.amount), 0)
    const balance = Number(invoice.data.amountMinor) - supplierCreditTotal(records, invoice.id)
    requireThat(amount <= balance - allocated, 'Allocation exceeds the available supplier invoice balance.', 409)
  }
  if (kind === 'contract-receipts') {
    requireThat(minorUnits(data.amount) > 0 && data.date <= qatarDate(), 'Enter a positive payment received on or before today.')
    const duplicate = entries(user.tenant).find(row => row.kind === kind && row.data.contract === data.contract && row.title.toLowerCase() === title.toLowerCase())
    if (duplicate) {
      requireThat(duplicate.data.date === data.date && minorUnits(duplicate.data.amount) === minorUnits(data.amount), 'This payment reference is already used.', 409)
      return duplicate.id
    }
  }
  if (kind === 'closures') requireThat(data.end >= data.start, 'The last day cannot precede the first day.')
  if (kind === 'seasonal-hours') {
    const weekdays = data.weekdays.split(',').map(day => day.trim())
    requireThat(data.end >= data.start && hourMinutes(data.closes) - hourMinutes(data.opens) >= 60 &&
      weekdays.length <= 7 && weekdays.every(day => /^[1-7]$/.test(day)), 'Enter an ordered date range, a working window of at least one hour and valid ISO weekdays.')
    data.weekdays = [...new Set(weekdays)].join(',')
  }
  if (kind === 'schedules' && data.weekdays) {
    const days = data.weekdays.split(',').map(day => day.trim())
    requireThat(days.length <= 7 && days.every(day => /^[1-7]$/.test(day)), 'Use ISO weekdays from 1 (Monday) to 7 (Sunday), separated by commas.')
    data.weekdays = [...new Set(days)].join(',')
  }
  if (kind === 'contracts') {
    requireThat(data.end >= data.start && Number(data.target) <= 100 && (!data.qualityTarget || Number(data.qualityTarget) <= 100), 'Check contract dates and SLA targets.')
    if (data.renewalNoticeDays) requireThat(Number(data.renewalNoticeDays) <= 3650, 'Set a renewal notice period up to 3650 days.')
    if (data.renewalActivation === 'Activate on effective date') requireThat(data.renewalDays, 'Set the automatic renewal term before enabling activation.')
    if (data.renewalDays) requireThat(Number(data.renewalDays) >= 1 && Number(data.renewalDays) <= 3650, 'Set a renewal term between 1 and 3650 days.')
    if (data.slaOpens || data.slaCloses || data.slaWeekdays) {
      const weekdays = data.slaWeekdays?.split(',').map(day => day.trim()) ?? []
      requireThat(data.slaOpens && data.slaCloses && hourMinutes(data.slaCloses) - hourMinutes(data.slaOpens) >= 60 &&
        weekdays.length >= 1 && weekdays.length <= 7 && weekdays.every(day => /^[1-7]$/.test(day)), 'Set a working window of at least one hour and choose its ISO weekdays.')
      data.slaWeekdays = [...new Set(weekdays)].join(',')
    }
    for (const key of ['slaSupervisorMinutes', 'slaManagementMinutes']) {
      if (data[key] !== undefined) requireThat(Number(data[key]) <= 43_200, 'Notification delay must be between zero minutes and 30 days.')
    }
    for (const key of ['responseMinutes', 'correctionMinutes', 'urgentCorrectionMinutes', 'slaEscalationMinutes']) {
      if (data[key] !== undefined) requireThat(Number(data[key]) >= 1 && Number(data[key]) <= 43_200, 'SLA duration must be between 1 minute and 30 days.')
    }
  }
  if (kind === 'requests' || kind === 'corrections') {
    const contract = applicableContract(user.tenant, data.site)
    slaDeadline(user.tenant, data, contract, kind === 'requests' ? contract?.data.responseMinutes : contract?.data.correctionMinutes)
  }
  if (kind === 'checklists') {
    data.items = checklistItems(data.items)
    data.version = '1'
  }
  if (kind === 'work' || kind === 'schedules') {
    const checklist = accessible(user, data.checklist)
    requireThat(checklist.status === 'Published', 'Choose a published checklist.')
    if (kind === 'work') {
      data.items = checklist.data.items
      data.checklistVersion = checklist.data.version ?? '1'
    }
  }
  if (kind === 'purchase-orders') {
    const supplier = accessible(user, data.supplier)
    requireThat(supplier.status === 'Active', 'Choose an active supplier.')
    const extra = input.lines ?? []
    requireThat(Array.isArray(extra) && extra.length <= 19, 'Purchase orders support up to 20 lines.')
    const lines = [{ item: data.item, quantity: data.quantity, unitCost: data.unitCost }, ...extra].map(raw => {
      requireThat(raw && typeof raw === 'object', 'Enter a valid purchase line.')
      const { item, quantity, unitCost } = raw
      requireThat(typeof item === 'string' && typeof quantity === 'string' && /^\d{1,7}$/.test(quantity) && Number(quantity) > 0 &&
        typeof unitCost === 'string' && /^\d{1,8}(\.\d{1,2})?$/.test(unitCost), 'Enter a supply, positive quantity and valid unit price for every line.')
      const stock = accessible(user, item)
      requireThat(stock.kind === 'inventory' && (!stock.data.supplier || stock.data.supplier === supplier.id), 'Choose stock associated with the selected supplier.')
      return { item, quantity: Number(quantity), unitCost, received: 0 } satisfies PurchaseLine
    })
    requireThat(new Set(lines.map(line => line.item)).size === lines.length, 'Combine duplicate stock items into one line.')
    const total = lines.reduce((sum, line) => sum + line.quantity * minorUnits(line.unitCost), 0)
    requireThat(Number.isSafeInteger(total), 'The order total exceeds the supported limit.')
    data.lines = JSON.stringify(lines)
    data.received = '0'
  }
  if (kind === 'safety-documents') data.preparedBy = user.id
  if (kind === 'training' && data.renewAfterDays !== undefined) requireThat(Number(data.renewAfterDays) >= 30 && Number(data.renewAfterDays) <= 3650, 'Set a certification renewal interval between 30 and 3650 days.')
  if (kind === 'training' && data.passingScore !== undefined) requireThat(Number(data.passingScore) <= 100, 'Enter a passing score up to 100.')
  if (kind === 'inventory') status = Number(data.quantity) <= Number(data.minimum) ? 'Low stock' : 'In stock'
  if (kind === 'inspection-templates') {
    const criteria = inspectionCriteria(data.criteria)
    requireThat(criteria.length > 0 && criteria.length <= 40 && criteria.every(item => item.title && item.weight > 0 && ['critical', 'standard'].includes(item.level)) && Number(data.threshold) <= 100, 'Enter 1 to 40 criteria with positive weights, a valid severity, and a passing score up to 100.')
  }
  if (kind === 'inspections') {
    const work = accessible(user, data.work)
    requireThat(work.status === 'Completed', 'Inspect completed work.')
    if (data.template) {
      const template = accessible(user, data.template)
      if (input.reinspection === undefined) requireThat(template.status === 'Published', 'Choose a published inspection template.')
      const criteria = inspectionCriteria(template.data.criteria)
      const results = input.results
      requireThat(Array.isArray(results) && results.length === criteria.length && results.every(result => result === 'pass' || result === 'fail'), 'Provide a result for every criterion.')
      const earned = criteria.reduce((sum, criterion, index) => sum + (results[index] === 'pass' ? criterion.weight : 0), 0)
      data.score = String(Math.floor(100 * earned / criteria.reduce((sum, criterion) => sum + criterion.weight, 0)))
      data.critical = criteria.some((criterion, index) => criterion.level === 'critical' && results[index] === 'fail') ? 'Yes' : 'No'
      data.criteria = template.data.criteria
      data.results = JSON.stringify(results)
      data.threshold = template.data.threshold
    } else requireThat(data.score !== undefined && Number(data.score) <= 100 && data.critical, 'Enter a score from 0 to 100 and a critical failure result.')
    if (input.reinspection !== undefined) {
      requireThat(typeof input.reinspection === 'string', 'Invalid corrective action.')
      const action = accessible(user, input.reinspection)
      const original = action.data.inspection && accessible(user, action.data.inspection)
      requireThat(action.kind === 'corrections' && action.status === 'Ready for review' && original && original.kind === 'inspections' && original.data.work === work.id && original.data.template && original.data.template === data.template && original.data.inspector !== user.id, 'Reinspection requires a different inspector, the original template, and a correction ready for review.')
      data.reinspection = action.id
    }
    status = data.critical === 'Yes' || Number(data.score) < Number(data.threshold ?? 85) ? 'Failed' : 'Passed'
    data.site = work.data.site
    const contract = applicableContract(user.tenant, data.site)
    if (contract?.data.qualityTarget !== undefined) {
      data.slaContract = contract.id
      data.slaQualityTarget = contract.data.qualityTarget
      data.slaQualityResult = data.critical === 'No' && Number(data.score) >= Number(contract.data.qualityTarget) ? 'Met' : 'Breached'
    }
    data.employee = work.data.employee
    data.inspector = user.id
  }
  if (kind === 'corrections' && data.inspection) requireThat(accessible(user, data.inspection).data.site === data.site, 'The correction must use the inspection location.')
  if (kind === 'maintenance') requireThat(data.next >= data.date, 'The next service cannot precede the service date.')
  const id = add(user.tenant, kind, title, status, data)
  if (kind === 'maintenance') {
    const asset = accessible(user, data.asset)
    if (!asset.data.lastService || data.date >= asset.data.lastService) {
      asset.data.lastService = data.date
      asset.data.date = data.next
      update(user.tenant, asset)
    }
  }
  if (kind === 'inspections' && data.reinspection) {
    const correction = accessible(user, data.reinspection)
    correction.data.reinspection = id
    correction.status = status === 'Passed' ? 'Verified' : 'Open'
    if (correction.status === 'Verified') correction.data.slaCompletedAt = new Date().toISOString()
    update(user.tenant, correction)
    audit(user.tenant, user.id, 'correction:reinspected', correction.id)
  }
  if (kind === 'inspections' && status === 'Failed') {
    const message = 'Failed inspection: ' + title
    notifySiteSupervisors(user.tenant, data.site, 'inspection-failed:' + id, message)
    notify(user.tenant, { role: 'management' }, 'inspection-failed:' + id, message)
  }
  if (kind === 'inspections' && status === 'Failed' && !data.reinspection) {
    const details = { inspection: id, site: data.site, employee: data.employee, date: nextDay(qatarDate(), 1), notes: data.notes }
    const contract = applicableContract(user.tenant, data.site)
    slaDeadline(user.tenant, details, contract, data.critical === 'Yes' ? contract?.data.urgentCorrectionMinutes || contract?.data.correctionMinutes : contract?.data.correctionMinutes)
    const correction = add(user.tenant, 'corrections', 'Rework · ' + title, 'Open', details)
    notify(user.tenant, { role: 'employee', scope: data.employee }, 'correct:' + correction, 'You have a new corrective action: ' + title)
  }
  if (data.employee && ['work', 'shifts', 'corrections', 'training'].includes(kind)) {
    notify(user.tenant, { role: 'employee', scope: data.employee }, 'assign:' + id, 'New ' + module.singular + ': ' + title)
  }
  if (kind === 'requests') {
    const message = 'New ' + data.priority.toLowerCase() + ' service request: ' + title
    notify(user.tenant, { role: 'management' }, 'request:' + id, message)
    if (data.priority === 'Urgent') notifySiteSupervisors(user.tenant, data.site, 'request:' + id, message)
  }
  audit(user.tenant, user.id, 'create:' + kind, id)
  return id
}
export function allocateShiftLabour(user: Actor, id: string, hourlyRate: unknown) {
  requireThat(isManager(user), 'Permission denied.', 403)
  const shift = accessible(user, id)
  requireThat(shift.kind === 'shifts' && shift.status === 'Checked out' && shift.data.contract, 'Choose a completed shift assigned to a contract.')
  requireThat(typeof hourlyRate === 'string' && /^\d{1,6}(\.\d{1,2})?$/.test(hourlyRate), 'Enter a valid hourly labour rate.')
  const rateMinor = minorUnits(hourlyRate)
  const minutes = Math.floor((Date.parse(shift.data.checkedOut) - Date.parse(shift.data.checkedIn)) / 60_000)
  const amountMinor = Math.round(minutes * rateMinor / 60)
  requireThat(rateMinor > 0 && Number.isSafeInteger(amountMinor) && amountMinor > 0 && amountMinor <= 9_999_999_999,
    'The shift must have a positive recorded duration and labour cost.')
  const existing = entries(user.tenant).find(row => row.kind === 'costs' && row.status !== 'Voided' && row.data.sourceShift === id)
  if (existing) {
    requireThat(Number(existing.data.hourlyRateMinor) === rateMinor && Number(existing.data.elapsedMinutes) === minutes,
      'This shift already has a labour allocation. Void it before recording a replacement.', 409)
    return existing.id
  }
  const cost = add(user.tenant, 'costs', 'Shift labour · ' + shift.title, 'Recorded', {
    contract: shift.data.contract, date: shift.data.date, category: 'Labour', amount: (amountMinor / 100).toFixed(2),
    sourceShift: id, hourlyRateMinor: String(rateMinor), elapsedMinutes: String(minutes),
  })
  audit(user.tenant, user.id, 'cost:shift-labour-allocated', cost)
  return cost
}

export function allocateContractOverhead(user: Actor, input: Record<string, unknown>) {
  requireThat(isManager(user) || workspaceRole(user) === 'finance-officer', 'Permission denied.', 403)
  const { date, amount, reference, contracts } = input
  requireThat(typeof date === 'string' && typeof reference === 'string' && reference.trim() && reference.trim().length <= 120 &&
    typeof amount === 'string' && /^\d{1,8}(\.\d{1,2})?$/.test(amount), 'Enter an overhead reference, date and QAR amount.')
  assertDate(date)
  requireThat(date <= qatarDate(), 'Overhead cannot be posted in the future.')
  requireThat(Array.isArray(contracts) && contracts.length >= 2 && contracts.length <= 100 &&
    contracts.every(id => typeof id === 'string') && new Set(contracts).size === contracts.length,
    'Select two to 100 distinct contracts.')
  const ids: string[] = [...contracts].sort()
  const total = minorUnits(amount)
  requireThat(total >= ids.length, 'Include at least one dirham for each contract.')
  const key = reference.trim().toLowerCase()
  const existing = entries(user.tenant).filter(row => row.kind === 'costs' && row.data.date === date && row.data.overheadReference === key)
  if (existing.length) {
    requireThat(existing.length === ids.length && existing.map(row => row.data.contract).sort().every((id, index) => id === ids[index]) &&
      existing.every(row => Number(row.data.overheadPoolMinor) === total), 'This overhead reference is already used.', 409)
    const previous = new Map(existing.map(row => [row.data.contract, row.id]))
    return ids.map(id => previous.get(id)!)
  }
  for (const id of ids) {
    const contract = accessible(user, id)
    requireThat(contract.kind === 'contracts' && ['Active', 'Expired'].includes(contract.status) &&
      contract.data.start <= date && contract.data.end >= date &&
      (!contract.data.supersededFrom || date < contract.data.supersededFrom), 'Every selected contract must cover the overhead date.')
  }
  const quotient = Math.floor(total / ids.length)
  return ids.map((id, index) => {
    const share = quotient + Number(index < total % ids.length)
    const cost = add(user.tenant, 'costs', 'Shared overhead · ' + reference.trim(), 'Recorded', {
      contract: id, date, category: 'Overhead', amount: (share / 100).toFixed(2),
      overheadReference: key, overheadPoolMinor: String(total),
    })
    audit(user.tenant, user.id, 'cost:overhead-allocated', cost)
    return cost
  })
}

export function voidCostAllocation(user: Actor, id: string, reason: unknown) {
  requireThat(isManager(user) || workspaceRole(user) === 'finance-officer', 'Permission denied.', 403)
  const allocation = accessible(user, id)
  requireThat(allocation.kind === 'costs' && (allocation.data.supplierInvoice || allocation.data.sourceShift || allocation.data.overheadReference), 'Choose a cost allocation.')
  requireThat(typeof reason === 'string' && reason.trim() && reason.trim().length <= 250, 'Enter a reason.')
  if (allocation.status === 'Voided') {
    requireThat(allocation.data.voidReason === reason.trim(), 'This allocation was already voided.', 409)
    return
  }
  const affected = allocation.data.overheadReference ? entries(user.tenant).filter(row =>
    row.kind === 'costs' && row.data.date === allocation.data.date &&
    row.data.overheadReference === allocation.data.overheadReference) : [allocation]
  const voidedAt = new Date().toISOString()
  for (const row of affected) {
    row.status = 'Voided'
    row.data.voidReason = reason.trim()
    row.data.voidedAt = voidedAt
    update(user.tenant, row)
    audit(user.tenant, user.id, 'cost:allocation-voided', row.id)
  }
}

export function transition(user: Actor, id: string, target: unknown, input: Record<string, unknown>) {
  const row = accessible(user, id)
  const manager = isManager(user)
  const supervisor = isSiteSupervisor(user)
  const role = workspaceRole(user)
  const permission = accountPermissions(user)
  if (permission) requireThat(permission.statuses.includes(row.kind), 'Permission denied.', 403)
  if (supervisor) requireThat(['corrections', 'requests'].includes(row.kind), 'Permission denied.', 403)
  const next = typeof target === 'string' ? target : ''
  if (row.status === next) return
  if (manager && next === 'Active' && (row.kind === 'workforce' || (row.kind === 'sites' && row.data.kind === 'Site'))) requireCapacity(user, row.kind)
  const allowed: Record<string, Record<string, string[]>> = {
    work: { Open: ['In progress'], 'In progress': ['Completed'] },
    shifts: { Scheduled: ['Checked in', ...(manager ? ['Absent'] : [])], 'Checked in': ['Checked out'] },
    corrections: { Open: ['Ready for review'], 'Ready for review': manager || supervisor || role === 'quality-officer' ? ['Verified', 'Open'] : [] },
    'field-reviews': {},
    'custom-roles': {},
    contracts: manager ? { Draft: ['Active', 'Cancelled'], Active: ['Expired'] } : {},
    requests: manager || supervisor ? {
      Open: ['In review'], 'In review': ['Resolved'], Assigned: ['In progress', 'Resolved'],
      'In progress': ['Resolved'], Resolved: ['Closed'],
    } : user.role === 'employee' && row.data.employee === user.scope ? { Assigned: ['In progress'], 'In progress': ['Resolved'] } : {},
    training: manager ? { Assigned: ['Completed'] } : {},
    'purchase-orders': manager || role === 'inventory-manager' ? { Draft: ['Ordered', 'Cancelled'], Ordered: ['Cancelled'] } : {},
    'safety-documents': manager ? { Draft: ['In review'], 'In review': ['Draft', 'Active'], Active: ['Archived'] } : {},
  }
  requireThat(user.role !== 'customer', 'Permission denied.', 403)
  if (Object.hasOwn(allowed, row.kind)) requireThat(allowed[row.kind][row.status]?.includes(next), 'This status change is unavailable.')
  else requireThat((manager || !!permission?.statuses.includes(row.kind)) && !(row.kind === 'checklists' && next === 'Published' && entries(user.tenant).some(item => item.kind === 'checklists' && item.data.previous === id)) && !['inspections', 'costs', 'inventory'].includes(row.kind) && modules[row.kind]?.states.includes(next), 'This status change is unavailable.')
  if (row.kind === 'contracts' && row.data.amendment === 'true') {
    requireThat(row.status === 'Draft' && ['Active', 'Cancelled'].includes(next), 'An issued amendment is retained as a contract version.')
    const prior = accessible(user, row.data.previous)
    requireThat(prior.kind === 'contracts' && prior.status === 'Active' && prior.data.successor === id && !prior.data.supersededFrom, 'The original active contract version is unavailable.')
    if (next === 'Active') {
      requireThat(row.data.start >= qatarDate(), 'The amendment must take effect today or later.')
      prior.data.supersededFrom = row.data.start
      audit(user.tenant, user.id, 'contract:version-superseded', prior.id)
    } else delete prior.data.successor
    update(user.tenant, prior)
  } else if (row.kind === 'contracts' && next === 'Cancelled') {
    requireThat(row.status === 'Draft' && row.data.previous, 'Only draft amendments and renewals can be cancelled.')
    const prior = accessible(user, row.data.previous)
    requireThat(prior.kind === 'contracts' && prior.data.successor === id, 'The original contract version is unavailable.')
    delete prior.data.successor
    if (row.data.automaticRenewal === 'true') prior.data.automaticRenewalDeclined = 'true'
    update(user.tenant, prior)
  }
  if (row.kind === 'contracts') {
    requireThat(!row.data.supersededFrom, 'A superseded contract version is retained for history.')
    const successor = row.data.successor && entries(user.tenant).find(item => item.id === row.data.successor)
    requireThat(!successor || successor.data.amendment !== 'true', 'Resolve the pending amendment first.')
  }
  if (row.kind === 'safety-documents' && next === 'Archived') {
    requireThat(!row.data.successor, 'Publish the pending revision before archiving this version.')
  }
  if (row.kind === 'safety-documents' && next === 'Active') {
    requireThat(row.data.preparedBy && row.data.preparedBy !== user.id, 'Another workspace manager must approve this safety document.', 403)
    row.data.approvedBy = user.id
    row.data.approvedAt = new Date().toISOString()
    if (row.data.previous) {
      const previous = accessible(user, row.data.previous)
      requireThat(previous.kind === 'safety-documents' && previous.status === 'Active' && previous.data.successor === id, 'The previous safety version is unavailable.')
      previous.status = 'Archived'
      update(user.tenant, previous)
      audit(user.tenant, user.id, 'safety:superseded', previous.id)
    }
  }
  if (row.kind === 'training' && next === 'Completed' && row.data.passingScore !== undefined) {
    requireThat(Number(row.data.assessmentScore) >= Number(row.data.passingScore), 'Record a passing assessment first.')
  }
  if (row.kind === 'corrections' && next === 'Verified' && row.data.inspection) {
    requireThat(!entry(user.tenant, row.data.inspection)?.data.template, 'A separate inspector must record a passing reinspection.')
  }
  if (row.kind === 'work' && next === 'Completed') {
    const answers = input.answers
    validateWorkChecklist(row, answers)
    row.data.answers = JSON.stringify(answers)
    row.data.completedAt = new Date().toISOString()
    row.data.completedBy = user.email
  }
  if (row.kind === 'shifts') row.data[next === 'Checked in' ? 'checkedIn' : next === 'Checked out' ? 'checkedOut' : 'absentAt'] = new Date().toISOString()
  if (row.kind === 'requests' && next === 'Resolved') {
    requireThat(typeof input.resolution === 'string' && input.resolution.trim().length > 0 && input.resolution.length <= 1000, 'Enter a resolution of up to 1000 characters.')
    row.data.resolution = input.resolution.trim()
    row.data.resolvedAt = new Date().toISOString()
  }
  if (row.kind === 'requests' && next === 'Resolved') {
    const location = entry(user.tenant, row.data.site)
    if (location) notify(user.tenant, { role: 'customer', scope: location.data.customer }, 'resolved:' + id, 'Request resolved: ' + row.title)
  }
  if (row.kind === 'requests' && next === 'Closed') row.data.closedAt = new Date().toISOString()
  if (row.kind === 'corrections' && next === 'Ready for review') {
    if (input.remediation != null) {
      requireThat(typeof input.remediation === 'string' && input.remediation.length <= 1000, 'Enter remediation notes of up to 1000 characters.')
      if (input.remediation.trim()) row.data.remediation = input.remediation.trim()
      else delete row.data.remediation
    }
    notify(user.tenant, { role: 'management' }, 'review:' + id, 'Correction ready for review: ' + row.title)
  }
  if ((row.kind === 'requests' && next === 'In review') || (row.kind === 'corrections' && next === 'Verified')) {
    row.data.slaCompletedAt = new Date().toISOString()
  }
  row.status = next
  update(user.tenant, row)
  audit(user.tenant, user.id, 'status:' + next, id)
}
export function assignRequest(user: Actor, id: string, employee: unknown) {
  requireThat(isManager(user) || isSiteSupervisor(user), 'Permission denied.', 403)
  const request = accessible(user, id)
  requireThat(request.kind === 'requests' && ['In review', 'Assigned', 'In progress'].includes(request.status), 'Review the request before assigning it.')
  requireThat(typeof employee === 'string', 'Choose an active employee.')
  const worker = accessible(user, employee)
  requireThat(worker.kind === 'workforce' && worker.status === 'Active', 'Choose an active employee.')
  if (request.data.employee === employee) return
  request.data.employee = employee
  request.data.assignedAt = new Date().toISOString()
  request.status = 'Assigned'
  update(user.tenant, request)
  notify(user.tenant, { role: 'employee', scope: employee }, 'request-assigned:' + randomUUID(), 'Service request assigned: ' + request.title)
  audit(user.tenant, user.id, 'request:assigned', id)
}

export function recordRequestFeedback(user: Actor, id: string, rating: unknown, feedback: unknown) {
  requireThat(user.role === 'customer', 'Permission denied.', 403)
  const request = accessible(user, id)
  requireThat(request.kind === 'requests' && ['Resolved', 'Closed'].includes(request.status), 'Feedback is available after resolution.')
  requireThat(typeof rating === 'string' && /^[1-5]$/.test(rating) && typeof feedback === 'string' && feedback.length <= 1000,
    'Choose a rating from 1 to 5. Feedback can be up to 1000 characters.')
  if (request.data.feedbackRating) {
    requireThat(request.data.feedbackRating === rating && (request.data.feedback ?? '') === feedback.trim(), 'Feedback has already been recorded.', 409)
    return
  }
  request.data.feedbackRating = rating
  request.data.feedback = feedback.trim()
  request.data.feedbackAt = new Date().toISOString()
  update(user.tenant, request)
  notify(user.tenant, { role: 'management' }, 'request-feedback:' + id, 'Customer feedback received: ' + request.title)
  audit(user.tenant, user.id, 'request:feedback', id)
}

export function generate(user: Actor, recordAudit = true) {
  requireThat(isManager(user), 'Permission denied.', 403)
  let count = 0
  const today = qatarDate()
  const mark = db.prepare('INSERT INTO occurrences VALUES(?,?,?) ON CONFLICT DO NOTHING')
  const rows = entries(user.tenant)
  const closures = rows.filter(row => row.kind === 'closures' && row.status === 'Active')
  for (const row of rows.filter(row => row.kind === 'schedules' && row.status === 'Active')) {
    const { date, repeat, checklist, employee, site, weekdays } = row.data
    const step = repeat === 'Weekly' ? 7 : 1
    const template = entry(user.tenant, checklist)
    if (template?.status !== 'Published' || entry(user.tenant, employee)?.status !== 'Active' || entry(user.tenant, site)?.status !== 'Active') continue
    for (let offset = 0; offset < 14; offset++) {
      const occurrence = nextDay(today, offset)
      const days = (Date.parse(occurrence) - Date.parse(date)) / 86_400_000
      if (weekdays && !weekdays.split(',').includes(String(new Date(occurrence + 'T00:00:00Z').getUTCDay() || 7))) continue
      if (closures.some(closure => (!closure.data.site || closure.data.site === site) && closure.data.start <= occurrence && closure.data.end >= occurrence)) continue
      if (days < 0 || days % step !== 0 || !mark.run(user.tenant, row.id, occurrence).changes) continue
      const id = add(user.tenant, 'work', row.title, 'Open', { date: occurrence, site, employee, checklist, items: template.data.items, checklistVersion: template.data.version ?? '1', schedule: row.id })
      if (occurrence === today) notify(user.tenant, { role: 'employee', scope: employee }, 'assign:' + id, 'Work scheduled today: ' + row.title)
      count++
    }
  }
  if (recordAudit || count) audit(user.tenant, user.id, 'schedule:generate:' + count, '')
  return count
}
export function adjustStock(user: Actor, id: string, amount: unknown, reason: unknown, movement: unknown = 'adjustment') {
  requireThat(isManager(user) || workspaceRole(user) === 'inventory-manager', 'Permission denied.', 403)
  const row = accessible(user, id)
  requireThat(row.kind === 'inventory' && typeof amount === 'number' && Number.isSafeInteger(amount) && amount !== 0 && Math.abs(amount) <= 1_000_000, 'Enter a valid stock adjustment.')
  requireThat(typeof reason === 'string' && reason.trim().length > 0 && reason.length <= 250, 'Enter a reason.')
  requireThat(movement === 'adjustment' || (movement === 'consumption' && amount < 0), 'Consumption must reduce stock.')
  const quantity = Number(row.data.quantity) + amount
  requireThat(quantity >= 0, 'Stock cannot go below zero.')
  add(user.tenant, 'stock-movement', row.title, 'Recorded', { item: id, amount: String(amount), reason: reason.trim(), movement })
  row.data.quantity = String(quantity)
  row.status = quantity <= Number(row.data.minimum) ? 'Low stock' : 'In stock'
  update(user.tenant, row)
  audit(user.tenant, user.id, 'stock:adjust', id)
}
export function rotateQr(user: Actor, id: string) {
  requireThat(isManager(user), 'Permission denied.', 403)
  const row = accessible(user, id)
  requireThat(row.kind === 'sites', 'Choose a location.')
  row.data.qr = randomBytes(24).toString('base64url')
  update(user.tenant, row)
  audit(user.tenant, user.id, 'qr:rotate', id)
}
export function seedDemo() {
  return transaction(() => {
    const tenant = randomUUID()
    const id = randomUUID()
    const email = 'demo-' + id + '@siteops.invalid'
    db.prepare('INSERT INTO tenants VALUES(?,?,1)').run(tenant, 'Al Noor Facilities')
    db.prepare("INSERT INTO accounts(id,tenant,email,password,role) VALUES(?,?,?,'','owner')").run(id, tenant, email)
    const user: Actor = { id, tenant, email, role: 'owner', scope: '', name: 'Al Noor Facilities', demo: 1 }
    const customer = create(user, 'customers', { title: 'Al Noor Properties', contact: 'Layla Hassan', email: 'layla@example.test', phone: '+974 4440 1200' })
    const other = create(user, 'customers', { title: 'Harbour Business Group', contact: 'Omar Ali', email: 'omar@example.test' })
    const tower = create(user, 'sites', { title: 'Al Noor Commercial Tower', customer, kind: 'Site', zone: '61', street: '810', building: '24' })
    const otherSite = create(user, 'sites', { title: 'West Bay Business Centre', customer: other, kind: 'Site', zone: '60' })
    const third = create(user, 'sites', { title: 'Marina Promenade', customer: other, kind: 'Site', zone: '69' })
    const worker = create(user, 'workforce', { title: 'Aisha Malik', email: 'aisha@example.test', team: 'Team A', site: tower })
    const worker2 = create(user, 'workforce', { title: 'Ravi Perera', email: 'ravi@example.test', team: 'Team B', site: otherSite })
    const checklist = create(user, 'checklists', { title: 'Daily cleaning standard', items: 'Remove waste and replace liners\nClean and disinfect high-touch surfaces\nInspect the area and replenish supplies' })
    const specs = [
      ['Lobby morning clean', tower, worker], ['Restroom deep clean', otherSite, worker2], ['Common area inspection prep', third, worker],
      ['Office floor sanitization', tower, worker2], ['Evening glass cleaning', otherSite, worker], ['Reception touchpoint cleaning', third, worker2],
      ['Service corridor cleaning', tower, worker], ['Break room cleaning', otherSite, worker2],
    ]
    for (const [index, [title, site, employee]] of specs.entries()) {
      const work = create(user, 'work', { title, site, employee, checklist, date: qatarDate() })
      if ([0, 3, 5, 6, 7].includes(index)) transition(user, work, 'In progress', {})
      if ([0, 3, 6, 7].includes(index)) {
        transition(user, work, 'Completed', { answers: [true, true, true] })
        create(user, 'inspections', { title: 'Quality review · ' + title, work, score: String(78 + index * 3), critical: 'No', notes: index === 0 ? 'Re-clean the entrance mat.' : 'Service evidence reviewed.' })
      }
    }
    for (let age = 1; age <= 6; age++) {
      const planned = [0, 3, 5, 3, 6, 4, 5][age]
      for (let index = 0; index < planned; index++) {
        const [title, site, employee] = specs[(index + age) % specs.length]
        const historical = create(user, 'work', { title, site, employee, checklist, date: nextDay(qatarDate(), -age) })
        if (index < planned - age % 3) {
          transition(user, historical, 'In progress', {})
          transition(user, historical, 'Completed', { answers: [true, true, true] })
        }
      }
    }
    create(user, 'requests', { title: 'Additional lobby service', site: tower, priority: 'Normal', details: 'Please schedule cleaning before the visitor event.' })
    create(user, 'inventory', { title: 'Neutral floor cleaner', site: tower, unit: 'litres', quantity: '24', minimum: '8' })
    return id
  })
}
export function provision(user: Actor, input: Record<string, unknown>, invite = false) {
  requireThat(user.role === 'owner', 'Permission denied.', 403)
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : ''
  const password = input.password
  const role = input.role
  const custom = isCustomRole(role) ? assignableRole(user, role) : undefined
  const delegated = isDelegatedRole(role) || !!custom
  const storedRole = role === 'supervisor' || delegated ? 'manager' : role
  const scope = typeof input.scope === 'string' ? input.scope : ''
  requireThat(delegated || ['manager', 'supervisor', 'employee', 'customer'].some(value => value === role), 'Invalid role.')
  requireThat(!email.endsWith('@membership.siteops.invalid') && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 'Invalid email.')
  requireThat(invite || (typeof password === 'string' && password.length >= 12 && password.length <= 128), 'Use a password of 12 to 128 characters.')
  let storedScope = delegated ? 'role:' + role : role === 'manager' ? '' : scope
  if (role === 'team-leader') {
    requireThat(scope && entries(user.tenant).some(row => row.kind === 'workforce' && row.data.team === scope && row.status === 'Active'), 'Choose a team with active staff.')
    storedScope = 'team:' + scope
  } else if (role === 'supervisor') {
    const selected = Array.isArray(input.scope) ? input.scope : [scope]
    requireThat(selected.length > 0 && selected.length <= 20 && selected.every(id => {
      if (typeof id !== 'string' || id.includes(',')) return false
      const location = entry(user.tenant, id)
      return location?.kind === 'sites' && location.status === 'Active'
    }), 'Choose between 1 and 20 active locations in this workspace.')
    storedScope = 'sites:' + [...new Set(selected)].join(',')
  } else if (role === 'employee' || role === 'customer') {
    requireThat(entry(user.tenant, scope)?.kind === (role === 'employee' ? 'workforce' : 'customers'), 'Choose a valid record for account access.')
  }
  const existing = identities(email)
  if (existing) {
    requireThat(invite, 'Use an invitation for an existing SiteOps account.', 409)
    const duplicate = db.prepare(`SELECT 1 FROM accounts a LEFT JOIN workspace_links l ON l.account=a.id
      WHERE a.tenant=? AND (a.id=? OR l.identity=?)`).get(user.tenant, existing.id, existing.id)
    requireThat(!duplicate, 'This email already has a workspace account or invitation.', 409)
    const id = addMembership(user.tenant, existing.id, String(storedRole), storedScope, false)
    audit(user.tenant, user.id, 'account:invite', id)
    return id
  }
  requireThat(!db.prepare('SELECT 1 FROM accounts WHERE email=?').get(email), 'This email already has a pending invitation.', 409)
  const id = randomUUID()
  db.prepare('INSERT INTO accounts(id,tenant,email,password,role,scope) VALUES(?,?,?,?,?,?)').run(id, user.tenant, email, invite ? '' : passwordHash(String(password)), String(storedRole), storedScope)
  audit(user.tenant, user.id, invite ? 'account:invite' : 'account:provision', id)
  return id
}

export function publishReport(user: Actor, input: Record<string, unknown>) {
  requireThat(isManager(user), 'Permission denied.', 403)
  requireThat(subscription(user.tenant, user.demo).customerReports, 'Publishing customer reports is unavailable for this workspace.', 403)
  const { site, start, end } = input
  requireThat(typeof site === 'string' && typeof start === 'string' && typeof end === 'string', 'Select a location and reporting period.')
  assertDate(start)
  assertDate(end)
  requireThat(start <= end, 'Check the reporting dates.')
  const location = accessible(user, site)
  requireThat(location.kind === 'sites', 'Choose a location.')
  const rows = entries(user.tenant)
  const work = rows.filter(row => row.kind === 'work' && row.data.site === site && row.data.date >= start && row.data.date <= end)
  const workIds = new Set(work.map(row => row.id))
  const inspections = rows.filter(row => row.kind === 'inspections' && workIds.has(row.data.work))
  const scores = inspections.map(row => Number(row.data.score))
  const average = scores.length ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length) + '%' : '—'
  const sla = { Met: 0, Breached: 0, Overdue: 0, Exception: 0, Pending: 0 }
  const now = new Date().toISOString()
  for (const row of rows) {
    if (!['requests', 'corrections'].includes(row.kind) || row.data.site !== site || !row.data.slaDueAt) continue
    const day = qatarDay(row.data.slaDueAt)
    if (day >= start && day <= end) sla[slaResult(row, now)]++
  }
  const id = add(user.tenant, 'service-reports', location.title + ' · Service summary', 'Published', {
    site, customer: location.data.customer, location: location.title, publisher: user.name, start, end,
    scheduled: String(work.length), completed: String(work.filter(row => row.status === 'Completed').length),
    average, inspections: String(inspections.length), slaMet: String(sla.Met),
    slaMissed: String(sla.Breached + sla.Overdue), slaExceptions: String(sla.Exception), slaPending: String(sla.Pending),
  })
  notify(user.tenant, { role: 'customer', scope: location.data.customer }, 'report:' + id, 'A new service report is available for ' + location.title + '.')
  audit(user.tenant, user.id, 'report:publish', id)
  return id
}

export function notifySiteSupervisors(tenant: string, site: string, key: string, message: string) {
  const accounts = db.prepare("SELECT id,tenant,role,scope FROM accounts WHERE tenant=? AND role='manager' AND active=1 AND scope<>''").all(tenant) as Actor[]
  for (const account of accounts) {
    if (isSiteSupervisor(account) && withinSite(account, site)) notify(tenant, { account: account.id }, key, message)
  }
}

export function notifyUpcomingAndOverdue(user: Actor) {
  const today = qatarDate()
  const tomorrow = nextDay(today, 1)
  const now = new Date().toISOString()
  const rows = entries(user.tenant)
  for (const row of rows) {
    const date = row.data.date
    if (row.kind === 'training' && row.status === 'Completed' && !row.data.successor && date && date <= nextDay(today, 14)) {
      const employee = entry(user.tenant, row.data.employee)
      if (employee?.status === 'Active') {
        const key = 'training-expiry:' + row.id + ':' + date
        const message = 'Training expiry date: ' + date + ' · ' + row.title
        notify(user.tenant, { role: 'employee', scope: employee.id }, key, message)
        if (employee.data.site) notifySiteSupervisors(user.tenant, employee.data.site, key, message)
        if (row.data.renewAfterDays) renewCertification(user, row, today)
      }
    }
    if (row.data.slaDueAt && !row.data.slaCompletedAt && !row.data.slaException &&
      row.data.slaDueAt < now) {
      const message = 'Contract response deadline breached: ' + row.title
      if (row.data.slaSupervisorAt && row.data.slaSupervisorAt <= now) {
        notifySiteSupervisors(user.tenant, row.data.site, 'sla-site-supervisor:' + row.id, message)
      }
      if ((row.data.slaManagementAt ?? row.data.slaDueAt) <= now) {
        notify(user.tenant, { role: 'management' }, 'sla-deadline:' + row.id, message)
      }
      if (row.data.slaEscalateAt && row.data.slaEscalateAt <= now) {
        notify(user.tenant, { role: 'ownership' }, 'sla-escalated:' + row.id, 'Unresolved SLA breach escalated: ' + row.title)
      }
    }
    if (row.kind === 'contracts' && row.status === 'Active') {
      const lead = nextDay(today, Number(row.data.renewalNoticeDays ?? 30))
      if (row.data.end <= lead && !row.data.successor) {
        if (row.data.end >= today && row.data.renewalDays && !row.data.automaticRenewalDeclined &&
          entry(user.tenant, row.data.site)?.status === 'Active' &&
          (!row.data.service || entry(user.tenant, row.data.service)?.status === 'Active')) {
          const start = nextDay(row.data.end, 1)
          const renewal = renewContract(user, row.id, {
            ...row.data, start, end: nextDay(start, Number(row.data.renewalDays) - 1),
          }, true)
          notify(user.tenant, { role: 'management' }, 'contract-renewal-draft:' + renewal, 'Contract renewal draft ready for review: ' + row.title)
        } else {
          notify(user.tenant, { role: 'management' }, 'contract-renewal:' + row.id, 'Contract renewal due ' + row.data.end + ': ' + row.title)
        }
      }
      const month = today.slice(0, 7)
      const metrics = contractMetrics(row, rows, month, today)
      if (metrics.scheduled && metrics.onTime * 100 < Number(row.data.target) * metrics.scheduled) {
        notify(user.tenant, { role: 'management' }, 'sla-target:' + row.id + ':' + month, 'Month-to-date on-time service is below the target for ' + row.title + '.')
      }
    }
    if (row.kind === 'contracts' && row.status === 'Draft' && row.data.automaticRenewal === 'true' &&
      row.data.renewalActivation === 'Activate on effective date' && row.data.start <= today && row.data.end >= today) {
      const previous = entry(user.tenant, row.data.previous)
      if (previous?.kind === 'contracts' && previous.status === 'Active' && previous.data.successor === row.id &&
        previous.data.end < today && entry(user.tenant, row.data.site)?.status === 'Active' &&
        (!row.data.service || entry(user.tenant, row.data.service)?.status === 'Active')) {
        transition(user, row.id, 'Active', {})
        audit(user.tenant, user.id, 'contract:renew-automatic-activated', row.id)
        notify(user.tenant, { role: 'management' }, 'contract-renewal-active:' + row.id, 'Contract renewal activated: ' + row.title)
      }
    }
    if (row.kind === 'inventory' && row.status === 'Low stock') {
      notify(user.tenant, { role: 'inventory-management' }, 'inventory-low:' + row.id + ':' + today, 'Low inventory: ' + row.title)
    }
    if (row.kind === 'assets' && row.status !== 'Retired' && date <= nextDay(today, 7)) {
      const key = 'asset-service:' + row.id + ':' + date
      const message = 'Equipment service due ' + date + ': ' + row.title
      notify(user.tenant, { role: 'management' }, key, message)
      notify(user.tenant, { role: 'inventory-management' }, key, message)
    }
    if (row.kind === 'work' && date < today && row.status !== 'Completed') {
      const key = 'work-overdue:' + row.id
      const message = 'Overdue work order: ' + row.title
      notify(user.tenant, { role: 'management' }, key, message)
      notifySiteSupervisors(user.tenant, row.data.site, key, message)
    }
    if (row.kind === 'shifts' && row.status === 'Scheduled' && (date === today || date === tomorrow)) {
      notify(user.tenant, { role: 'employee', scope: row.data.employee }, 'shift-reminder:' + row.id, 'Upcoming shift: ' + row.title + ' on ' + date)
    }
    if (row.kind === 'corrections' && date < today && row.status === 'Open') {
      notify(user.tenant, { role: 'management' }, 'correction-overdue:' + row.id, 'Overdue corrective action: ' + row.title)
    }
  }
}

function checklistItems(raw: string) {
  const items = raw.split('\n').map(item => item.trim()).filter(Boolean)
  requireThat(raw.length <= 4000 && items.length >= 1 && items.length <= 60, 'Enter 1 to 60 checklist items in up to 4,000 characters.')
  requireThat(checklistFields(items.join('\n')).every(validChecklistField), 'Enter a title for every field, 2 to 10 distinct options for each choice, and only branch on an earlier choice option.')
  return items.join('\n')
}
export function reviseChecklist(user: Actor, id: string, items: unknown) {
  requireThat(isManager(user), 'Permission denied.', 403)
  const template = accessible(user, id)
  requireThat(template.kind === 'checklists' && template.status === 'Published' && typeof items === 'string', 'Choose a published checklist.')
  const normalized = checklistItems(items)
  if (normalized === template.data.items) return template.id
  const version = String(Number(template.data.version ?? '1') + 1)
  const next = add(user.tenant, 'checklists', template.title, 'Published', { items: normalized, version, previous: template.id })
  template.status = 'Archived'
  update(user.tenant, template)
  for (const schedule of entries(user.tenant).filter(row => row.kind === 'schedules' && row.data.checklist === template.id)) {
    schedule.data.checklist = next
    update(user.tenant, schedule)
  }
  audit(user.tenant, user.id, 'checklist:publish-version:' + version, next)
  return next
}

function requireCapacity(user: Actor, kind: 'sites' | 'workforce') {
  const plan = subscription(user.tenant, user.demo)
  const count = entries(user.tenant).filter(row => row.kind === kind && row.status === 'Active' && (kind === 'workforce' || row.data.kind === 'Site')).length
  const limit = kind === 'sites' ? plan.sites : plan.employees
  requireThat(count < limit, 'Your plan has reached its ' + (kind === 'sites' ? 'site' : 'employee') + ' limit.', 409)
}

export function transferStock(user: Actor, id: string, destination: unknown, quantity: unknown, reason: unknown) {
  requireThat(typeof destination === 'string' && id !== destination && typeof quantity === 'number' && quantity > 0, 'Choose a destination and a positive quantity.')
  const from = accessible(user, id)
  const to = accessible(user, destination)
  requireThat(from.kind === 'inventory' && to.kind === 'inventory' && from.data.sku && from.data.sku === to.data.sku && from.data.unit === to.data.unit, 'Transfers require matching stock codes and units.')
  requireThat(typeof reason === 'string' && reason.trim() && reason.length <= 140, 'Enter a transfer reason.')
  const tracking = randomUUID()
  const note = 'Transfer ' + tracking + ': ' + reason.trim()
  adjustStock(user, id, -quantity, note)
  adjustStock(user, destination, quantity, note)
}

export function renewContract(user: Actor, id: string, input: Record<string, unknown>, automatic = false) {
  requireThat(isManager(user), 'Permission denied.', 403)
  const old = accessible(user, id)
  requireThat(old.kind === 'contracts' && ['Active', 'Expired'].includes(old.status) && !old.data.successor, 'Choose a contract eligible for renewal.')
  requireThat(typeof input.start === 'string' && input.start > old.data.end, 'Start the renewal after the previous contract ends.')
  const nextId = create(user, 'contracts', {
    ...old.data, title: old.title, start: input.start, end: input.end,
    amount: input.amount, target: input.target, scope: input.scope,
  })
  const next = accessible(user, nextId)
  next.data.previous = old.id
  next.data.version = String(Number(old.data.version ?? '1') + 1)
  if (automatic) next.data.automaticRenewal = 'true'
  old.data.successor = nextId
  update(user.tenant, old)
  update(user.tenant, next)
  audit(user.tenant, user.id, automatic ? 'contract:renew-automatic-draft' : 'contract:renew', nextId)
  return nextId
}


function checkedReceiptLines(raw: unknown) {
  requireThat(Array.isArray(raw) && raw.length > 0 && raw.length <= 20, 'Choose up to 20 delivery lines.')
  const lines = raw.map(line => {
    requireThat(line && typeof line.item === 'string' && Number.isSafeInteger(line.quantity) && line.quantity > 0 && line.quantity <= 1_000_000, 'Enter valid stock items and positive whole quantities.')
    return { item: line.item as string, quantity: line.quantity as number }
  })
  requireThat(new Set(lines.map(line => line.item)).size === lines.length, 'Combine duplicate stock items into one line.')
  return sortedLines(lines)
}

export function recordReceipt(user: Actor, id: string, input: Record<string, unknown>) {
  requireThat(isManager(user) || workspaceRole(user) === 'inventory-manager', 'Permission denied.', 403)
  const order = accessible(user, id)
  requireThat(order.kind === 'purchase-orders' && ['Ordered', 'Partially received', 'Received'].includes(order.status), 'This purchase order cannot receive goods.')
  const { reference } = input
  requireThat(typeof reference === 'string' && reference.trim() && reference.length <= 120, 'Enter a delivery reference.')
  const delivery = reference.trim()
  const ordered = purchaseLines(order)
  const lines = checkedReceiptLines(input.lines ?? [{ item: ordered[0].item, quantity: input.quantity }])
  const existing = entries(user.tenant).find(row => row.kind === 'purchase-receipts' && row.data.order === id && row.title === delivery)
  if (existing) {
    requireThat(JSON.stringify(sortedLines(receiptLines(existing))) === JSON.stringify(lines), 'This delivery reference already has different quantities.', 409)
    return existing.id
  }
  const incoming = new Map(lines.map(line => [line.item, line.quantity]))
  requireThat(order.status !== 'Received' && lines.every(line => ordered.some(item => item.item === line.item && line.quantity <= item.quantity - item.received)), 'Receipt exceeds the remaining quantity or includes a supply outside this order.')
  const receipt = add(user.tenant, 'purchase-receipts', delivery, 'Recorded', {
    order: id, item: lines.length === 1 ? lines[0].item : '',
    quantity: String(lines.reduce((sum, line) => sum + line.quantity, 0)), date: qatarDate(), lines: JSON.stringify(lines),
  })
  for (const line of lines) adjustStock(user, line.item, line.quantity, 'Purchase receipt ' + delivery + ' · ' + order.title.slice(0, 80))
  const updated = ordered.map(line => ({ ...line, received: line.received + (incoming.get(line.item) ?? 0) }))
  order.data.lines = JSON.stringify(updated)
  order.data.received = String(updated[0].received)
  order.status = updated.every(line => line.received === line.quantity) ? 'Received' : 'Partially received'
  update(user.tenant, order)
  audit(user.tenant, user.id, 'purchase:receive', receipt)
  return receipt
}

export function recordSupplierInvoice(user: Actor, id: string, input: Record<string, unknown>) {
  requireThat(isManager(user) || workspaceRole(user) === 'finance-officer', 'Permission denied.', 403)
  const order = accessible(user, id)
  requireThat(order.kind === 'purchase-orders', 'Choose a purchase order.')
  const { reference, date, amount } = input
  requireThat(typeof reference === 'string' && reference.trim() && reference.length <= 120 && typeof date === 'string' &&
    typeof amount === 'string' && /^\d{1,13}(\.\d{1,2})?$/.test(amount), 'Enter an invoice reference, date and QAR total.')
  assertDate(date)
  const lines = checkedReceiptLines(input.lines)
  const invoices = entries(user.tenant).filter(row => row.kind === 'supplier-invoices')
  const previous = invoices.find(row => row.data.supplier === order.data.supplier && row.title.toLowerCase() === reference.trim().toLowerCase())
  if (previous) {
    const existing: InvoiceLine[] = JSON.parse(previous.data.lines)
    requireThat(previous.data.order === id && previous.data.date === date && Number(previous.data.amountMinor) === minorUnits(amount) &&
      JSON.stringify(existing.map(({ item, quantity }) => ({ item, quantity }))) === JSON.stringify(lines), 'This supplier invoice reference is already used.', 409)
    return previous.id
  }
  requireThat(['Partially received', 'Received'].includes(order.status), 'Record a delivery before matching a supplier invoice.')
  const invoiced = lineQuantities(invoices.filter(row => row.data.order === id))
  const credited = lineQuantities(entries(user.tenant).filter(row => row.kind === 'purchase-returns' && row.data.order === id && row.data.invoice))
  const ordered = purchaseLines(order)
  const matches = lines.map(line => {
    const item = ordered.find(candidate => candidate.item === line.item)
    requireThat(item && line.quantity <= item.received - (invoiced.get(line.item) ?? 0) + (credited.get(line.item) ?? 0), 'Invoice quantities exceed the received quantities available to match.')
    return { ...line, unitCost: item.unitCost }
  })
  const total = matches.reduce((sum, line) => sum + line.quantity * minorUnits(line.unitCost), 0)
  requireThat(Number.isSafeInteger(total) && total === minorUnits(amount), 'Invoice total must match the ordered prices and invoice quantities.')
  const invoice = add(user.tenant, 'supplier-invoices', reference.trim(), 'Matched', {
    order: id, supplier: order.data.supplier, date, lines: JSON.stringify(matches), amountMinor: String(total), amount: amount,
  })
  audit(user.tenant, user.id, 'purchase:invoice-matched', invoice)
  return invoice
}

export function markSupplierInvoicePaid(user: Actor, id: string, reference: unknown) {
  requireThat(isManager(user) || workspaceRole(user) === 'finance-officer', 'Permission denied.', 403)
  const invoice = accessible(user, id)
  requireThat(invoice.kind === 'supplier-invoices' && typeof reference === 'string' && reference.trim() && reference.length <= 120, 'Enter an external payment reference.')
  if (invoice.status === 'Paid') {
    requireThat(invoice.data.paymentReference === reference.trim(), 'This invoice is already reconciled.', 409)
    return
  }
  requireThat(invoice.status === 'Matched', 'Invoice unavailable.')
  invoice.status = 'Paid'
  invoice.data.paidMinor = String(Number(invoice.data.amountMinor) - supplierCreditTotal(entries(user.tenant), id))
  invoice.data.paymentReference = reference.trim()
  invoice.data.paidAt = new Date().toISOString()
  update(user.tenant, invoice)
  audit(user.tenant, user.id, 'purchase:invoice-paid', id)
}


export function recordSupplierRefund(user: Actor, id: string, input: Record<string, unknown>) {
  requireThat(isManager(user) || workspaceRole(user) === 'finance-officer', 'Permission denied.', 403)
  const invoice = accessible(user, id)
  requireThat(invoice.kind === 'supplier-invoices' && invoice.status === 'Paid', 'Choose a paid supplier invoice.')
  const { reference, date, amount } = input
  requireThat(typeof reference === 'string' && reference.trim() && reference.length <= 120 &&
    typeof date === 'string' && typeof amount === 'string' && /^\d{1,13}(\.\d{1,2})?$/.test(amount), 'Enter a refund reference, date and QAR amount.')
  assertDate(date)
  requireThat(date <= qatarDate(), 'Enter a refund date no later than today.')
  const amountMinor = minorUnits(amount)
  const refunds = supplierRefunds(invoice)
  const existing = refunds.find(refund => refund.reference.toLowerCase() === reference.trim().toLowerCase())
  if (existing) {
    requireThat(existing.date === date && existing.amountMinor === amountMinor, 'This refund reference is already used.', 409)
    return
  }
  requireThat(amountMinor > 0 && amountMinor <= supplierRefundBalance(invoice, entries(user.tenant)), 'Refund exceeds the outstanding supplier credit balance.')
  invoice.data.refunds = JSON.stringify([...refunds, { reference: reference.trim(), date, amountMinor }])
  update(user.tenant, invoice)
  audit(user.tenant, user.id, 'purchase:supplier-refund', id)
}

export function assessTraining(user: Actor, id: string, input: Record<string, unknown>) {
  requireThat(isManager(user), 'Permission denied.', 403)
  const training = accessible(user, id)
  const { score, notes } = input
  requireThat(training.kind === 'training' && training.status === 'Assigned' && training.data.passingScore !== undefined, 'This training record is unavailable for assessment.')
  requireThat(typeof score === 'number' && Number.isInteger(score) && score >= 0 && score <= 100 &&
    typeof notes === 'string' && notes.trim() && notes.length <= 1000, 'Enter a score from 0 to 100 and assessment notes.')
  const passed = score >= Number(training.data.passingScore)
  training.data.assessmentScore = String(score)
  training.data.assessmentNotes = notes.trim()
  training.data.assessedAt = new Date().toISOString()
  update(user.tenant, training)
  audit(user.tenant, user.id, 'training:assessment:' + (passed ? 'passed' : 'failed'), id)
  if (passed) transition(user, id, 'Completed', {})
}

export function exceptSla(user: Actor, id: string, reason: unknown) {
  requireThat(isManager(user), 'Permission denied.', 403)
  const row = accessible(user, id)
  requireThat(['requests', 'corrections'].includes(row.kind) && row.data.slaDueAt && !row.data.slaException, 'No SLA deadline is available for an exception.')
  requireThat(typeof reason === 'string' && reason.trim() && reason.length <= 1000, 'Enter an exception reason.')
  row.data.slaException = reason.trim()
  row.data.slaExceptionAt = new Date().toISOString()
  update(user.tenant, row)
  audit(user.tenant, user.id, 'sla:exception-approved', id)
}

export function reviseSafetyDocument(user: Actor, id: string, input: Record<string, unknown>) {
  requireThat(isManager(user), 'Permission denied.', 403)
  const previous = accessible(user, id)
  requireThat(previous.kind === 'safety-documents' && previous.status === 'Active' && !previous.data.successor, 'Choose an approved document without a pending revision.')
  const revision = create(user, 'safety-documents', { title: previous.title, site: previous.data.site, date: input.date, details: input.details })
  const record = accessible(user, revision)
  record.data.previous = previous.id
  record.data.revision = String(Number(previous.data.revision ?? '1') + 1)
  previous.data.successor = revision
  update(user.tenant, record)
  update(user.tenant, previous)
  audit(user.tenant, user.id, 'safety:revise', revision)
  return revision
}

function renewCertification(user: Actor, previous: Entry, today: string) {
  const baseDate = previous.data.date < today ? today : previous.data.date
  const id = create(user, 'training', {
    ...previous.data, title: previous.title, date: nextDay(baseDate, Number(previous.data.renewAfterDays)),
  })
  const current = accessible(user, id)
  current.data.previous = previous.id
  current.data.renewalDue = previous.data.date
  previous.data.successor = id
  update(user.tenant, current)
  update(user.tenant, previous)
  audit(user.tenant, user.id, 'training:renewal-assigned', id)
}


export function assignWork(user: Actor, id: string, assignee: unknown) {
  requireThat(isManager(user) || workspaceRole(user) === 'team-leader', 'Permission denied.', 403)
  requireThat(typeof assignee === 'string', 'Choose an employee.')
  const task = accessible(user, id)
  const worker = accessible(user, assignee)
  requireThat(task.kind === 'work' && task.status === 'Open' && !task.data.before && !task.data.after &&
    worker.kind === 'workforce' && worker.status === 'Active', 'Only open work without submitted evidence can be reassigned to an active employee.')
  if (task.data.employee === worker.id) return
  task.data.employee = worker.id
  update(user.tenant, task)
  notify(user.tenant, { role: 'employee', scope: worker.id }, 'work-reassigned:' + randomUUID(), 'Work assigned: ' + task.title)
  audit(user.tenant, user.id, 'work:reassigned', id)
}

export function amendContract(user: Actor, id: string, input: Record<string, unknown>) {
  requireThat(isManager(user), 'Permission denied.', 403)
  const prior = accessible(user, id)
  requireThat(prior.kind === 'contracts' && prior.status === 'Active' && !prior.data.successor && !prior.data.supersededFrom, 'Choose the active contract version without a pending successor.')
  const { start, reason } = input
  requireThat(typeof start === 'string' && start >= qatarDate() && start > prior.data.start && start <= prior.data.end &&
    typeof reason === 'string' && reason.trim() && reason.length <= 1000, 'Choose an effective date within the current contract term and enter a reason.')
  const changed = ['end','amount','monthlyBudget','materialsBudget','target','scope','qualityTarget','responseMinutes','correctionMinutes','urgentCorrectionMinutes','slaOpens','slaCloses','slaWeekdays','slaSupervisorMinutes','slaManagementMinutes','slaEscalationMinutes','renewalDays','renewalNoticeDays','renewalActivation']
  const changes = Object.fromEntries(changed.filter(key => Object.hasOwn(input, key)).map(key => [key, input[key]]))
  const nextId = create(user, 'contracts', { ...prior.data, ...changes, start, title: prior.title })
  const next = accessible(user, nextId)
  next.data.previous = prior.id
  next.data.version = String(Number(prior.data.version ?? '1') + 1)
  next.data.amendment = 'true'
  next.data.amendmentReason = reason.trim()
  prior.data.successor = nextId
  update(user.tenant, prior)
  update(user.tenant, next)
  audit(user.tenant, user.id, 'contract:amend-draft', nextId)
  return nextId
}

export function recordPurchaseReturn(user: Actor, id: string, input: Record<string, unknown>) {
  requireThat(isManager(user) || workspaceRole(user) === 'inventory-manager', 'Permission denied.', 403)
  const receipt = accessible(user, id)
  requireThat(receipt.kind === 'purchase-receipts', 'Choose a purchase receipt.')
  const order = accessible(user, receipt.data.order)
  requireThat(order.kind === 'purchase-orders', 'Purchase order unavailable.')
  const { reference, reason } = input
  requireThat(typeof reference === 'string' && reference.trim() && reference.length <= 120 && typeof reason === 'string' && reason.trim() && reason.length <= 250, 'Enter a return reference and reason.')
  const { invoice: invoiceId, creditReference } = input
  const hasCredit = !!invoiceId || !!creditReference
  if (hasCredit) requireThat(isManager(user), 'Only management can record a return with a supplier credit note.', 403)
  let invoice: Entry | undefined
  let credit = ''
  if (hasCredit) {
    requireThat(typeof invoiceId === 'string' && typeof creditReference === 'string' && creditReference.trim() && creditReference.length <= 120, 'Choose an invoice and enter its supplier credit note reference.')
    invoice = accessible(user, invoiceId)
    requireThat(invoice.kind === 'supplier-invoices' && invoice.data.order === order.id, 'Choose an invoice matched to this purchase order.')
    credit = creditReference.trim()
  }
  const lines = checkedReceiptLines(input.lines)
  const rows = entries(user.tenant)
  const orderReturns = rows.filter(row => row.kind === 'purchase-returns' && row.data.order === order.id)
  const previous = orderReturns.filter(row => row.data.receipt === id)
  const duplicate = previous.find(row => row.title.toLowerCase() === reference.trim().toLowerCase())
  if (duplicate) {
    requireThat(duplicate.data.reason === reason.trim() && (duplicate.data.invoice ?? '') === (invoice?.id ?? '') &&
      (duplicate.data.creditReference ?? '').toLowerCase() === credit.toLowerCase() &&
      JSON.stringify(sortedLines(receiptLines(duplicate))) === JSON.stringify(lines), 'This return reference is already used.', 409)
    return duplicate.id
  }
  let creditMinor = 0
  if (invoice) {
    requireThat(!rows.some(row => row.kind === 'purchase-returns' && row.data.supplier === order.data.supplier &&
      row.data.creditReference?.toLowerCase() === credit.toLowerCase()), 'This supplier credit note reference is already used.', 409)
    const remaining = lineQuantities(orderReturns.filter(row => row.data.invoice === invoice.id))
    const invoiced: InvoiceLine[] = JSON.parse(invoice.data.lines)
    for (const line of lines) {
      const match = invoiced.find(item => item.item === line.item)
      requireThat(match && line.quantity <= match.quantity - (remaining.get(line.item) ?? 0), 'Credit quantities exceed the remaining quantities on this invoice.')
      creditMinor += line.quantity * minorUnits(match.unitCost)
    }
  }
  const billed = lineQuantities(rows.filter(row => row.kind === 'supplier-invoices' && row.data.order === order.id))
  const credited = lineQuantities(orderReturns.filter(row => row.data.invoice))
  const received = receiptLines(receipt)
  const ordered = purchaseLines(order)
  const quantities = new Map(lines.map(line => [line.item, line.quantity]))
  for (const line of lines) {
    const fromReceipt = received.find(item => item.item === line.item)?.quantity ?? 0
    const alreadyReturned = previous.reduce((sum, row) => sum + (receiptLines(row).find(item => item.item === line.item)?.quantity ?? 0), 0)
    const orderReceived = ordered.find(item => item.item === line.item)?.received ?? 0
    requireThat(line.quantity <= fromReceipt - alreadyReturned && line.quantity <= orderReceived, 'Return exceeds the available quantities from this receipt.')
    if (!invoice) requireThat(line.quantity <= orderReceived - (billed.get(line.item) ?? 0) + (credited.get(line.item) ?? 0),
      'Return exceeds unbilled quantities from this receipt. Record a supplier credit note for billed goods.')
    adjustStock(user, line.item, -line.quantity, 'Supplier return ' + reference.trim())
  }
  const updated = ordered.map(line => ({ ...line, received: line.received - (quantities.get(line.item) ?? 0) }))
  order.data.lines = JSON.stringify(updated)
  order.data.received = String(updated[0].received)
  order.status = updated.some(line => line.received > 0) ? 'Partially received' : 'Ordered'
  update(user.tenant, order)
  const returned = add(user.tenant, 'purchase-returns', reference.trim(), 'Recorded', {
    receipt: id, order: order.id, date: qatarDate(), reason: reason.trim(), lines: JSON.stringify(lines),
    ...(invoice ? { invoice: invoice.id, supplier: order.data.supplier, creditReference: credit, creditMinor: String(creditMinor) } : {}),
  })
  if (invoice?.status === 'Matched' && supplierCreditTotal(orderReturns, invoice.id) + creditMinor === Number(invoice.data.amountMinor)) {
    invoice.status = 'Credited'
    update(user.tenant, invoice)
  }
  audit(user.tenant, user.id, invoice ? 'purchase:return-credited' : 'purchase:return', returned)
  return returned
}

export function assignTrainingBatch(user: Actor, input: Record<string, unknown>) {
  requireThat(isManager(user), 'Permission denied.', 403)
  const { employees, title, date } = input
  requireThat(Array.isArray(employees) && employees.length > 0 && employees.length <= 50 &&
    typeof title === 'string' && title.trim() && typeof date === 'string', 'Select up to 50 active employees and enter the course and expiry.')
  const existing = entries(user.tenant).filter(row => row.kind === 'training' && row.title === title.trim() && row.data.date === date)
  let count = 0
  for (const id of new Set(employees)) {
    requireThat(typeof id === 'string', 'Invalid employee.')
    const staff = accessible(user, id)
    requireThat(staff.kind === 'workforce' && staff.status === 'Active', 'Choose active employees.')
    if (existing.some(row => row.data.employee === id)) continue
    create(user, 'training', { ...input, employee: id })
    count++
  }
  return count
}
