import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import pg from 'pg'

const root = process.cwd()
const smoke = `
  const assert = require('node:assert/strict')
  const { GET } = require('./.next/server/app/api/health/route.js').routeModule.userland
  async function verify() {
    const databaseUrl = process.env.DATABASE_URL
    delete process.env.DATABASE_URL
    const unavailable = await GET()
    assert.equal(unavailable.status, 503)
    assert.equal(unavailable.headers.get('siteops-revision'), 'a'.repeat(40))
    process.env.DATABASE_URL = databaseUrl
    const response = await GET()
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('siteops-revision'), 'a'.repeat(40))
    assert.deepEqual(await response.json(), { status: 'ready', storage: 'postgresql' })
    console.log('Isolated Vercel health bundle reached PostgreSQL.')
    process.exit(0)
  }
  verify().catch(error => {
    console.error(error.message)
    process.exit(1)
  })
`

async function checkBundle(databaseUrl) {
  const route = '.next/server/app/api/health/route.js'
  const trace = JSON.parse(await readFile(route + '.nft.json', 'utf8'))
  const directory = await mkdtemp(join(tmpdir(), 'siteops-vercel-bundle-'))
  const schema = 'siteops_bundle_' + randomUUID().replaceAll('-', '')
  const postgres = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 8000, statement_timeout: 8000 })
  let created = false
  try {
    for (const file of new Set([route, ...trace.files.map(path => resolve(dirname(route), path))])) {
      const path = relative(root, resolve(file))
      assert.ok(path && path !== '..' && !path.startsWith('..' + sep), 'Trace file escaped the project.')
      const destination = join(directory, path)
      await mkdir(dirname(destination), { recursive: true })
      await cp(resolve(file), destination, { dereference: true })
    }
    await postgres.connect()
    await postgres.query('CREATE SCHEMA ' + schema)
    created = true
    const url = new URL(databaseUrl)
    url.searchParams.set('options', '-c search_path=' + schema)
    const env = { ...process.env }
    for (const key of ['NODE_PATH', 'NODE_OPTIONS', 'SITEOPS_TEST_POSTGRES_URL', 'POSTGRES_URL', 'STORAGE_DATABASE_URL', 'SITEOPS_BACKEND_URL']) {
      delete env[key]
    }
    const check = join(directory, 'check.cjs')
    await writeFile(check, smoke)
    const result = spawnSync(process.execPath, [check], {
      cwd: directory,
      env: { ...env, DATABASE_URL: url.href, VERCEL: '1', VERCEL_GIT_COMMIT_SHA: 'a'.repeat(40), NODE_ENV: 'production' },
      stdio: 'inherit',
      timeout: 30_000,
    })
    assert.equal(result.status, 0, 'The isolated Vercel bundle failed.')
  } finally {
    try {
      if (created) await postgres.query('DROP SCHEMA ' + schema + ' CASCADE')
    } finally {
      await postgres.end()
      await rm(directory, { recursive: true, force: true })
    }
  }
}

const databaseUrl = process.env.SITEOPS_TEST_POSTGRES_URL
if (!databaseUrl) {
  console.error('Set SITEOPS_TEST_POSTGRES_URL to a PostgreSQL test database and run npm run build first.')
  process.exitCode = 1
} else {
  try {
    await checkBundle(databaseUrl)
  } catch {
    console.error('Vercel bundle verification failed. Check the production build trace and the test database connection and schema permissions.')
    process.exitCode = 1
  }
}
