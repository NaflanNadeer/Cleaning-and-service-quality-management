type Field = { key: string; label: string; type?: string; options?: string[]; source?: string; optional?: boolean }
type Module = { label: string; singular: string; description: string; fields: Field[]; states: string[] }
const name = (label: string): Field => ({ key: 'title', label })
const text = (key: string, label: string, optional = false): Field => ({ key, label, optional })
const ref = (key: string, label: string, source: string, optional = false): Field => ({ key, label, source, optional })
const date = (key: string, label: string): Field => ({ key, label, type: 'date' })
const number = (key: string, label: string): Field => ({ key, label, type: 'number' })
const choice = (key: string, label: string, options: string[]): Field => ({ key, label, options })

export const modules: Record<string, Module> = {
  customers: { label: 'Customers', singular: 'customer', description: 'Manage customer accounts and primary contacts.', fields: [name('Company name'), text('contact', 'Contact name'), { key: 'email', label: 'Email', type: 'email' }, text('phone', 'Phone', true)], states: ['Active', 'Archived'] },
  sites: { label: 'Sites & locations', singular: 'location', description: 'Organize customer sites, buildings, floors and service areas.', fields: [name('Location name'), ref('customer', 'Customer', 'customers'), choice('kind', 'Location type', ['Site', 'Building', 'Floor', 'Room', 'Area']), ref('parent', 'Parent location', 'sites', true), text('zone', 'Zone', true), text('street', 'Street', true), text('building', 'Building number', true)], states: ['Active', 'Archived'] },
  workforce: { label: 'Workforce', singular: 'employee', description: 'Maintain employee profiles and team assignments.', fields: [name('Full name'), { key: 'email', label: 'Account email', type: 'email' }, text('team', 'Team'), ref('site', 'Primary location', 'sites', true)], states: ['Active', 'Inactive'] },
  contracts: { label: 'Service contracts', singular: 'contract', description: 'Track service terms, SLA targets and renewal dates.', fields: [name('Contract name'), ref('site', 'Service location', 'sites'), date('start', 'Effective date'), date('end', 'Renewal date'), ref('service', 'Catalogue service', 'services', true), number('target', 'SLA target (%)'), { ...number('qualityTarget', 'Inspection SLA target (%)'), optional: true },
    { ...number('responseMinutes', 'Complaint response SLA (minutes)'), optional: true },
    { ...number('correctionMinutes', 'Correction SLA (minutes)'), optional: true },
    { ...number('urgentCorrectionMinutes', 'Urgent correction SLA (minutes)'), optional: true }, { key: 'amount', label: 'Monthly value (QAR)', type: 'money' }, text('scope', 'Service scope')], states: ['Draft', 'Active', 'Expired'] },
  services: { label: 'Service catalogue', singular: 'service', description: 'Define repeatable cleaning services and standard durations.', fields: [name('Service name'), number('minutes', 'Standard duration (minutes)'), text('scope', 'Service description')], states: ['Active', 'Archived'] },
  shifts: { label: 'Shifts & attendance', singular: 'shift', description: 'Assign dated shifts and record attendance.', fields: [name('Shift name'), ref('site', 'Location', 'sites'), ref('employee', 'Employee', 'workforce'), date('date', 'Shift date'), { key: 'start', label: 'Start time', type: 'time' }, { key: 'end', label: 'End time', type: 'time' }], states: ['Scheduled', 'Checked in', 'Checked out', 'Absent'] },
  checklists: { label: 'Checklists', singular: 'checklist', description: 'Publish reusable checklists. Work orders retain a copy of their instructions.', fields: [name('Checklist name'), { key: 'items', label: 'Checklist items (one per line)', type: 'textarea' }], states: ['Published', 'Archived'] },
  closures: { label: 'Service calendar', singular: 'calendar closure', description: 'Exclude holiday or seasonal closure dates from recurring work.', fields: [name('Closure name'), ref('site', 'Location (blank for all locations)', 'sites', true), date('start', 'First day'), date('end', 'Last day')], states: ['Active', 'Archived'] },
  schedules: { label: 'Recurring schedules', singular: 'schedule', description: 'Generate daily or weekly work orders in Qatar local time.', fields: [name('Schedule name'), ref('site', 'Location', 'sites'), ref('employee', 'Employee', 'workforce'), ref('checklist', 'Checklist', 'checklists'), date('date', 'First due date'), choice('repeat', 'Frequency', ['Daily', 'Weekly']), text('weekdays', 'ISO workdays (e.g. 1,2,3,4,7)', true)], states: ['Active', 'Paused'] },
  work: { label: 'Work orders', singular: 'work order', description: 'Assign service work and verify checklist completion.', fields: [name('Work order title'), ref('site', 'Location', 'sites'), ref('employee', 'Employee', 'workforce'), ref('checklist', 'Checklist', 'checklists'), date('date', 'Due date')], states: ['Open', 'In progress', 'Completed'] },
  'inspection-templates': { label: 'Inspection templates', singular: 'inspection template', description: 'Publish criteria with weights and critical failure rules.', fields: [name('Template name'), number('threshold', 'Passing score (%)'), { key: 'criteria', label: 'Criteria (name | weight | critical or standard, one per line)', type: 'textarea' }], states: ['Published', 'Archived'] },
  inspections: { label: 'Inspections', singular: 'inspection', description: 'Score service delivery and automatically open corrective actions for failures.', fields: [name('Inspection title'), ref('work', 'Work order', 'work'), ref('template', 'Inspection template', 'inspection-templates', true), { ...number('score', 'Manual score (%)'), optional: true }, { ...choice('critical', 'Critical failure', ['No', 'Yes']), optional: true }, text('notes', 'Findings')], states: ['Passed', 'Failed'] },
  corrections: { label: 'Corrective actions', singular: 'corrective action', description: 'Track remediation and supervisor verification.', fields: [name('Action title'), ref('inspection', 'Inspection', 'inspections', true), ref('site', 'Location', 'sites'), ref('employee', 'Employee', 'workforce'), date('date', 'Due date'), text('notes', 'Instructions')], states: ['Open', 'Ready for review', 'Verified'] },
  requests: { label: 'Service requests', singular: 'request', description: 'Track customer complaints and service requests through resolution.', fields: [name('Request title'), ref('site', 'Location', 'sites'), choice('priority', 'Priority', ['Normal', 'Urgent']), { key: 'details', label: 'Description', type: 'textarea' }], states: ['Open', 'In review', 'Resolved'] },
  suppliers: { label: 'Suppliers', singular: 'supplier', description: 'Maintain supply and equipment vendor contacts.', fields: [name('Supplier name'), text('contact', 'Contact name'), { key: 'email', label: 'Email', type: 'email' }, text('phone', 'Phone', true)], states: ['Active', 'Archived'] },
  'purchase-orders': { label: 'Purchase orders', singular: 'purchase order', description: 'Order supplies from a vendor and record partial or full receipts.', fields: [name('Order reference'), ref('supplier', 'Supplier', 'suppliers'), ref('item', 'Supply', 'inventory'), number('quantity', 'Quantity ordered'), { key: 'unitCost', label: 'Unit cost (QAR)', type: 'money' }, date('date', 'Expected delivery')], states: ['Draft', 'Ordered', 'Partially received', 'Received', 'Cancelled'] },
  'purchase-receipts': { label: 'Purchase receipts', singular: 'purchase receipt', description: 'View goods received against purchase orders.', fields: [name('Delivery reference'), ref('order', 'Purchase order', 'purchase-orders'), ref('item', 'Supply', 'inventory'), number('quantity', 'Quantity received'), date('date', 'Received date')], states: ['Recorded'] },
  'stock-movement': { label: 'Stock movements', singular: 'stock movement', description: 'Review the inventory ledger.', fields: [name('Movement'), ref('item', 'Supply', 'inventory'), text('amount', 'Quantity change'), text('reason', 'Reason')], states: ['Recorded'] },
  inventory: { label: 'Inventory', singular: 'supply', description: 'Record supplies, opening quantities and reorder levels.', fields: [name('Supply name'), ref('site', 'Location', 'sites'), text('unit', 'Unit'), text('sku', 'Stock code', true), ref('supplier', 'Supplier', 'suppliers', true), number('quantity', 'Opening quantity'), number('minimum', 'Reorder level')], states: ['In stock', 'Low stock'] },
  assets: { label: 'Equipment', singular: 'asset', description: 'Track equipment assignments and maintenance dates.', fields: [name('Equipment name'), ref('site', 'Location', 'sites'), text('serial', 'Serial number'), date('date', 'Next service')], states: ['Available', 'Maintenance', 'Retired'] },
  maintenance: { label: 'Maintenance history', singular: 'maintenance record', description: 'Record completed services against equipment.', fields: [name('Service performed'), ref('asset', 'Equipment', 'assets'), date('date', 'Service date'), date('next', 'Next service date'), text('details', 'Service notes')], states: ['Recorded'] },
  'safety-documents': { label: 'Safety documents', singular: 'safety document', description: 'Maintain site safety procedures and review dates.', fields: [name('Document name'), ref('site', 'Location', 'sites'), date('date', 'Review date'), { key: 'details', label: 'Procedure', type: 'textarea' }], states: ['Draft', 'In review', 'Active', 'Archived'] },
  safety: { label: 'Safety incidents', singular: 'incident', description: 'Record incidents, hazards and follow-up.', fields: [name('Incident title'), ref('site', 'Location', 'sites'), date('date', 'Incident date'), choice('severity', 'Severity', ['Low', 'Medium', 'High']), { key: 'details', label: 'Incident description', type: 'textarea' }], states: ['Open', 'Under review', 'Closed'] },
  training: { label: 'Training', singular: 'training assignment', description: 'Assign training and record completion.', fields: [name('Course name'), ref('employee', 'Employee', 'workforce'), date('date', 'Expiry date'), { ...number('passingScore', 'Required assessment score (%)'), optional: true }], states: ['Assigned', 'Completed'] },
  costs: { label: 'Contract costs', singular: 'cost', description: 'Record actual contract costs in QAR.', fields: [name('Cost description'), ref('contract', 'Contract', 'contracts'), date('date', 'Incurred date'), { key: 'amount', label: 'Cost (QAR)', type: 'money' }], states: ['Recorded'] },
}

