export const inventoryKinds = ['inventory', 'suppliers', 'purchase-orders', 'purchase-receipts', 'purchase-returns', 'stock-movement', 'assets', 'maintenance']
const qualityKinds = ['work', 'sites', 'workforce', 'inspection-templates', 'inspections', 'corrections', 'requests', 'safety-documents']
const financeKinds = ['sites', 'contracts', 'costs', 'contract-receipts', 'work', 'inventory', 'suppliers', 'purchase-orders', 'purchase-receipts', 'purchase-returns', 'supplier-invoices']
const auditorKinds = ['sites', 'work', 'inspections', 'corrections', 'service-reports', 'safety-documents']

export const delegatedRoles = {
  'inventory-manager': { label: 'Inventory manager', readable: ['sites', ...inventoryKinds], writable: ['inventory', 'suppliers', 'purchase-orders', 'assets', 'maintenance'], statuses: ['suppliers', 'assets', 'purchase-orders'], pages: ['overview', 'sites', ...inventoryKinds] },
  'team-leader': { label: 'Team leader', readable: ['sites', 'workforce', 'work', 'shifts'], writable: [], statuses: [], pages: ['overview', 'work', 'workforce', 'sites', 'shifts'] },
  'finance-officer': { label: 'Finance officer', readable: financeKinds, writable: ['costs', 'contract-receipts'], statuses: [], pages: ['overview', 'contracts', 'costs', 'contract-receipts', 'reports', 'settings', 'purchase-orders', 'purchase-receipts', 'purchase-returns', 'supplier-invoices'] },
  'quality-officer': { label: 'Quality assurance officer', readable: qualityKinds, writable: ['inspection-templates', 'inspections', 'corrections'], statuses: ['inspection-templates', 'corrections'], pages: ['overview', ...qualityKinds] },
  auditor: { label: 'Auditor', readable: auditorKinds, writable: [], statuses: [], pages: ['overview', ...auditorKinds] },
} satisfies Record<string, { label: string; readable: string[]; writable: string[]; statuses: string[]; pages: string[] }>

export type DelegatedRole = keyof typeof delegatedRoles
export function isDelegatedRole(role: unknown): role is DelegatedRole {
  return typeof role === 'string' && Object.hasOwn(delegatedRoles, role)
}
export function workspaceRole(account: { role: string; scope: string }) {
  if (account.role !== 'manager' || !account.scope) return account.role
  if (account.scope.startsWith('team:')) return 'team-leader'
  if (account.scope.startsWith('role:')) return account.scope.slice(5)
  return 'supervisor'
}
export function rolePermissions(role: string) {
  return isDelegatedRole(role) ? delegatedRoles[role] : undefined
}

export type WorkspacePermissions = { label: string; readable: string[]; writable: string[]; statuses: string[]; pages: string[] }

export const customWritable = ['customers', 'sites', 'workforce', 'services', 'work', 'shifts', 'checklists', 'schedules', 'closures', 'seasonal-hours', 'inspection-templates', 'inspections', 'corrections', 'requests', 'inventory', 'suppliers', 'purchase-orders', 'assets', 'maintenance', 'safety', 'training', 'costs']
export const customStatuses = ['customers', 'services', 'closures', 'seasonal-hours', 'suppliers', 'inspection-templates', 'checklists', 'schedules', 'assets', 'safety']
export function isCustomRole(role: unknown): role is string {
  return typeof role === 'string' && /^custom:[0-9a-f-]{36}$/.test(role)
}

export function customPermissionSet(label: string, readable: string[], writable: string[], statuses: string[]): WorkspacePermissions {
  return { label, readable, writable, statuses, pages: ['overview', ...readable] }
}
