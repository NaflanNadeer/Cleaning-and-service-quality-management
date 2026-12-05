import { join } from 'node:path'
import { createSyncFn } from 'synckit'
import type { SQLInputValue } from 'node:sqlite'

type Result = Record<string, unknown>
type Query = (kind: string, sql?: string, values?: SQLInputValue[]) => unknown
const workerPath = join(process.cwd(), 'lib/postgres-worker.cjs')

function sqlForPostgres(sql: string) {
  let index = 0
  // SiteOps uses question marks only for parameters and keeps SQL literals quoted.
  return sql.replace(/'(?:''|[^'])*'|\?/g, value => value === '?' ? '$' + ++index : value)
}

export class PostgresDatabase {
  private query = createSyncFn(workerPath, { timeout: 16_000 }) as Query

  prepare(sql: string) {
    const statement = sqlForPostgres(sql)
    return {
      get: (...values: SQLInputValue[]) => this.query('get', statement, values) as Result | undefined,
      all: (...values: SQLInputValue[]) => this.query('all', statement, values) as Result[],
      run: (...values: SQLInputValue[]) => this.query('run', statement, values) as { changes: number },
    }
  }

  exec(statement: string) {
    if (statement === 'BEGIN IMMEDIATE') this.query('begin')
    else if (statement === 'COMMIT') this.query('commit')
    else if (statement === 'ROLLBACK') this.query('rollback')
    else this.query('exec', statement)
  }

  close() {
    this.query('close')
  }
}