export const sections = [
  { title: 'Workspace', keys: ['overview', 'work', 'sites', 'customers', 'workforce', 'shifts', 'contracts', 'services'] },
  { title: 'Service quality', keys: ['checklists', 'schedules', 'closures', 'inspection-templates', 'inspections', 'corrections', 'requests'] },
  { title: 'Resources', keys: ['inventory', 'stock-movement', 'suppliers', 'purchase-orders', 'purchase-receipts', 'assets', 'maintenance', 'safety', 'safety-documents', 'training', 'costs'] },
  { title: 'Management', keys: ['reports', 'service-reports', 'intelligence', 'settings'] },
]
export type Entry = { id: string; kind: string; title: string; status: string; data: Record<string, string>; created: string }
export const qatarDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

export function inspectionCriteria(raw: string) {
  return raw.split('\n').filter(line => line.trim()).map(line => {
    const [title = '', weight = '', level = '', ...extra] = line.split('|').map(part => part.trim())
    return { title, weight: /^\d{1,4}$/.test(weight) ? Number(weight) : 0, level: extra.length ? '' : level.toLowerCase() }
  })
}

export function checklistFields(items: string) {
  return items.split('\n').map(line => {
    const match = /^(check|text|number|choice|before|after)\s*\|\s*(.*)$/i.exec(line)
    if (!match) return { type: 'check', title: line, options: [] }
    const [title, ...options] = match[2].split('|').map(part => part.trim())
    return { type: match[1].toLowerCase(), title, options }
  })
}
