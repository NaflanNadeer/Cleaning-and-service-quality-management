import pg from 'pg'

async function main() {
  const connectionString = process.env.SITEOPS_RESTORE_POSTGRES_URL
  if (!connectionString) throw new Error('Set SITEOPS_RESTORE_POSTGRES_URL to the isolated restored database.')

  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 8000, statement_timeout: 30_000 })
  try {
    await client.connect()
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const { rows: [checks] } = await client.query(`
      SELECT
        (SELECT COUNT(*) FROM tenants) AS workspaces,
        (SELECT COUNT(*) FROM accounts) AS accounts,
        (SELECT COUNT(*) FROM entries) AS records,
        (SELECT COUNT(*) FROM files) AS attachments,
        (SELECT COUNT(*) FROM invoices) AS invoices,
        EXISTS (
          SELECT 1 FROM files f LEFT JOIN entries e ON e.tenant=f.tenant AND e.id=f.entry
          WHERE e.id IS NULL OR octet_length(f.content)=0
        ) AS "invalidAttachments",
        EXISTS (
          SELECT 1 FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace
          WHERE n.nspname=current_schema() AND c.contype='f' AND NOT c.convalidated
        ) AS "unvalidatedReferences"
    `)
    if (checks.invalidAttachments || checks.unvalidatedReferences) {
      throw new Error('Restore validation found missing attachment data or unvalidated references.')
    }
    const { invalidAttachments: _attachments, unvalidatedReferences: _references, ...counts } = checks
    for (const [metric, count] of Object.entries(counts)) {
      const expected = process.env['SITEOPS_RESTORE_EXPECT_' + metric.toUpperCase()]
      if (expected !== undefined && (!/^\d+$/.test(expected) || BigInt(expected) !== BigInt(String(count)))) {
        throw new Error('Restored ' + metric + ' count differs from the expected snapshot count.')
      }
    }
    await client.query('COMMIT')
    console.log('Restored PostgreSQL database passed attachment, reference, and configured count checks.', counts)
  } finally {
    await client.end()
  }
}

void main().catch((error) => {
  const message = error instanceof Error ? error.message : ''
  console.error(/^(Set SITEOPS_RESTORE_POSTGRES_URL |Restore validation found |Restored \w+ count differs )/.test(message)
    ? message : 'PostgreSQL restore verification failed. Check connectivity and the restored SiteOps schema.')
  process.exitCode = 1
})
