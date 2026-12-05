const { Pool, types } = require('pg')
const { runAsWorker } = require('synckit')

types.setTypeParser(20, value => Number(value))
const pool = new Pool({
  connectionString: process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.STORAGE_DATABASE_URL,
  max: 1,
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 10000,
  query_timeout: 7500,
})
pool.on('error', () => console.error('SiteOps PostgreSQL connection expired.'))
let transaction

async function query(kind, sql, values) {
  if (kind === 'begin') {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query("SET LOCAL statement_timeout = '6s'; SET LOCAL idle_in_transaction_session_timeout = '12s'")
      // The SQLite backend serializes writers. Preserve its read-modify-write semantics.
      await client.query('SELECT pg_advisory_xact_lock(77428501)')
      transaction = client
    } catch (error) {
      client.release(true)
      throw error
    }
    return
  }
  if (kind === 'commit' || kind === 'rollback') {
    const client = transaction
    if (!client) return
    transaction = undefined
    try { await client.query(kind === 'commit' ? 'COMMIT' : 'ROLLBACK') }
    finally { client.release() }
    return
  }
  if (kind === 'close') return pool.end()
  const client = transaction ?? pool
  const result = await client.query(sql, values)
  if (kind === 'get') return result.rows[0]
  if (kind === 'all') return result.rows
  if (kind === 'run') return { changes: result.rowCount ?? 0 }
}

runAsWorker(query)
