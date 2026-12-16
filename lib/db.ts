import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Entry } from './catalog'

import { PostgresDatabase } from './postgres'
import { databaseUrl } from './hosting'

function openDatabase() {
  if (databaseUrl()) return new PostgresDatabase()
  const path = resolve(/* turbopackIgnore: true */ process.env.SITEOPS_DB ?? '.siteops/siteops.sqlite')
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const sqlite = new DatabaseSync(path)
  sqlite.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;')
  return sqlite
}
const schema = `
  CREATE TABLE IF NOT EXISTS tenants(id TEXT PRIMARY KEY, name TEXT NOT NULL, demo INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS accounts(
    id TEXT PRIMARY KEY, tenant TEXT NOT NULL REFERENCES tenants(id), email TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('owner','manager','employee','customer')),
    scope TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS subscriptions(
    tenant TEXT PRIMARY KEY REFERENCES tenants(id), plan TEXT NOT NULL CHECK(plan IN ('Starter','Professional','Business')), trial_end INTEGER
  );
  CREATE TABLE IF NOT EXISTS workspace_links(
    account TEXT PRIMARY KEY REFERENCES accounts(id), identity TEXT NOT NULL REFERENCES accounts(id),
    accepted INTEGER NOT NULL DEFAULT 0 CHECK(accepted IN (0,1)), CHECK(account<>identity)
  );
  CREATE INDEX IF NOT EXISTS workspace_links_identity ON workspace_links(identity);
  CREATE TABLE IF NOT EXISTS second_factors(
    account TEXT PRIMARY KEY REFERENCES accounts(id), secret TEXT NOT NULL, enabled INTEGER NOT NULL, last_step INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS microsoft_identities(
    subject TEXT PRIMARY KEY, account TEXT NOT NULL UNIQUE REFERENCES accounts(id)
  );
  CREATE TABLE IF NOT EXISTS google_identities(
    subject TEXT PRIMARY KEY, account TEXT NOT NULL UNIQUE REFERENCES accounts(id)
  );
  CREATE TABLE IF NOT EXISTS platform_announcement(
    id INTEGER NOT NULL PRIMARY KEY CHECK(id=1), message TEXT NOT NULL, published TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS support_tickets(
    id TEXT PRIMARY KEY, tenant TEXT NOT NULL REFERENCES tenants(id),
    subject TEXT NOT NULL, message TEXT NOT NULL, created TEXT NOT NULL, reply TEXT, resolved TEXT
  );
  CREATE INDEX IF NOT EXISTS support_tickets_tenant ON support_tickets(tenant,created);
  CREATE TABLE IF NOT EXISTS scheduled_job_status(
    source TEXT PRIMARY KEY, run_id TEXT NOT NULL, started TEXT NOT NULL,
    finished TEXT, result TEXT NOT NULL, last_success TEXT
  );
  CREATE TABLE IF NOT EXISTS platform_operators(
    account TEXT PRIMARY KEY REFERENCES accounts(id), granted TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS invoices(
    id TEXT PRIMARY KEY, tenant TEXT NOT NULL REFERENCES tenants(id), plan TEXT NOT NULL,
    amount_minor INTEGER NOT NULL CHECK(amount_minor>0), period TEXT NOT NULL, issued TEXT NOT NULL,
    paid TEXT, reference TEXT, UNIQUE(tenant,period)
  );
  CREATE TABLE IF NOT EXISTS subscription_entitlements(
    tenant TEXT PRIMARY KEY REFERENCES tenants(id),
    site_limit INTEGER CHECK(site_limit>=0),
    employee_limit INTEGER CHECK(employee_limit>=0),
    customer_reports INTEGER CHECK(customer_reports IN (0,1)),
    intelligence INTEGER CHECK(intelligence IN (0,1))
  );
  CREATE TABLE IF NOT EXISTS billing_tax_rules(
    tenant TEXT PRIMARY KEY REFERENCES tenants(id), rate_basis_points INTEGER NOT NULL CHECK(rate_basis_points>=0)
  );
  CREATE TABLE IF NOT EXISTS billing_tax_schedule(
    tenant TEXT NOT NULL REFERENCES tenants(id), effective_period TEXT NOT NULL,
    rate_basis_points INTEGER NOT NULL CHECK(rate_basis_points>=0), PRIMARY KEY(tenant,effective_period)
  );
  CREATE TABLE IF NOT EXISTS billing_jurisdiction_rates(
    jurisdiction TEXT NOT NULL, effective_period TEXT NOT NULL,
    rate_basis_points INTEGER NOT NULL CHECK(rate_basis_points>=0), PRIMARY KEY(jurisdiction,effective_period)
  );
  CREATE TABLE IF NOT EXISTS billing_jurisdiction_assignments(
    tenant TEXT NOT NULL REFERENCES tenants(id), effective_period TEXT NOT NULL, jurisdiction TEXT NOT NULL,
    PRIMARY KEY(tenant,effective_period)
  );
  CREATE TABLE IF NOT EXISTS invoice_tax_jurisdiction(
    invoice TEXT PRIMARY KEY REFERENCES invoices(id), jurisdiction TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS invoice_tax(
    invoice TEXT PRIMARY KEY REFERENCES invoices(id), net_minor INTEGER NOT NULL,
    tax_minor INTEGER NOT NULL, rate_basis_points INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS recurring_billing(
    tenant TEXT PRIMARY KEY REFERENCES tenants(id), enabled INTEGER NOT NULL CHECK(enabled IN (0,1))
  );
  CREATE TABLE IF NOT EXISTS automatic_payment_settings(
    tenant TEXT PRIMARY KEY REFERENCES tenants(id), setup TEXT NOT NULL, customer TEXT,
    method TEXT, enabled_at TEXT
  );
  CREATE TABLE IF NOT EXISTS automatic_payment_attempts(
    invoice TEXT PRIMARY KEY REFERENCES invoices(id), id TEXT NOT NULL UNIQUE,
    customer TEXT NOT NULL, method TEXT NOT NULL, started TEXT NOT NULL,
    provider TEXT, status TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS checkout_attempts(
    id TEXT PRIMARY KEY, invoice TEXT NOT NULL REFERENCES invoices(id), expires INTEGER NOT NULL,
    url TEXT, provider TEXT, closed INTEGER NOT NULL DEFAULT 0
  );
  CREATE UNIQUE INDEX IF NOT EXISTS active_checkout ON checkout_attempts(invoice) WHERE closed=0;
  CREATE TABLE IF NOT EXISTS account_links(
    token TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id), purpose TEXT NOT NULL, expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions(
    token TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id), expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS entries(
    tenant TEXT NOT NULL REFERENCES tenants(id), id TEXT NOT NULL, kind TEXT NOT NULL,
    title TEXT NOT NULL, status TEXT NOT NULL, data TEXT NOT NULL, created TEXT NOT NULL,
    PRIMARY KEY(tenant,id)
  );
  CREATE TABLE IF NOT EXISTS quotation_imports(
    tenant TEXT NOT NULL REFERENCES tenants(id), reference TEXT NOT NULL, digest TEXT NOT NULL, contract TEXT,
    PRIMARY KEY(tenant,reference), FOREIGN KEY(tenant,contract) REFERENCES entries(tenant,id)
  );
  CREATE INDEX IF NOT EXISTS entries_kind ON entries(tenant,kind,created);
  CREATE TABLE IF NOT EXISTS audit(
    tenant TEXT NOT NULL REFERENCES tenants(id), id INTEGER PRIMARY KEY, actor TEXT NOT NULL,
    action TEXT NOT NULL, entry TEXT NOT NULL, at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS whatsapp_links(
    token TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id), expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS whatsapp_recipients(
    account TEXT PRIMARY KEY REFERENCES accounts(id), phone TEXT NOT NULL, since TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS whatsapp_delivery(
    account TEXT NOT NULL REFERENCES whatsapp_recipients(account) ON DELETE CASCADE,
    event_key TEXT NOT NULL, attempts INTEGER NOT NULL, next_attempt INTEGER NOT NULL, sent INTEGER NOT NULL,
    PRIMARY KEY(account,event_key)
  );
  CREATE TABLE IF NOT EXISTS push_subscriptions(
    endpoint TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id),
    p256dh TEXT NOT NULL, auth TEXT NOT NULL, since TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS push_delivery(
    endpoint TEXT NOT NULL REFERENCES push_subscriptions(endpoint) ON DELETE CASCADE,
    event_key TEXT NOT NULL, attempts INTEGER NOT NULL, next_attempt INTEGER NOT NULL, sent INTEGER NOT NULL,
    PRIMARY KEY(endpoint,event_key)
  );
  CREATE TABLE IF NOT EXISTS notification_settings(
    account TEXT PRIMARY KEY REFERENCES accounts(id), email INTEGER NOT NULL CHECK(email IN (0,1)),
    since TEXT NOT NULL, quiet_start INTEGER NOT NULL, quiet_end INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS notification_delivery(
    account TEXT NOT NULL REFERENCES accounts(id), event_key TEXT NOT NULL, attempts INTEGER NOT NULL,
    next_attempt INTEGER NOT NULL, sent INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(account,event_key)
  );
  CREATE TABLE IF NOT EXISTS notifications(
    account TEXT NOT NULL REFERENCES accounts(id), event_key TEXT NOT NULL,
    message TEXT NOT NULL, created TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(account,event_key)
  );
  CREATE INDEX IF NOT EXISTS notifications_inbox ON notifications(account,created DESC);
  CREATE TABLE IF NOT EXISTS field_submissions(
    account TEXT NOT NULL REFERENCES accounts(id), operation TEXT NOT NULL, tenant TEXT NOT NULL,
    entry TEXT NOT NULL, submitted TEXT NOT NULL, PRIMARY KEY(account,operation),
    FOREIGN KEY(tenant,entry) REFERENCES entries(tenant,id)
  );
  CREATE TABLE IF NOT EXISTS occurrences(
    tenant TEXT NOT NULL, schedule TEXT NOT NULL, date TEXT NOT NULL,
    PRIMARY KEY(tenant,schedule,date), FOREIGN KEY(tenant,schedule) REFERENCES entries(tenant,id)
  );
  CREATE TABLE IF NOT EXISTS ai_usage(
    tenant TEXT NOT NULL REFERENCES tenants(id), day TEXT NOT NULL, requests INTEGER NOT NULL,
    PRIMARY KEY(tenant,day)
  );
  CREATE TABLE IF NOT EXISTS limits(key TEXT PRIMARY KEY, hits INTEGER NOT NULL, until INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS files(
    tenant TEXT NOT NULL, id TEXT NOT NULL, entry TEXT NOT NULL, media TEXT NOT NULL, content BLOB NOT NULL,
    PRIMARY KEY(tenant,id), FOREIGN KEY(tenant,entry) REFERENCES entries(tenant,id)
  );
`

