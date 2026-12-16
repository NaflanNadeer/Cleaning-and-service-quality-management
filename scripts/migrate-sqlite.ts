import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { resolve } from 'node:path'
import { databaseUrl } from '../lib/hosting'

const tables = [
  'tenants', 'accounts', 'subscriptions', 'workspace_links', 'second_factors', 'google_identities', 'microsoft_identities', 'platform_operators', 'platform_announcement', 'support_tickets', 'scheduled_job_status',
  'invoices', 'subscription_entitlements', 'billing_tax_rules', 'billing_tax_schedule', 'billing_jurisdiction_rates', 'billing_jurisdiction_assignments', 'invoice_tax', 'invoice_tax_jurisdiction', 'recurring_billing', 'automatic_payment_settings', 'automatic_payment_attempts', 'checkout_attempts', 'entries', 'quotation_imports', 'audit', 'notification_settings', 'notifications',
  'notification_delivery', 'field_submissions', 'occurrences', 'ai_usage', 'files',
]

async function migrate() {
  const snapshot = process.argv[2]
  if (!snapshot || !databaseUrl()) throw new Error('Supply a SQLite backup path and configure DATABASE_URL for an empty target.')
  const source = new DatabaseSync(resolve(snapshot), { readOnly: true })
  try {
    if (source.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') throw new Error('The source backup did not pass SQLite integrity checks.')
    const { db, transaction } = await import('../lib/db')
    try {
      const summary = transaction(() => {
        if (db.prepare('SELECT 1 FROM tenants LIMIT 1').get()) throw new Error('Target database already contains workspaces.')
        const counts: Record<string, number> = {}
        for (const table of tables) {
          if (!source.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)) continue
          for (const row of source.prepare('SELECT * FROM ' + table).iterate()) {
            const columns = Object.keys(row)
            if (!columns.every(column => /^[a-z][a-z0-9_]*$/.test(column))) throw new Error('Unsupported source column name.')
            const placeholders = columns.map(() => '?').join(',')
            db.prepare('INSERT INTO ' + table + '(' + columns.join(',') + ') VALUES(' + placeholders + ')').run(...Object.values(row) as SQLInputValue[])
            counts[table] = (counts[table] ?? 0) + 1
          }
        }
        db.prepare("SELECT setval(pg_get_serial_sequence('audit','id'), COALESCE(MAX(id),1), COUNT(*)>0) FROM audit").get()
        return counts
      })
      console.log('Migration completed. Review the imported record counts.', summary)
    } finally { db.close() }
  } finally { source.close() }
}

migrate().catch(error => {
  console.error(error instanceof Error ? error.message : 'Migration failed.')
  process.exitCode = 1
})
