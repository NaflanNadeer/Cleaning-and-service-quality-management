import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'

const require = createRequire(import.meta.url)

test('Vercel route traces carry the PostgreSQL worker and its runtime dependencies', () => {
  const dependencies = ['pg', 'pg-pool', 'pg-protocol', 'pg-types', 'pg-connection-string', 'pgpass',
    'postgres-array', 'postgres-bytea', 'postgres-date', 'postgres-interval', 'split2', 'xtend', 'synckit']
  const required = [resolve('lib/postgres-worker.cjs'), ...dependencies.map(dependency => require.resolve(dependency))]
  const routes = ['siteops', 'health', 'cron', 'platform', 'payment-webhook', 'whatsapp-webhook',
    'integrations/v1/accounting', 'integrations/v1/compliance', 'integrations/v1/quotations']
  for (const route of routes) {
    const trace = resolve('.next/server/app/api', route, 'route.js.nft.json')
    const files = new Set(JSON.parse(readFileSync(trace, 'utf8')).files.map(file => resolve(dirname(trace), file)))
    for (const file of required) assert.ok(files.has(file), route + ' trace missing ' + file)
  }
})