function initialize() {
  const connection = openDatabase()
  if (connection instanceof PostgresDatabase) {
    connection.exec('BEGIN IMMEDIATE')
    try {
      connection.exec(schema
        .replace(/\bid INTEGER PRIMARY KEY\b/g, 'id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY')
        .replace(/\b(trial_end|expires|next_attempt|until) INTEGER\b/g, '$1 BIGINT')
        .replace(/\bBLOB\b/g, 'BYTEA'))
      connection.exec('COMMIT')
    } catch (error) {
      connection.exec('ROLLBACK')
      throw error
    }
  } else connection.exec(schema)
  return connection
}

const state = globalThis as typeof globalThis & { siteopsDb?: ReturnType<typeof initialize> }
export const db = state.siteopsDb ??= initialize()

type Stored = Omit<Entry, 'data'> & { data: string }
const decode = (row: Stored): Entry => ({ ...row, data: JSON.parse(row.data) })
export function entries(tenant: string) {
  return (db.prepare('SELECT id,kind,title,status,data,created FROM entries WHERE tenant=? ORDER BY created DESC,id').all(tenant) as Stored[]).map(decode)
}
export function entry(tenant: string, id: string) {
  const row = db.prepare('SELECT id,kind,title,status,data,created FROM entries WHERE tenant=? AND id=?').get(tenant, id) as Stored | undefined
  return row && decode(row)
}
export function add(tenant: string, kind: string, title: string, status: string, data: Entry['data']) {
  const id = randomUUID()
  db.prepare('INSERT INTO entries VALUES(?,?,?,?,?,?,?)').run(tenant, id, kind, title, status, JSON.stringify(data), new Date().toISOString())
  return id
}
export function update(tenant: string, record: Entry) {
  db.prepare('UPDATE entries SET status=?, data=? WHERE tenant=? AND id=?').run(record.status, JSON.stringify(record.data), tenant, record.id)
}
export function audit(tenant: string, actor: string, action: string, object: string) {
  db.prepare('INSERT INTO audit(tenant,actor,action,entry,at) VALUES(?,?,?,?,?)').run(tenant, actor, action, object, new Date().toISOString())
}
export function transaction<T>(run: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = run()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
