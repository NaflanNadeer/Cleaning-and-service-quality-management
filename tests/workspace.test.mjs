import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { generateVAPIDKeys } from 'web-push'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import pg from 'pg'

let server
let database
let base
let pgFixture
let pgSchema
let pgUrl
const vapid = generateVAPIDKeys()

async function fixture(sql, ...values) {
  if (pgFixture) {
    let parameter = 0
    const statement = sql.replace(/\?/g, () => '$' + ++parameter)
    return (await pgFixture.query(statement, values)).rows[0]
  }
  const local = new DatabaseSync(join(database, 'test.sqlite'))
  try { return local.prepare(sql).get(...values) } finally { local.close() }
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

before(async () => {
  const socket = createServer()
  socket.listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const { port } = socket.address()
  await new Promise(resolve => socket.close(resolve))
  database = await mkdtemp(join(tmpdir(), 'siteops-test-'))
  base = 'http://127.0.0.1:' + port
  if (process.env.SITEOPS_TEST_POSTGRES_URL) {
    pgSchema = 'siteops_test_' + randomUUID().replaceAll('-', '')
    pgUrl = new URL(process.env.SITEOPS_TEST_POSTGRES_URL)
    pgUrl.searchParams.set('options', '-c search_path=' + pgSchema)
    pgFixture = new pg.Client({ connectionString: pgUrl.href })
    await pgFixture.connect()
    await pgFixture.query('CREATE SCHEMA ' + pgSchema)
  }
  const { DATABASE_URL, POSTGRES_URL, STORAGE_DATABASE_URL, SITEOPS_BACKEND_URL, VERCEL, VERCEL_GIT_COMMIT_SHA, SITEOPS_RELEASE_SHA, ...testEnvironment } = process.env
  server = spawn(process.execPath, ['--require', './tests/provider-fixtures.cjs', 'node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(port)], {
    env: { ...testEnvironment, SITEOPS_RELEASE_SHA: 'b'.repeat(40), ...(pgUrl ? { DATABASE_URL: pgUrl.href, VERCEL: '1', CRON_SECRET: 'test-cron-secret', SITEOPS_NEON_API_KEY: 'synthetic-neon-key', SITEOPS_NEON_PROJECT_ID: 'siteops-test', SITEOPS_NEON_BRANCH_ID: 'br-test' } : {}), SITEOPS_INTEGRATION_KEY: '1a'.repeat(32), SITEOPS_GOOGLE_CLIENT_ID: 'synthetic-google-client', SITEOPS_GOOGLE_CLIENT_SECRET: 'synthetic-google-secret', SITEOPS_MICROSOFT_TENANT_ID: '11111111-2222-3333-4444-555555555555', SITEOPS_MICROSOFT_CLIENT_ID: 'synthetic-microsoft-client', SITEOPS_MICROSOFT_CLIENT_SECRET: 'synthetic-microsoft-secret', SITEOPS_DB: join(database, 'test.sqlite'), SITEOPS_DEMO: '1', SITEOPS_PUBLIC_URL: base, SITEOPS_VAPID_PUBLIC_KEY: vapid.publicKey, SITEOPS_VAPID_PRIVATE_KEY: vapid.privateKey,
      SITEOPS_OPENAI_KEY: 'synthetic-ai-key', SITEOPS_VAPID_SUBJECT: 'mailto:ops@example.test', SITEOPS_WHATSAPP_NUMBER: '97455551234', SITEOPS_WHATSAPP_PHONE_ID: '123456789',
      SITEOPS_WHATSAPP_TOKEN: 'synthetic-wa-token', SITEOPS_WHATSAPP_APP_SECRET: 'synthetic-wa-secret',
      SITEOPS_WHATSAPP_VERIFY_TOKEN: 'synthetic-wa-verify', SITEOPS_WHATSAPP_TEMPLATE: 'siteops_notice', SITEOPS_WHATSAPP_GRAPH_VERSION: 'v24.0', STRIPE_SECRET_KEY: 'synthetic-provider-key', STRIPE_WEBHOOK_SECRET: 'synthetic-webhook-secret' },
    stdio: 'inherit',
  })
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null) throw new Error('Test server exited.')
    try { if ((await fetch(base)).ok) return } catch {}
    await delay(100)
  }
  throw new Error('Test server did not start.')
})
after(async () => {
  if (server && server.exitCode === null) {
    const exit = once(server, 'exit')
    server.kill('SIGTERM')
    await exit
  }
  if (pgFixture) {
    try { await pgFixture.query('DROP SCHEMA IF EXISTS ' + pgSchema + ' CASCADE') } finally { await pgFixture.end() }
  }
  if (database) await rm(database, { recursive: true, force: true })
})

function client(source) {
  let cookie = ''
  return {
    async send(payload, expected = 200) {
      const json = !(payload instanceof FormData)
      const response = await fetch(base + '/api/siteops', {
        method: 'POST',
        headers: { origin: base, cookie, ...(source ? { 'x-real-ip': source } : {}), ...(json ? { 'content-type': 'application/json' } : {}) },
        body: json ? JSON.stringify(payload) : payload,
      })
      const data = await response.json()
      assert.equal(response.status, expected, JSON.stringify(data))
      const session = response.headers.get('set-cookie')
      if (session) cookie = session.split(';')[0]
      return data
    },
    get: suffix => fetch(base + '/api/siteops' + (suffix || ''), { headers: { cookie } }),
    platform(payload, query = '') {
      return fetch(base + '/api/platform' + query, payload ? { method: 'POST', headers: { cookie, origin: base, 'content-type': 'application/json' }, body: JSON.stringify(payload) } : { headers: { cookie } })
    },
  }
}

test('two tenants, employee evidence, inspection, customer requests and account revocation', async () => {
  const owner = client()
  const other = client()
  const worker = client()
  const customerUser = client()
  const password = 'synthetic-test-password'
  await owner.send({ action: 'register', name: 'Tenant Alpha', email: 'alpha@example.test', password })
  await other.send({ action: 'register', name: 'Tenant Beta', email: 'beta@example.test', password })
  const create = async (kind, fields) => (await owner.send({ action: 'create', module: kind, ...fields })).id
  const customer = await create('customers', { title: 'Customer One', contact: 'Test contact', email: 'contact@example.test' })
  const site = await create('sites', { title: 'Main site', customer, kind: 'Site' })
  const employee = await create('workforce', { title: 'Test employee', email: 'worker@example.test', team: 'Cleaning', site })
  const checklist = await create('checklists', { title: 'Daily', items: 'Clean floor\nEmpty bins' })
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const work = await create('work', { title: 'Floor cleaning', site, employee, checklist, date })
  assert.equal((await (await other.get()).json()).entries.some(row => row.id === work), false)
  await other.send({ action: 'status', id: work, status: 'In progress' }, 404)
  await owner.send({ action: 'qr', id: site })
  assert.equal((await owner.get('?qr=' + site)).headers.get('content-type'), 'image/png')
  await owner.send({ action: 'provision', role: 'employee', scope: employee, email: 'worker@example.test', password })
  await worker.send({ action: 'login', email: 'worker@example.test', password })
  await worker.send({ action: 'create', module: 'inventory' }, 403)
  await worker.send({ action: 'status', id: work, status: 'In progress' })
  await worker.send({ action: 'status', id: work, status: 'Completed', answers: [true] }, 400)
  const pixel = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#aaa' } }).png().toBuffer()
  const form = new FormData()
  form.set('id', work)
  form.set('phase', 'before')
  form.set('file', new Blob([pixel], { type: 'image/png' }), 'test.png')
  await worker.send(form)
  const schedule = await create('schedules', { title: 'Daily floor', site, employee, checklist, date, repeat: 'Daily' })
  await owner.send({ action: 'revise-checklist', id: checklist, items: 'Clean floor\nEmpty bins\nSanitize handles' })
  const state = await (await worker.get()).json()
  assert.equal(state.entries.find(row => row.id === work).data.items, 'Clean floor\nEmpty bins')
  const file = state.entries.find(row => row.id === work).data.before
  assert.equal((await worker.get('?file=' + file)).headers.get('content-type'), 'image/jpeg')
  assert.equal((await other.get('?file=' + file)).status, 404)
  await worker.send({ action: 'status', id: work, status: 'Completed', answers: [true, true] })
  await create('inspections', { title: 'Inspection', work, score: '98', critical: 'Yes', notes: 'Synthetic failure' })
  const correction = (await (await worker.get()).json()).entries.find(row => row.kind === 'corrections')
  assert.equal(correction.status, 'Open')
  await worker.send({ action: 'status', id: correction.id, status: 'Ready for review' })
  await worker.send({ action: 'status', id: correction.id, status: 'Verified' }, 400)
  await owner.send({ action: 'status', id: correction.id, status: 'Verified' })
  assert.equal((await owner.send({ action: 'generate' })).count, 14)
  assert.equal((await owner.send({ action: 'generate' })).count, 0)
  const generated = (await (await worker.get()).json()).entries.filter(row => row.kind === 'work' && row.data.schedule === schedule)
  assert.equal(generated.length, 14)
  assert.ok(generated.every(row => row.data.checklistVersion === '2'))
  await owner.send({ action: 'provision', role: 'customer', scope: customer, email: 'client@example.test', password })
  await customerUser.send({ action: 'login', email: 'client@example.test', password })
  const request = (await customerUser.send({ action: 'create', module: 'requests', title: 'Additional service', site, priority: 'Normal', details: 'Synthetic request' })).id
  await owner.send({ action: 'status', id: request, status: 'In review' })
  assert.equal((await (await worker.get()).json()).entries.some(row => row.id === request), false)
  await owner.send({ action: 'assign-request', id: request, employee })
  await other.send({ action: 'assign-request', id: request, employee }, 404)
  assert.equal((await (await worker.get()).json()).entries.find(row => row.id === request).status, 'Assigned')
  await worker.send({ action: 'status', id: request, status: 'In progress' })
  await worker.send({ action: 'status', id: request, status: 'Resolved', resolution: 'Service scheduled' })
  const feedback = { action: 'request-feedback', id: request, rating: '5', feedback: 'Clear follow-up.' }
  await worker.send(feedback, 403)
  await customerUser.send(feedback)
  await customerUser.send(feedback)
  await customerUser.send({ ...feedback, rating: '4' }, 409)
  await owner.send({ action: 'status', id: request, status: 'Closed' })
  await owner.send({ action: 'publish-report', site, start: date, end: date })
  const customerEntries = (await (await customerUser.get()).json()).entries
  assert.deepEqual(new Set(customerEntries.map(row => row.kind)), new Set(['sites', 'requests', 'service-reports']))
  assert.equal(customerEntries.find(row => row.id === request).data.resolution, 'Service scheduled')
  const closedRequest = customerEntries.find(row => row.id === request)
  assert.equal(closedRequest.status, 'Closed')
  assert.equal(closedRequest.data.feedbackRating, '5')
  await customerUser.send({ action: 'insight', mode: 'customer-feedback' }, 403)
  const analysis = (await owner.send({ action: 'insight', mode: 'customer-feedback', polish: true })).insight
  assert.deepEqual(analysis.feedback, [{ category: 'Uncategorized', responses: 1, scoreTotal: 5, lowRatings: 0 }])
  assert.doesNotMatch(JSON.stringify(analysis), /Clear follow-up/)
  const asked = (await owner.send({ action: 'ask-operations', question: 'What are our customer ratings?' })).insight
  assert.deepEqual(asked.feedback, analysis.feedback)
  await other.send({ action: 'ask-operations', question: 'What are our customer ratings?' }).then(result => assert.deepEqual(result.insight.feedback, []))
  await customerUser.send({ action: 'translate-instructions', instructions: 'Check the entrance.', target: 'ar' }, 403)
  const translated = await owner.send({ action: 'translate-instructions', instructions: 'Check the entrance.', target: 'ar' })
  assert.equal(translated.draft, 'تحقّق من المدخل.')
  const scopeDraft = await owner.send({ action: 'draft-contract-scope', excerpt: 'Clean the lobby twice each week.', locale: 'en' })
  assert.equal(scopeDraft.draft, 'Lobby cleaning twice each week.')
  assert.equal(closedRequest.data.employee, undefined)

  const report = customerEntries.find(row => row.kind === 'service-reports')
  for (const language of ['en', 'ar', 'bilingual']) {
    const download = await customerUser.get('?report-pdf=' + report.id + '&language=' + language)
    assert.equal(download.status, 200)
    assert.equal(download.headers.get('content-type'), 'application/pdf')
    assert.match(download.headers.get('content-disposition'), /attachment/)
    const pdf = Buffer.from(await download.arrayBuffer()).toString('latin1')
    assert.ok(pdf.startsWith('%PDF-'))
    assert.equal((pdf.match(/\/Type\s+\/Page\b/g) ?? []).length, language === 'bilingual' ? 2 : 1)
  }
  assert.equal((await other.get('?report-pdf=' + report.id)).status, 404)

  assert.equal(report.data.completed, '1')
  assert.equal(report.data.average, '98%')
  const inbox = (await (await customerUser.get()).json()).notifications
  assert.equal(inbox.length, 2)
  await customerUser.send({ action: 'read-notifications' })
  assert.ok((await (await customerUser.get()).json()).notifications.every(item => item.read))
  assert.equal((await customerUser.get('?csv')).status, 403)
  assert.equal((await owner.get('?csv')).headers.get('content-type'), 'text/csv; charset=utf-8')
  const account = (await (await owner.get()).json()).accounts.find(row => row.role === 'employee')
  await owner.send({ action: 'revoke', id: account.id })
  assert.equal((await worker.get()).status, 401)
  const { user: ownerSession, pushKey } = await (await owner.get()).json()
  assert.equal(pushKey, vapid.publicKey)
  const push = { action: 'subscribe-push', endpoint: 'https://fcm.googleapis.com/fcm/send/synthetic-device', p256dh: vapid.publicKey, auth: randomBytes(16).toString('base64url') }
  await owner.send({ ...push, endpoint: 'https://example.test/private' }, 400)
  await owner.send(push)
  assert.equal((await fixture('SELECT account FROM push_subscriptions WHERE endpoint=?', push.endpoint)).account, ownerSession.id)
  assert.equal((await other.send({ action: 'unsubscribe-push', endpoint: push.endpoint })).removed, false)
  assert.equal((await owner.send({ action: 'unsubscribe-push', endpoint: push.endpoint })).removed, true)

  const { url } = await owner.send({ action: 'link-whatsapp' })
  const challenge = new URL(url).searchParams.get('text')
  assert.match(challenge, /^SITEOPS [a-f0-9]{32}$/)
  const callback = base + '/api/whatsapp-webhook'
  const verify = await fetch(callback + '?hub.mode=subscribe&hub.challenge=1234&hub.verify_token=synthetic-wa-verify')
  assert.equal(await verify.text(), '1234')
  const sample = from => JSON.stringify({ entry: [{ changes: [{ value: {
    metadata: { phone_number_id: '123456789' }, messages: [{ from, text: { body: challenge } }],
  } }] }] })
  const receive = (body, secret) => fetch(callback, { method: 'POST', body, headers: {
    'x-hub-signature-256': 'sha256=' + createHmac('sha256', secret).update(body).digest('hex'),
  } })
  assert.equal((await receive(sample('97455550001'), 'bad')).status, 403)
  assert.equal((await receive(sample('97455550001'), 'synthetic-wa-secret')).status, 200)
  assert.equal((await receive(sample('97455550002'), 'synthetic-wa-secret')).status, 200)
  assert.equal((await fixture('SELECT phone FROM whatsapp_recipients WHERE account=?', ownerSession.id)).phone, '97455550001')
  if (pgUrl) {
    await owner.send({ action: 'notification-settings', enabled: false, quietStart: 0, quietEnd: 0 })
    await fixture('INSERT INTO notifications(account,event_key,message,created) VALUES(?,?,?,?) RETURNING event_key',
      ownerSession.id, 'whatsapp-test', 'Private operational text', new Date().toISOString())
    assert.equal((await fetch(base + '/api/cron', { headers: { Authorization: 'Bearer test-cron-secret' } })).status, 200)
    assert.equal((await fixture('SELECT sent FROM whatsapp_delivery WHERE account=? AND event_key=?', ownerSession.id, 'whatsapp-test')).sent, 1)
  }
  await owner.send({ action: 'disconnect-whatsapp' })
  assert.equal((await (await owner.get()).json()).whatsapp.connected, false)
})

test('demo dashboard and navigation render at desktop and mobile widths', async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(base)
    await page.getByRole('button', { name: 'Explore demo workspace' }).click()
    await page.getByRole('heading', { name: 'Operations dashboard' }).waitFor()
    await page.getByRole('button', { name: 'Work orders', exact: true }).click()
    await page.getByRole('heading', { name: 'Work orders' }).waitFor()
    await page.getByRole('textbox', { name: 'Search Work orders' }).fill('Lobby morning')
    assert.ok(await page.getByRole('button', { name: 'Lobby morning clean', exact: true }).count())
    assert.equal(await page.getByRole('button', { name: 'Restroom deep clean', exact: true }).count(), 0)
    await page.getByRole('textbox', { name: 'Search Work orders' }).fill('Evening glass cleaning')
    const today = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Qatar', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date())
    await page.getByRole('row').filter({ hasText: today }).getByRole('button', { name: 'Evening glass cleaning', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Start work' }).click()
    await dialog.getByRole('checkbox').first().waitFor()
    for (const checkbox of await dialog.getByRole('checkbox').all()) await checkbox.check()
    await page.context().setOffline(true)
    await dialog.getByRole('button', { name: 'Complete work' }).click()
    await dialog.getByText('Completion pending sync').waitFor()
    await page.context().setOffline(false)
    await page.getByText('1 offline completion(s) synced.', { exact: true }).waitFor()
    await dialog.getByRole('button', { name: 'Close dialog' }).click()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: 'Open navigation' }).click()
    await page.getByRole('button', { name: 'Overview', exact: true }).click()
    await page.getByRole('heading', { name: 'Operations dashboard' }).waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    await page.getByRole('button', { name: 'العربية', exact: true }).click()
    await page.getByRole('heading', { name: 'لوحة العمليات' }).waitFor()
    await page.getByRole('button', { name: 'فتح قائمة التنقل' }).click()
    await page.getByRole('button', { name: 'التقارير', exact: true }).click()
    await page.getByRole('heading', { name: 'التقارير', exact: true }).waitFor()
    await page.getByRole('columnheader', { name: 'المكتمل في الموعد' }).waitFor()
    await page.emulateMedia({ media: 'print' })
    const printed = await page.getByRole('columnheader', { name: 'المكتمل في الموعد' }).evaluate(element => ({
      align: getComputedStyle(element).textAlign, direction: getComputedStyle(element).direction, wrap: getComputedStyle(element).whiteSpace,
    }))
    assert.deepEqual(printed, { align: 'start', direction: 'rtl', wrap: 'normal' })
    await page.emulateMedia({ media: 'screen' })

    await page.getByRole('link', { name: 'تنزيل ملف CSV للمساهمة' }).waitFor()
    await page.getByRole('button', { name: 'فتح قائمة التنقل' }).click()
    await page.getByRole('button', { name: 'الإعدادات', exact: true }).click()
    await page.getByRole('heading', { name: 'الأدوار المخصصة' }).waitFor()
    await page.getByRole('button', { name: 'دور جديد' }).click()
    await page.getByLabel('اسم الدور').waitFor()
    assert.equal(await page.locator('select[name="status"] option').first().getAttribute('value'), 'Active')

    assert.equal(await page.locator('html').getAttribute('dir'), 'rtl')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})


function authenticatorCode(secret, offset = 0) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  const bits = [...secret].map(character => alphabet.indexOf(character).toString(2).padStart(5, '0')).join('')
  const bytes = Buffer.from(bits.match(/.{8}/g).map(group => parseInt(group, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + offset))
  const digest = createHmac('sha1', bytes).update(counter).digest()
  return String((digest.readUInt32BE(digest.at(-1) & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

test('one-time invitations, authenticator, and platform access', async () => {
  const owner = client()
  const invited = client()
  const password = 'synthetic-test-password'
  const email = 'survey-owner@example.test'
  await owner.send({ action: 'register', name: 'Survey workspace', email, password })
  assert.equal((await owner.platform()).status, 403)
  const { token } = await owner.send({ action: 'invite', role: 'manager', email: 'invited-manager@example.test' })
  await invited.send({ action: 'redeem-link', purpose: 'invite', token, password })
  await invited.send({ action: 'redeem-link', purpose: 'invite', token, password }, 400)
  await invited.send({ action: 'login', email: 'invited-manager@example.test', password })
  const { secret } = await owner.send({ action: 'mfa-start', password })
  await owner.send({ action: 'mfa-confirm', password, code: authenticatorCode(secret, -1) })
  const second = client()
  await second.send({ action: 'login', email, password }, 401)
  const operator = await fixture('SELECT id,tenant FROM accounts WHERE email=?', email)
  await fixture('INSERT INTO platform_operators VALUES(?,?)', operator.id, new Date().toISOString())
  assert.equal((await owner.platform()).status, 200)
  const code = authenticatorCode(secret)
  assert.equal((await owner.platform({ action: 'set-plan', tenant: operator.tenant, plan: 'Professional', code })).status, 200)
  assert.equal((await owner.platform({ action: 'set-plan', tenant: operator.tenant, plan: 'Business', code })).status, 401)
  const data = await (await owner.platform()).json()
  assert.equal(data.tenants.find(item => item.id === operator.tenant).plan, 'Professional')
  const overrides = { action: 'set-entitlements', tenant: operator.tenant, siteLimit: '1', employeeLimit: '0', customerReports: 'no', intelligence: 'yes' }
  assert.equal((await invited.platform({ ...overrides, code })).status, 403)
  assert.equal((await owner.platform({ ...overrides, code })).status, 401)
  assert.equal((await owner.platform({ ...overrides, code: authenticatorCode(secret, 1) })).status, 200)
  const state = (await (await owner.get()).json()).subscription
  assert.deepEqual([state.plan, state.sites, state.employees, state.customerReports, state.intelligence], ['Professional', 1, 0, false, true])
  const customer = (await owner.send({ action: 'create', module: 'customers', title: 'Limit customer', contact: 'Example', email: 'limit-contact@example.test' })).id
  const site = { action: 'create', module: 'sites', title: 'First site', customer, kind: 'Site' }
  const { id: root } = await owner.send(site)
  await owner.send({ ...site, title: 'Second site' }, 409)
  await owner.send({ ...site, title: 'Site room', kind: 'Room', parent: root })
  await fixture('INSERT INTO ai_usage VALUES(?,?,?) RETURNING requests', operator.tenant, data.asOf, 3)
  const dashboard = await (await owner.platform()).json()
  assert.equal(dashboard.neonRecoveryAvailable, Boolean(pgUrl))
  const recovery = cookie => fetch(base + '/api/platform?neon-recovery=1', { headers: { cookie } })
  assert.equal((await recovery('')).status, 403)
  const check = await owner.platform(undefined, '?neon-recovery=1')
  assert.equal(check.status, pgUrl ? 200 : 503)
  if (pgUrl) {
    const { recovery: data } = await check.json()
    assert.equal(data.retentionSeconds, 86400)
    assert.ok(Number.isFinite(Date.parse(data.checkedAt)))
  }
  const usage = dashboard.tenants.find(item => item.id === operator.tenant)
  assert.deepEqual([usage.activeSites, usage.activeEmployees, usage.fileBytes, usage.aiToday], [1, 0, 0, 3])
  assert.equal(usage.entries, undefined)
  assert.ok(dashboard.subscriptions.some(group => group.plan === 'Professional' && group.workspaces >= 1))
  assert.equal((await invited.platform()).status, 403)
  await fixture('UPDATE second_factors SET last_step=0 WHERE account=? RETURNING account', operator.id)
  const announcement = { action: 'publish-announcement', message: 'Scheduled maintenance', code: authenticatorCode(secret) }
  assert.equal((await invited.platform(announcement)).status, 403)
  assert.equal((await owner.platform(announcement)).status, 200)
  assert.equal((await (await invited.get()).json()).announcement.message, 'Scheduled maintenance')
  const request = { action: 'submit-support-ticket', subject: 'Exports', message: 'Help with report exports.' }
  await invited.send(request, 403)
  const ticket = await owner.send(request)
  assert.equal((await owner.send(request)).id, ticket.id)
  assert.equal((await (await invited.get()).json()).supportTickets, undefined)
  assert.equal((await owner.platform({ action: 'resolve-support-ticket', id: ticket.id, reply: 'Try Reports.', code: authenticatorCode(secret, 1) })).status, 200)
  assert.equal((await (await owner.get()).json()).supportTickets.find(row => row.id === ticket.id).reply, 'Try Reports.')
  await fixture('UPDATE second_factors SET last_step=0 WHERE account=? RETURNING account', operator.id)
  await invited.send({ action: 'export-workspace' }, 403)
  await owner.send({ action: 'export-workspace' }, 401)
  const { archive } = await owner.send({ action: 'export-workspace', code: authenticatorCode(secret) })
  assert.equal(archive.workspace.id, operator.tenant)
  assert.ok(archive.records.length)
  assert.ok(archive.records.every(row => !row.data.qr))
  await owner.send({ action: 'publish-report' }, 403)
  await owner.send({ action: 'insight', mode: 'supplies' })

  const taxAction = async (payload, status = 200) => {
    await fixture('UPDATE second_factors SET last_step=0 WHERE account=? RETURNING account', operator.id)
    const response = await owner.platform({ tenant: operator.tenant, ...payload, code: authenticatorCode(secret) })
    assert.equal(response.status, status)
  }
  const assignment = { action: 'billing-jurisdiction-assignment', jurisdiction: 'zz-site', effectivePeriod: '2027-01' }
  const rate = { action: 'billing-jurisdiction-rate', jurisdiction: 'ZZ-SITE', effectivePeriod: '2027-01', rate: '7.25' }
  await taxAction(assignment)
  await taxAction({ action: 'invoice', period: '2027-01' }, 409)
  await taxAction(rate)
  await taxAction({ ...rate, effectivePeriod: '2027-02', rate: '0' })
  await taxAction({ action: 'invoice', period: '2027-01' })
  await taxAction({ action: 'invoice', period: '2027-02' })
  await taxAction({ ...rate, rate: '10' })
  await taxAction({ action: 'billing-tax', rate: '5' })
  await taxAction({ action: 'invoice', period: '2027-03' })
  await taxAction({ action: 'clear-billing-tax' })
  await taxAction({ ...assignment, jurisdiction: '', effectivePeriod: '2027-04' })
  await taxAction({ action: 'invoice', period: '2027-04' })
  const taxLedger = (await (await owner.platform()).json()).invoices.filter(row => row.name === 'Survey workspace')
  assert.deepEqual(taxLedger.sort((a, b) => a.period.localeCompare(b.period)).map(row => [row.period, Number(row.tax), row.jurisdiction]), [
    ['2027-01', 2530, 'ZZ-SITE'], ['2027-02', 0, 'ZZ-SITE'], ['2027-03', 1745, null], ['2027-04', 0, null],
  ])

})

test('typed checklists, independent weighted reinspection, schedule closures and stock transfer', async () => {
  const owner = client()
  const reviewer = client()
  const password = 'third-synthetic-password'
  await owner.send({ action: 'register', name: 'Quality workspace', email: 'quality@example.test', password })
  const create = async (module, fields, by = owner) => (await by.send({ action: 'create', module, ...fields })).id
  const customer = await create('customers', { title: 'Quality customer', contact: 'Example', email: 'example@example.test' })
  const site = await create('sites', { title: 'Quality site', customer, kind: 'Site' })
  const destinationSite = await create('sites', { title: 'Stock site', customer, kind: 'Site' })
  const employee = await create('workforce', { title: 'Quality employee', email: 'cleaner@example.test', team: 'Cleaning', site })
  const checklist = await create('checklists', { title: 'Typed checklist', items: 'Clean floor\nnumber | Temperature\nchoice | Condition | Good | Poor\ntext | Notes' })
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  await create('closures', { title: 'Closed today', site, start: date, end: date })
  await create('schedules', { title: 'Daily service', site, employee, checklist, date, repeat: 'Daily' })
  assert.equal((await owner.send({ action: 'generate' })).count, 13)
  const work = await create('work', { title: 'Typed work', site, employee, checklist, date })
  await owner.send({ action: 'status', id: work, status: 'In progress' })
  await owner.send({ action: 'status', id: work, status: 'Completed', answers: [true, 'abc', 'Good', 'OK'] }, 400)
  await owner.send({ action: 'status', id: work, status: 'Completed', answers: [true, '22.4', 'Good', 'OK'] })
  const template = await create('inspection-templates', { title: 'Quality policy', threshold: '70', criteria: 'Surfaces | 99 | standard\nEmergency exit | 1 | critical' })
  const data = { title: 'Quality assessment', work, template, notes: 'Reviewed in person' }
  const assessment = await create('inspections', { ...data, results: ['pass', 'fail'] })
  const state = async () => (await (await owner.get()).json()).entries
  const records = await state()
  const failed = records.find(row => row.id === assessment)
  const correction = records.find(row => row.kind === 'corrections' && row.data.inspection === assessment)
  assert.equal(failed.data.score, '99')
  assert.equal(failed.status, 'Failed')
  await owner.send({ action: 'status', id: correction.id, status: 'Ready for review' })
  await owner.send({ action: 'status', id: correction.id, status: 'Verified' }, 400)
  await owner.send({ action: 'create', module: 'inspections', ...data, reinspection: correction.id, results: ['pass', 'pass'] }, 400)
  await owner.send({ action: 'provision', role: 'manager', email: 'reviewer@example.test', password })
  await reviewer.send({ action: 'login', email: 'reviewer@example.test', password })
  await create('inspections', { ...data, reinspection: correction.id, results: ['pass', 'pass'] }, reviewer)
  const supply = { title: 'Microfiber cloth', unit: 'each', minimum: '1', sku: 'CLOTH' }
  const from = await create('inventory', { ...supply, site, quantity: '10' })
  const to = await create('inventory', { ...supply, site: destinationSite, quantity: '0' })
  await owner.send({ action: 'transfer-stock', id: from, destination: to, quantity: 15, reason: 'Local supply' }, 400)
  await owner.send({ action: 'transfer-stock', id: from, destination: to, quantity: 3, reason: 'Local supply' })
  const final = await state()
  assert.equal(final.find(row => row.id === correction.id).status, 'Verified')
  assert.equal(final.find(row => row.id === from).data.quantity, '7')
  assert.equal(final.find(row => row.id === to).data.quantity, '3')
  assert.equal(final.filter(row => row.kind === 'stock-movement').length, 2)
})


test('payment webhook checks signatures and settles a matching invoice once', async () => {
  const owner = client()
  const email = 'billing-test@example.test'
  await owner.send({ action: 'register', name: 'Billing test', email, password: 'synthetic-test-password' })
  const { tenant } = await fixture('SELECT tenant FROM accounts WHERE email=?', email)
  await fixture('INSERT INTO invoices(id,tenant,plan,amount_minor,period,issued) VALUES(?,?,?,?,?,?)', 'test-invoice', tenant, 'Starter', 14900, '2026-12', new Date().toISOString())
  await fixture('INSERT INTO checkout_attempts(id,invoice,expires,provider) VALUES(?,?,?,?)', 'test-attempt', 'test-invoice', Math.floor(Date.now() / 1000) + 300, 'cs_test_123')
  const send = (amount, valid) => {
    const body = JSON.stringify({ type: 'checkout.session.completed', data: { object: {
      id: 'cs_test_123', mode: 'payment', currency: 'qar', amount_total: amount, payment_status: 'paid',
      metadata: { siteops_invoice: 'test-invoice', siteops_attempt: 'test-attempt' },
    } } })
    const time = Math.floor(Date.now() / 1000)
    const digest = createHmac('sha256', valid ? 'synthetic-webhook-secret' : 'incorrect-secret').update(time + '.' + body).digest('hex')
    return fetch(base + '/api/payment-webhook', { method: 'POST', body, headers: { 'stripe-signature': 't=' + time + ',v1=' + digest } })
  }
  {
    assert.equal((await send(14900, false)).status, 400)
    assert.equal((await send(14901, true)).status, 200)
    assert.equal((await fixture("SELECT paid FROM invoices WHERE id='test-invoice'")).paid, null)
    assert.equal((await send(14900, true)).status, 200)
    assert.equal((await send(14900, true)).status, 200)
    assert.equal(Number((await fixture("SELECT COUNT(*) AS count FROM audit WHERE entry='test-invoice' AND action='invoice:payment-recorded'")).count), 1)
    const { billing } = await (await owner.get()).json()
    assert.ok(billing.invoices.find(invoice => invoice.id === 'test-invoice').paid)
  }
})

test('site supervisor can review child sites and cannot cross site boundaries', async () => {
  const owner = client()
  const supervisor = client()
  const password = 'synthetic-site-scope-password'
  await owner.send({ action: 'register', name: 'Scoped workspace', email: 'scope-owner@example.test', password })
  const create = async (module, fields) => (await owner.send({ action: 'create', module, ...fields })).id
  const customer = await create('customers', { title: 'Example customer', contact: 'Example', email: 'contact@scope.example.test' })
  const root = await create('sites', { title: 'Assigned site', customer, kind: 'Site' })
  const child = await create('sites', { title: 'Assigned room', customer, kind: 'Room', parent: root })
  const second = await create('sites', { title: 'Second assigned site', customer, kind: 'Site' })
  const other = await create('sites', { title: 'Unassigned site', customer, kind: 'Site' })

  const request = { title: 'Review service', priority: 'Urgent', details: 'Synthetic customer request' }
  const allowed = await create('requests', { ...request, site: child })
  const denied = await create('requests', { ...request, site: other })
  await owner.send({ action: 'provision', role: 'supervisor', scope: [root, second], email: 'site-supervisor@example.test', password })
  await supervisor.send({ action: 'login', email: 'site-supervisor@example.test', password })
  const { entries, user, notifications } = await (await supervisor.get()).json()
  assert.equal(user.role, 'supervisor')
  assert.deepEqual(new Set(entries.map(entry => entry.id)), new Set([root, child, second, allowed]))
  assert.equal(notifications.length, 0)
  const visibleAlert = await create('requests', { ...request, site: child, title: 'Assigned urgent issue' })
  const hiddenAlert = await create('requests', { ...request, site: other, title: 'Unassigned urgent issue' })
  const alerts = (await (await supervisor.get()).json()).notifications.map(item => item.id)
  assert.ok(alerts.includes('request:' + visibleAlert))
  assert.ok(!alerts.includes('request:' + hiddenAlert))
  await supervisor.send({ action: 'status', id: allowed, status: 'In review' })
  await supervisor.send({ action: 'status', id: denied, status: 'In review' }, 404)
  await supervisor.send({ action: 'create', module: 'requests', ...request, site: other }, 404)
  await supervisor.send({ action: 'create', module: 'costs' }, 403)
  assert.equal((await supervisor.get('?csv')).status, 403)
  const report = await supervisor.get('?operational-report=complaints&from=2020-01-01&through=2099-12-31')
  assert.equal(report.status, 200)
  const csv = await report.text()
  assert.match(csv, /Assigned room/)
  assert.doesNotMatch(csv, /Unassigned site/)
  const filters = '?operational-report=complaints&from=2020-01-01&through=2099-12-31'
  const filtered = filters + '&site=' + child + '&customer=' + customer + '&status=In%20review'
  const filteredCsv = await (await supervisor.get(filtered)).text()
  assert.match(filteredCsv, /Review service/)
  assert.doesNotMatch(filteredCsv, /Assigned urgent issue/)
  const preview = await supervisor.get(filtered + '&format=preview')
  assert.equal(preview.status, 200)
  const { values } = await preview.json()
  assert.equal(values.length, 2)
  assert.equal(values[1][0], 'Review service')
  for (const language of ['en', 'ar']) {
    const pdf = await supervisor.get(filtered + '&format=pdf&language=' + language)
    assert.equal(pdf.status, 200)
    assert.equal(pdf.headers.get('content-type'), 'application/pdf')
    assert.equal(pdf.headers.get('cache-control'), 'private, no-store')
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-')
  }
  const bilingual = await supervisor.get(filtered + '&format=bilingual-pdf')
  assert.equal(bilingual.status, 200)
  const bilingualPdf = Buffer.from(await bilingual.arrayBuffer()).toString('latin1')
  assert.equal((bilingualPdf.match(/\/Type\s+\/Page\b/g) ?? []).length, 2)
  assert.equal((await supervisor.get(filters + '&site=' + other + '&format=pdf')).status, 404)
  assert.equal((await supervisor.get(filters + '&site=' + other)).status, 404)
  assert.equal((await supervisor.get(filters + '&customer=' + other)).status, 404)
  assert.equal((await supervisor.get(filters + '&status=Invalid')).status, 400)
  assert.equal((await supervisor.get('?operational-report=attendance&from=2020-01-01&through=2099-12-31')).status, 403)
  assert.equal((await supervisor.get('?operational-report=complaints&from=2026-02-30&through=2099-12-31')).status, 400)
  assert.equal((await supervisor.get('?operational-report=complaints&from=2020-01-01&through=2020-01-02').then(response => response.text())).split('\r\n').length, 1)
  await owner.send({ action: 'status', id: root, status: 'Archived' })
  assert.deepEqual((await (await supervisor.get()).json()).entries.map(row => row.id), [second])
})

test('employee can reopen an encrypted field download offline and sync private photos', async () => {
  const owner = client()
  const password = 'synthetic-offline-password'
  const email = 'field-worker@example.test'
  await owner.send({ action: 'register', name: 'Offline workspace', email: 'field-owner@example.test', password })
  const create = async (module, fields) => (await owner.send({ action: 'create', module, ...fields })).id
  const customer = await create('customers', { title: 'Field customer', contact: 'Test contact', email: 'field-contact@example.test' })
  const site = await create('sites', { title: 'Field location', customer, kind: 'Site' })
  const other = await create('sites', { title: 'Other field location', customer, kind: 'Site' })
  const assigned = client()
  const unassigned = client()
  for (const [account, scope, address] of [[assigned, site, 'field-supervisor@example.test'], [unassigned, other, 'other-field-supervisor@example.test']]) {
    await owner.send({ action: 'provision', role: 'supervisor', scope, email: address, password })
    await account.send({ action: 'login', email: address, password })
  }
  const employee = await create('workforce', { title: 'Assigned employee', email, team: 'Cleaning', site })
  const checklist = await create('checklists', { title: 'Field checklist', items: 'Clean floor\nbefore | Confirm before photo\nafter | Confirm after photo\nchoice | Issue found | Yes | No\nwhen | 4 | Yes | text | Describe the issue' })
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const id = await create('work', { title: 'Offline floor service', site, employee, checklist, date })
  const simple = await create('checklists', { title: 'Simple checklist', items: 'Clean surface' })
  const competing = await create('work', { title: 'Competing offline submission', site, employee, checklist: simple, date })
  await owner.send({ action: 'provision', role: 'employee', scope: employee, email, password })
  assert.equal((await owner.get('?field')).status, 403)
  const photo = await sharp({ create: { width: 5, height: 5, channels: 3, background: '#abcdef' } }).png().toBuffer()
  const largePhoto = await sharp(randomBytes(1200 * 1000 * 3), { raw: { width: 1200, height: 1000, channels: 3 } }).png().toBuffer()
  assert.ok(largePhoto.length > 3_000_000)
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true })
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
    assert.equal((await context.request.post(base + '/api/siteops', { headers: { origin: base }, data: { action: 'login', email, password } })).status(), 200)
    const page = await context.newPage()
    await page.goto(base + '/field')
    const language = page.getByRole('combobox').first()
    await language.selectOption('ar')
    await page.getByRole('heading', { name: 'المهام دون اتصال' }).waitFor()
    assert.equal(await page.locator('html').getAttribute('dir'), 'rtl')
    await language.selectOption('ur')
    await page.getByRole('heading', { name: 'آف لائن تفویض کردہ کام' }).waitFor()
    assert.equal(await page.locator('html').getAttribute('lang'), 'ur')
    assert.equal(await page.locator('html').getAttribute('dir'), 'rtl')
    await language.selectOption('bn')
    await page.getByRole('heading', { name: 'অফলাইন কাজ', exact: true }).waitFor()
    assert.equal(await page.locator('html').getAttribute('lang'), 'bn')
    assert.equal(await page.locator('html').getAttribute('dir'), 'ltr')
    await language.selectOption('ne')
    await page.getByRole('heading', { name: 'अफलाइन कामहरू', exact: true }).waitFor()
    assert.equal(await page.locator('html').getAttribute('lang'), 'ne')
    for (const [locale, heading] of [['ta', 'இணைப்பில்லாப் பணிகள்'], ['si', 'නොබැඳි පැවරුම්'], ['ml', 'ഓഫ്‌ലൈൻ ജോലികൾ']]) {
      await language.selectOption(locale)
      await page.getByRole('heading', { name: heading, exact: true }).waitFor()
      assert.equal(await page.locator('html').getAttribute('lang'), locale)
      assert.equal(await page.locator('html').getAttribute('dir'), 'ltr')
    }
    await language.selectOption('en')

    await page.getByLabel('Offline passphrase').fill(password)
    await page.getByRole('button', { name: 'Download and encrypt' }).click()
    await page.getByText('Offline floor service').waitFor()
    await page.waitForFunction(async () => {
      if (!navigator.serviceWorker.controller) return false
      const cache = await caches.open('siteops-public-shell-v2')
      const scripts = performance.getEntriesByType('resource').filter(entry => entry.name.includes('/_next/static/') && entry.name.includes('.js'))
      return scripts.length > 0 && (await Promise.all(scripts.map(entry => cache.match(entry.name)))).every(Boolean)
    })
    await language.selectOption('hi')
    await page.getByRole('heading', { name: 'ऑफ़लाइन कार्य', exact: true }).waitFor()
    await context.setOffline(true)
    await page.reload()
    await page.getByLabel('ऑफ़लाइन पासफ़्रेज़').fill('wrong-offline-passphrase')
    await page.getByRole('button', { name: 'अनलॉक करें', exact: true }).click()
    await page.getByRole('alert').getByText('ऑफ़लाइन पासफ़्रेज़ गलत है।').waitFor()
    assert.equal(await page.locator('html').getAttribute('lang'), 'hi')
    assert.equal(await page.locator('html').getAttribute('dir'), 'ltr')
    await language.selectOption('en')
    await page.getByLabel('Offline passphrase').fill('wrong-offline-passphrase')
    await page.getByRole('button', { name: 'Unlock', exact: true }).click()
    await page.getByRole('alert').getByText('The offline passphrase is incorrect.').waitFor()
    await page.getByLabel('Offline passphrase').fill(password)
    await page.getByRole('button', { name: 'Unlock', exact: true }).click()
    await page.locator('.field-task').filter({ hasText: 'Competing offline submission' }).getByRole('button', { name: 'Open checklist' }).click()
    await page.getByRole('checkbox').check()
    await page.getByLabel('Before photo', { exact: true }).setInputFiles({ name: 'alternate.png', mimeType: 'image/png', buffer: largePhoto })
    await page.getByRole('button', { name: 'Save completion' }).click()
    await page.getByText('Pending sync').waitFor()
    await owner.send({ action: 'status', id: competing, status: 'In progress' })
    await owner.send({ action: 'status', id: competing, status: 'Completed', answers: [true] })
    await page.locator('.field-task').filter({ hasText: 'Offline floor service' }).getByRole('button', { name: 'Open checklist' }).click()
    for (const checklist of await page.getByRole('checkbox').all()) await checklist.check()
    assert.equal(await page.getByLabel('Describe the issue').count(), 0)
    await page.getByLabel('Issue found').selectOption('Yes')
    await page.getByLabel('Describe the issue').fill('Drain required additional cleaning.')
    await page.getByLabel('Before photo', { exact: true }).setInputFiles({ name: 'before.png', mimeType: 'image/png', buffer: photo })
    await page.getByLabel('After photo', { exact: true }).setInputFiles({ name: 'after.png', mimeType: 'image/png', buffer: photo })
    await page.getByRole('button', { name: 'Save completion' }).click()
    await page.getByText('2 pending submission(s)').waitFor()
    assert.equal((await (await owner.get()).json()).entries.find(row => row.id === id).status, 'Open')
    await context.setOffline(false)
    await page.getByRole('button', { name: 'Sync submissions' }).click()
    await page.getByText('1 completion(s) synced.').waitFor()
    await page.getByRole('heading', { name: 'Submissions needing review' }).waitFor()
    await page.getByText('This work order already has a completion.').waitFor()
    await page.getByRole('button', { name: 'Lock', exact: true }).click()
    await page.getByLabel('Offline passphrase').fill(password)
    await page.getByRole('button', { name: 'Unlock', exact: true }).click()
    await page.getByText('This work order already has a completion.').waitFor()
    await page.getByRole('button', { name: 'Send for supervisor review' }).click()
    await page.getByText('Supplemental evidence sent for supervisor review.').waitFor()
    const scoped = await (await assigned.get()).json()
    const review = scoped.entries.find(row => row.kind === 'field-reviews' && row.data.work === competing)
    assert.equal(review.status, 'Pending')
    assert.ok(scoped.notifications.some(row => row.id === 'field-review:' + review.id))
    assert.equal((await assigned.get('?file=' + review.data.before)).status, 200)
    assert.equal((await unassigned.get('?file=' + review.data.before)).status, 404)
    const decision = { action: 'review-field-evidence', id: review.id, decision: 'Accepted', notes: 'Supplemental site photo verified.' }
    await unassigned.send(decision, 404)
    await assigned.send(decision)
    await assigned.send(decision)
    await assigned.send({ ...decision, decision: 'Dismissed' }, 409)
    const finalEntries = (await (await owner.get()).json()).entries
    assert.equal(finalEntries.find(row => row.id === review.id).status, 'Accepted')
    assert.equal(finalEntries.find(row => row.id === competing).data.before, undefined)
    await page.getByRole('heading', { name: 'Submissions needing review' }).waitFor({ state: 'hidden' })
    const record = (await (await owner.get()).json()).entries.find(row => row.id === id)
    assert.equal(record.status, 'Completed')
    assert.ok(record.data.before && record.data.after)
    assert.equal(JSON.parse(record.data.answers)[4], 'Drain required additional cleaning.')
    assert.equal((await owner.get('?file=' + record.data.after)).status, 200)
    assert.equal((await fetch(base + '/api/siteops?file=' + record.data.after)).status, 401)
  } finally { await browser.close() }
})

test('purchase receipts are idempotent, safety approval is independent, and training requires a passing assessment', async () => {
  const owner = client()
  const reviewer = client()
  const worker = client()
  const password = 'synthetic-resources-password'
  const employeeEmail = 'resource-worker@example.test'
  await owner.send({ action: 'register', name: 'Resource workspace', email: 'resource-owner@example.test', password })
  const create = async (module, fields) => (await owner.send({ action: 'create', module, ...fields })).id
  const customer = await create('customers', { title: 'Resource customer', contact: 'Contact', email: 'resource-contact@example.test' })
  const site = await create('sites', { title: 'Resource location', customer, kind: 'Site' })
  const employee = await create('workforce', { title: 'Resource employee', email: employeeEmail, team: 'Cleaning', site })
  await owner.send({ action: 'provision', role: 'employee', scope: employee, email: employeeEmail, password })
  await owner.send({ action: 'provision', role: 'manager', email: 'resource-reviewer@example.test', password })
  await worker.send({ action: 'login', email: employeeEmail, password })
  await reviewer.send({ action: 'login', email: 'resource-reviewer@example.test', password })
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const supplier = await create('suppliers', { title: 'Example vendor', contact: 'Vendor contact', email: 'vendor@example.test' })
  const stock = await create('inventory', { title: 'Gloves', site, supplier, unit: 'box', quantity: '0', minimum: '2' })
  const order = await create('purchase-orders', { title: 'PO-100', supplier, item: stock, quantity: '10', unitCost: '20.00', date })
  await owner.send({ action: 'status', id: order, status: 'Ordered' })
  const receipt = { action: 'purchase-receipt', id: order, quantity: 4, reference: 'Delivery-1' }
  assert.equal((await owner.send(receipt)).id, (await owner.send(receipt)).id)
  await owner.send({ ...receipt, quantity: 1 }, 409)
  await owner.send({ ...receipt, reference: 'Delivery-2', quantity: 7 }, 400)
  await owner.send({ ...receipt, reference: 'Delivery-2', quantity: 6 })
  const document = await create('safety-documents', { title: 'Spill response', site, date, details: 'Report a spill to the site lead.' })
  const pdf = new FormData()
  pdf.set('action', 'safety-attachment')
  pdf.set('id', document)
  pdf.set('file', new Blob(['%PDF-1.7\n%%EOF'], { type: 'application/pdf' }), 'synthetic.pdf')
  await owner.send(pdf)
  const { data } = (await (await owner.get()).json()).entries.find(row => row.id === document)
  assert.equal((await worker.get('?file=' + data.attachment)).status, 404)
  await owner.send({ action: 'status', id: document, status: 'In review' })
  await owner.send({ action: 'status', id: document, status: 'Active' }, 403)
  await reviewer.send({ action: 'status', id: document, status: 'Active' })
  const attachment = await worker.get('?file=' + data.attachment)
  assert.equal(attachment.status, 200)
  assert.match(attachment.headers.get('content-disposition'), /^attachment;/)
  const { id: revision } = await owner.send({ action: 'revise-safety', id: document, date, details: 'Isolate the affected area and contact the site lead.' })
  assert.equal((await worker.get('?file=' + data.attachment)).status, 200)
  const pending = (await (await worker.get()).json()).entries
  assert.equal(pending.some(row => row.id === revision), false)
  await owner.send({ action: 'status', id: revision, status: 'In review' })
  await reviewer.send({ action: 'status', id: revision, status: 'Active' })
  assert.equal((await worker.get('?file=' + data.attachment)).status, 404)
  const currentSafety = (await (await worker.get()).json()).entries.find(row => row.id === revision)
  assert.equal(currentSafety.data.revision, '2')
  const training = await create('training', { title: 'Safety induction', employee, date, passingScore: '80', renewAfterDays: '365' })
  await owner.send({ action: 'status', id: training, status: 'Completed' }, 400)
  await owner.send({ action: 'assess-training', id: training, score: 70, notes: 'Requires coaching.' })
  await owner.send({ action: 'assess-training', id: training, score: 95, notes: 'Demonstrated procedure.' })
  const final = (await (await owner.get()).json()).entries
  assert.equal(final.find(row => row.id === order).status, 'Received')
  assert.equal(final.find(row => row.id === stock).data.quantity, '10')
  assert.equal(final.find(row => row.id === training).status, 'Completed')
  assert.equal(final.filter(row => row.kind === 'purchase-receipts').length, 2)
})

test('one identity switches only between accepted memberships without inheriting tenant access', async () => {
  const owner = client()
  const worker = client()
  const unrelated = client()
  const password = 'synthetic-multi-workspace-password'
  const email = 'multi-workspace@example.test'
  await worker.send({ action: 'register', name: 'Personal company', email, password })
  await owner.send({ action: 'register', name: 'Second company', email: 'second-company@example.test', password })
  await unrelated.send({ action: 'register', name: 'Third company', email: 'third-company@example.test', password })
  const personal = (await (await worker.get()).json()).user.id
  const other = (await (await unrelated.get()).json()).user.id
  const create = async (module, fields) => (await owner.send({ action: 'create', module, ...fields })).id
  const customer = await create('customers', { title: 'Second company customer', contact: 'Example', email: 'secondary-customer@example.test' })
  const site = await create('sites', { title: 'Second company site', customer, kind: 'Site' })
  const employee = await create('workforce', { title: 'Second company employee', email, team: 'Cleaning', site })
  const { token } = await owner.send({ action: 'invite', role: 'employee', scope: employee, email })
  const pending = (await (await owner.get()).json()).accounts.find(account => account.email === email)
  assert.equal(pending.pending, 1)
  await worker.send({ action: 'switch-workspace', id: pending.id }, 404)
  await worker.send({ action: 'redeem-link', token, purpose: 'invite' })
  await worker.send({ action: 'redeem-link', token, purpose: 'invite' }, 400)
  await worker.send({ action: 'switch-workspace', id: other }, 404)
  await worker.send({ action: 'switch-workspace', id: pending.id, expectedWorkspace: personal })
  const joined = await (await worker.get()).json()
  assert.equal(joined.user.email, email)
  assert.equal(joined.user.role, 'employee')
  assert.equal(joined.workspaces.length, 2)
  assert.ok(!joined.entries.some(row => row.id === customer))
  await worker.send({ action: 'create', module: 'customers', expectedWorkspace: personal }, 409)
  await owner.send({ action: 'revoke', id: pending.id })
  assert.equal((await worker.get()).status, 401)
  await worker.send({ action: 'login', email, password })
  assert.equal((await (await worker.get()).json()).user.id, personal)
  await worker.send({ action: 'create-workspace', name: 'New company', expectedWorkspace: personal })
  const created = await (await worker.get()).json()
  assert.equal(created.user.name, 'New company')
  assert.equal(created.user.role, 'owner')
  assert.equal(created.workspaces.length, 2)
})

test('operations intelligence is tenant-scoped and works with no external provider', async () => {
  const workspace = client()
  const password = 'synthetic-operations-intelligence'
  await workspace.send({ action: 'register', name: 'Analysis workspace', email: 'analysis-owner@example.test', password })
  const customer = (await workspace.send({ action: 'create', module: 'customers', title: 'Analysis customer', contact: 'Test contact', email: 'analysis-contact@example.test' })).id
  const site = (await workspace.send({ action: 'create', module: 'sites', title: 'Analysis site', kind: 'Site', customer })).id
  const { id: gloves } = await workspace.send({ action: 'create', module: 'inventory', title: 'Gloves', unit: 'box', quantity: '1', minimum: '5', site })
  const { insight } = await workspace.send({ action: 'insight', mode: 'supplies' })
  assert.equal(insight.generated, false)
  assert.equal(insight.matching, 1)
  assert.equal(insight.sites[0].location, 'Analysis site')
  assert.equal(insight.sites[0].lowStock, 1)

  const forecast = async () => (await workspace.send({ action: 'insight', mode: 'supply-forecast', polish: true })).insight
  assert.equal((await forecast()).supply.supplies[0].forecast, null)
  await workspace.send({ action: 'stock', id: gloves, amount: -1, reason: 'Used on shift', movement: 'consumption' })
  const stockMovement = (await (await workspace.get()).json()).entries.find(row => row.kind === 'stock-movement' && row.data.item === gloves)
  await fixture('UPDATE entries SET created=? WHERE id=? RETURNING id', new Date(Date.now() - 86_400_000).toISOString(), stockMovement.id)
  await workspace.send({ action: 'stock', id: gloves, amount: 2, reason: 'Stock count correction' })
  const { id: supplier } = await workspace.send({ action: 'create', module: 'suppliers', title: 'Analysis supplier', contact: 'Contact', email: 'analysis-supply@example.test' })
  const { id: order } = await workspace.send({ action: 'create', module: 'purchase-orders', title: 'Analysis PO', supplier, item: gloves, quantity: '2', unitCost: '1.00', date: (await forecast()).asOf })
  assert.equal((await forecast()).supply.supplies[0].onOrder, 0)
  await workspace.send({ action: 'status', id: order, status: 'Ordered' })
  const result = await forecast()
  assert.equal(result.generated, false)
  assert.deepEqual(result.supply.supplies[0], {
    id: gloves, item: 'Gloves', site: 'Analysis site', unit: 'box',
    onHand: 2, minimum: 5, onOrder: 2, forecast: 1, additional: 2,
  })
  await workspace.send({ action: 'insight', mode: '__proto__' }, 400)
  const other = client()
  await other.send({ action: 'register', name: 'Unrelated analysis workspace', email: 'other-analysis@example.test', password })
  assert.equal((await other.send({ action: 'insight', mode: 'supplies' })).insight.matching, 0)
  assert.deepEqual((await other.send({ action: 'insight', mode: 'supply-forecast' })).insight.supply.supplies, [])
})

test('contract SLA snapshots responses, exceptions and quality without exposing them to customers', async () => {
  const owner = client()
  const customerUser = client()
  const password = 'synthetic-contract-sla-password'
  await owner.send({ action: 'register', name: 'SLA workspace', email: 'sla-owner@example.test', password })
  const create = async (module, fields) => (await owner.send({ action: 'create', module, ...fields })).id
  const customer = await create('customers', { title: 'SLA customer', contact: 'Example', email: 'sla-contact@example.test' })
  const root = await create('sites', { title: 'Contract site', customer, kind: 'Site' })
  const child = await create('sites', { title: 'Contract room', customer, kind: 'Room', parent: root })
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const hours = { title: 'Ramadan service hours', site: root, start: date, end: date, opens: '09:00', closes: '14:00', weekdays: '1,2,3,4,7' }
  const seasonal = await create('seasonal-hours', hours)
  assert.ok(seasonal)
  await owner.send({ action: 'create', module: 'seasonal-hours', ...hours, closes: '09:30' }, 400)
  const contract = await create('contracts', { title: 'Service agreement', site: root, start: date, end: date, target: '98', qualityTarget: '95', responseMinutes: '30', correctionMinutes: '60', urgentCorrectionMinutes: '20', amount: '1000.00', scope: 'Cleaning' })
  await owner.send({ action: 'status', id: contract, status: 'Active' })
  const request = await create('requests', { title: 'Contract request', site: child, priority: 'Urgent', details: 'Follow up with the customer.' })
  await owner.send({ action: 'status', id: request, status: 'In review' })
  await owner.send({ action: 'sla-exception', id: request, reason: 'Customer confirmed alternate response period.' })
  await owner.send({ action: 'sla-exception', id: request, reason: 'Attempted replacement.' }, 400)
  await owner.send({ action: 'provision', role: 'customer', scope: customer, email: 'sla-customer-user@example.test', password })
  await customerUser.send({ action: 'login', email: 'sla-customer-user@example.test', password })
  const viewed = (await (await customerUser.get()).json()).entries.find(row => row.id === request)
  assert.equal(viewed.data.slaException, undefined)
  assert.equal(viewed.data.slaContract, undefined)
  const saved = (await (await owner.get()).json()).entries.find(row => row.id === request)
  assert.equal(saved.data.slaContract, contract)
  assert.ok(saved.data.slaCompletedAt < saved.data.slaDueAt)
  assert.match(saved.data.slaException, /alternate/)
  const deadlineDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(saved.data.slaDueAt))
  const { id: report } = await owner.send({ action: 'publish-report', site: child, start: deadlineDate, end: deadlineDate })
  const summary = (await (await customerUser.get()).json()).entries.find(row => row.id === report)
  assert.equal(summary.data.slaExceptions, '1')
  assert.equal(summary.data.slaMissed, '0')
  assert.equal(summary.data.slaContract, undefined)
  assert.equal((await customerUser.get('?operational-report=sla&from=2020-01-01&through=2099-12-31')).status, 403)
  const exportResponse = await owner.get('?operational-report=sla&from=' + deadlineDate + '&through=' + deadlineDate)
  assert.match(await exportResponse.text(), /"Contract request".*"Exception"/)
})

test('Vercel scheduler requires its secret and can run scheduled jobs', { skip: !process.env.SITEOPS_TEST_POSTGRES_URL }, async () => {
  const owner = client()
  await owner.send({ action: 'register', name: 'Scheduled renewals', email: 'renewal-owner@example.test', password: 'synthetic-renewal-password' })
  const create = async (module, fields) => (await owner.send({ action: 'create', module, ...fields })).id
  const customer = await create('customers', { title: 'Renewal customer', contact: 'Example', email: 'renewal-contact@example.test' })
  const site = await create('sites', { title: 'Renewal site', customer, kind: 'Site' })
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric', month: '2-digit', day: '2-digit' })
  const date = formatter.format(new Date())
  const contract = await create('contracts', { title: 'Scheduled renewal', site, start: date, end: date, target: '98', amount: '1000.00', scope: 'Cleaning', renewalDays: '30', responseMinutes: '30', slaSupervisorMinutes: '0', slaManagementMinutes: '60', slaEscalationMinutes: '120' })
  await owner.send({ action: 'status', id: contract, status: 'Active' })
  const contracts = async () => (await (await owner.get()).json()).entries.filter(row => row.data.previous === contract)
  const child = await create('sites', { title: 'Renewal room', customer, kind: 'Room', parent: site })
  const other = await create('sites', { title: 'Unassigned site', customer, kind: 'Site' })
  const yesterday = formatter.format(Date.now() - 86400000)
  const autoContract = await create('contracts', { title: 'Automatic activation', site: other, start: yesterday, end: date, target: '98', amount: '1000.00', scope: 'Cleaning', renewalDays: '30', renewalNoticeDays: '0', renewalActivation: 'Activate on effective date' })
  await owner.send({ action: 'status', id: autoContract, status: 'Active' })
  const allContracts = async () => (await (await owner.get()).json()).entries.filter(row => row.kind === 'contracts')
  const supervisor = client()
  const excluded = client()
  const password = 'synthetic-renewal-password'
  for (const [account, scope, email] of [[supervisor, site, 'renewal-supervisor@example.test'], [excluded, other, 'renewal-excluded@example.test']]) {
    await owner.send({ action: 'provision', role: 'supervisor', scope, email, password })
    await account.send({ action: 'login', email, password })
  }
  const inventoryManager = client()
  await owner.send({ action: 'provision', role: 'inventory-manager', email: 'renewals-stock@example.test', password })
  await inventoryManager.send({ action: 'login', email: 'renewals-stock@example.test', password })
  const stock = await create('inventory', { title: 'Low stock example', site, quantity: '1', minimum: '2', unit: 'litres' })
  const equipment = await create('assets', { title: 'Due equipment example', site, serial: 'equipment-test', date })
  const request = await create('requests', { title: 'Escalation test request', site: child, priority: 'Urgent', details: 'Check delayed routing.' })
  const scheduled = (await (await owner.get()).json()).entries.find(row => row.id === request).data
  assert.equal(scheduled.slaSupervisorAt, scheduled.slaDueAt)
  assert.equal(Date.parse(scheduled.slaManagementAt) - Date.parse(scheduled.slaDueAt), 60 * 60000)
  const overdue = new Date(Date.now() - 60000).toISOString()
  await fixture('UPDATE entries SET data=? WHERE id=? RETURNING id', JSON.stringify({ ...scheduled, slaDueAt: overdue, slaSupervisorAt: overdue }), request)

  const billingTenant = await fixture("SELECT id FROM tenants WHERE name='Scheduled renewals'")
  await fixture("UPDATE subscriptions SET plan='Professional',trial_end=NULL WHERE tenant=? RETURNING tenant", billingTenant.id)
  await fixture('INSERT INTO recurring_billing VALUES(?,1) RETURNING tenant', billingTenant.id)
  await fixture('INSERT INTO billing_tax_rules VALUES(?,200) RETURNING tenant', billingTenant.id)
  await fixture('INSERT INTO billing_tax_schedule VALUES(?,?,725) RETURNING tenant', billingTenant.id, date.slice(0, 7))
  const followingMonth = new Date(date.slice(0, 7) + '-01T00:00:00Z')
  followingMonth.setUTCMonth(followingMonth.getUTCMonth() + 1)
  await fixture('INSERT INTO billing_tax_schedule VALUES(?,?,0) RETURNING tenant', billingTenant.id, followingMonth.toISOString().slice(0, 7))
  assert.equal((await fetch(base + '/api/cron')).status, 401)
  const response = await fetch(base + '/api/cron', { headers: { Authorization: 'Bearer test-cron-secret' } })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true })
  const renewal = await fixture("SELECT id,status FROM entries WHERE kind='training' AND title='Safety induction' AND status='Assigned'")
  assert.ok(renewal)
  assert.equal((await fetch(base + '/api/cron', { headers: { Authorization: 'Bearer test-cron-secret' } })).status, 200)
  assert.equal(Number((await fixture("SELECT COUNT(*) AS count FROM entries WHERE kind='training' AND title='Safety induction'")).count), 2)
  const stockAlerts = (await (await inventoryManager.get()).json()).notifications.map(item => item.id)
  assert.equal(stockAlerts.filter(key => key === 'inventory-low:' + stock + ':' + date).length, 1)
  assert.equal(stockAlerts.filter(key => key === 'asset-service:' + equipment + ':' + date).length, 1)
  assert.ok(!stockAlerts.includes('request:' + request))
  const [proposal] = await contracts()
  assert.equal((await contracts()).length, 1)
  assert.equal(proposal.status, 'Draft')
  assert.equal(proposal.data.start, formatter.format(Date.now() + 86400000))
  assert.equal(proposal.data.end, formatter.format(Date.now() + 30 * 86400000))
  const scheduledContracts = await allContracts()
  const parent = scheduledContracts.find(row => row.id === autoContract)
  const autoDraft = scheduledContracts.find(row => row.data.previous === autoContract)
  assert.equal(autoDraft.status, 'Draft')
  await fixture('UPDATE entries SET data=? WHERE id=? RETURNING id', JSON.stringify({ ...parent.data, end: yesterday }), parent.id)
  await fixture('UPDATE entries SET data=? WHERE id=? RETURNING id', JSON.stringify({ ...autoDraft.data, start: date }), autoDraft.id)
  await owner.send({ action: 'status', id: proposal.id, status: 'Cancelled' })
  await owner.send({ action: 'status', id: proposal.id, status: 'Active' }, 400)
  assert.equal((await fetch(base + '/api/cron', { headers: { Authorization: 'Bearer test-cron-secret' } })).status, 200)
  const invoice = await fixture('SELECT COUNT(*) AS count, MAX(amount_minor) AS amount FROM invoices WHERE tenant=? AND period=?', billingTenant.id, date.slice(0, 7))
  assert.equal(Number(invoice.count), 1)
  assert.equal(Number(invoice.amount), 37430)
  const tax = await fixture('SELECT x.net_minor,x.tax_minor,x.rate_basis_points FROM invoice_tax x JOIN invoices i ON i.id=x.invoice WHERE i.tenant=?', billingTenant.id)
  assert.deepEqual([Number(tax.net_minor), Number(tax.tax_minor), Number(tax.rate_basis_points)], [34900, 2530, 725])
  await fixture('UPDATE billing_tax_schedule SET rate_basis_points=1000 WHERE tenant=? AND effective_period=? RETURNING tenant', billingTenant.id, date.slice(0, 7))
  await fetch(base + '/api/cron', { headers: { Authorization: 'Bearer test-cron-secret' } })
  const unchanged = await fixture('SELECT amount_minor FROM invoices WHERE tenant=? AND period=?', billingTenant.id, date.slice(0, 7))
  assert.equal(Number(unchanged.amount_minor), 37430)
  assert.deepEqual((await contracts()).map(row => row.status), ['Cancelled'])
  assert.equal((await allContracts()).find(row => row.id === autoDraft.id).status, 'Active')
  const notices = async account => (await (await account.get()).json()).notifications.filter(item => item.id.startsWith('sla-') && item.id.endsWith(request))
  assert.deepEqual((await notices(supervisor)).map(item => item.id), ['sla-site-supervisor:' + request])
  assert.equal((await notices(excluded)).length, 0)
  assert.equal((await notices(owner)).length, 0)



})


test('conditional checklist submissions reject answers for hidden fields', async () => {
  const owner = client()
  await owner.send({ action: 'register', name: 'Conditional workflow', email: 'conditional-owner@example.test', password: 'synthetic-conditional-password' })
  const create = async (module, fields) => (await owner.send({ action: 'create', module, ...fields })).id
  const candidate = { title: 'Invalid template', items: 'when | 2 | Yes | text | Notes\nchoice | Issues | Yes | No' }
  await owner.send({ action: 'create', module: 'checklists', ...candidate }, 400)
  const customer = await create('customers', { title: 'Conditional customer', contact: 'Example', email: 'conditional-contact@example.test' })
  const site = await create('sites', { title: 'Conditional site', customer, kind: 'Site' })
  const employee = await create('workforce', { title: 'Conditional worker', email: 'conditional-worker@example.test', team: 'Cleaning', site })
  const checklist = await create('checklists', { title: 'Conditional checklist', items: 'choice | Issues | Yes | No\nwhen | 1 | Yes | text | Notes' })
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const id = await create('work', { title: 'Conditional example', site, employee, checklist, date })
  await owner.send({ action: 'status', id, status: 'In progress' })
  await owner.send({ action: 'status', id, status: 'Completed', answers: ['No', 'Hidden response'] }, 400)
  await owner.send({ action: 'status', id, status: 'Completed', answers: ['Yes', null] }, 400)
  await owner.send({ action: 'status', id, status: 'Completed', answers: ['No', null] })
})

test('delegated workspace roles enforce distinct read and write permissions', async () => {
  const owner = client()
  const finance = client()
  const inventory = client()
  const quality = client()
  const auditor = client()
  const password = 'synthetic-delegated-password'
  await owner.send({ action: 'register', name: 'Delegated access', email: 'delegated-owner@example.test', password })
  const create = async (module, fields, user = owner) => (await user.send({ action: 'create', module, ...fields })).id
  const customer = await create('customers', { title: 'Authorization customer', contact: 'Private contact', email: 'private@example.test' })
  const site = await create('sites', { title: 'Authorization site', customer, kind: 'Site' })
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const contract = await create('contracts', { title: 'Finance contract', site, start: date, end: date, target: '98', amount: '1000.00', scope: 'Cleaning' })
  const supply = await create('inventory', { title: 'Restricted supply', site, unit: 'box', quantity: '10', minimum: '2' })
  const worker = await create('workforce', { title: 'Quality worker', site, email: 'private-employee@example.test', team: 'Quality' })
  const checklist = await create('checklists', { title: 'Quality checklist', items: 'Clean surfaces' })
  const work = await create('work', { title: 'Quality work order', site, employee: worker, checklist, date })
  await owner.send({ action: 'status', id: work, status: 'In progress' })
  await owner.send({ action: 'status', id: work, status: 'Completed', answers: [true] })
  for (const [role, account] of [['finance-officer', finance], ['inventory-manager', inventory], ['quality-officer', quality], ['auditor', auditor]]) {
    const email = role + '@delegated.example.test'
    await owner.send({ action: 'provision', role, email, password })
    await account.send({ action: 'login', email, password })
    const view = await (await account.get()).json()
    assert.equal(view.user.role, role)
    assert.equal(view.workspaces[0].role, role)
    assert.equal(view.entries.some(row => row.id === customer), false)
    assert.equal(view.entries.some(row => row.id === contract), role === 'finance-officer')
  }
  const cost = await create('costs', { title: 'Finance entry', contract, date, amount: '5.00' }, finance)
  assert.ok(cost)
  const contribution = await finance.get('?contract-report=contribution&month=' + date.slice(0, 7))
  assert.equal(contribution.status, 200)
  assert.match(await contribution.text(), /Estimated contribution/)
  assert.equal((await finance.get('?contract-report=contribution&month=2026-13')).status, 400)
  assert.equal((await auditor.get('?contract-report=renewals')).status, 403)
  assert.equal((await finance.get('?contract-report=renewals')).status, 200)
  await finance.send({ action: 'stock', id: supply, amount: 1, reason: 'Invalid access' }, 403)
  await inventory.send({ action: 'stock', id: supply, amount: 3, reason: 'Stock received' })
  await inventory.send({ action: 'stock', id: supply, amount: 1, reason: 'Invalid consumption', movement: 'consumption' }, 400)
  await inventory.send({ action: 'stock', id: supply, amount: -2, reason: '=Shift usage', movement: 'consumption' })
  const usage = await inventory.get('?operational-report=consumption&from=2020-01-01&through=2099-12-31')
  const usageCsv = await usage.text()
  assert.match(usageCsv, /Restricted supply.*2,"'=Shift usage"/)
  assert.doesNotMatch(usageCsv, /Stock received/)
  await inventory.send({ action: 'create', module: 'costs', title: 'Unauthorized' }, 403)
  const inspection = await create('inspections', { title: 'Quality review', work, score: '99', critical: 'No', notes: 'Passed' }, quality)
  const review = await (await quality.get()).json()
  assert.equal(review.entries.find(row => row.id === worker).data.email, undefined)
  assert.ok(review.entries.some(row => row.id === inspection))
  await quality.send({ action: 'status', id: work, status: 'Completed' }, 403)
  await auditor.send({ action: 'status', id: work, status: 'Completed' }, 403)
  const audit = await (await auditor.get()).json()
  assert.ok(audit.events.some(row => row.action === 'create:inspections'))
  assert.equal(audit.entries.some(row => row.id === supply), false)
})

test('Qatar SLA deadlines skip closed dates and non-working hours', async () => {
  const { serviceDeadline } = await import('../lib/service-hours.ts')
  const hours = { opens: '08:00', closes: '17:00', weekdays: '1,2,3,4,7', closures: [{ start: '2026-12-06', end: '2026-12-06' }] }
  assert.equal(serviceDeadline(Date.parse('2026-12-04T07:00:00Z'), 120, hours), '2026-12-07T07:00:00.000Z')
  assert.equal(serviceDeadline(Date.parse('2026-12-07T13:30:00Z'), 60, hours), '2026-12-08T05:30:00.000Z')
  assert.equal(serviceDeadline(Date.parse('2026-12-04T07:00:00Z'), 120), '2026-12-04T09:00:00.000Z')
  const seasonal = { start: '2026-12-07', end: '2026-12-07', opens: '10:00', closes: '15:00', weekdays: '1' }
  const seasonalHours = { ...hours, seasonal: [seasonal] }
  assert.equal(serviceDeadline(Date.parse('2026-12-07T06:00:00Z'), 120, seasonalHours), '2026-12-07T09:00:00.000Z')
  assert.equal(serviceDeadline(Date.parse('2026-12-07T11:00:00Z'), 120, seasonalHours), '2026-12-08T06:00:00.000Z')
  assert.equal(serviceDeadline(Date.parse('2026-12-07T06:00:00Z'), 120, { ...seasonalHours, closures: [seasonal] }), '2026-12-08T07:00:00.000Z')
})

test('multi-line purchase receipts and matched supplier invoices preserve quantities and totals', async () => {
  const owner = client()
  const finance = client()
  const password = 'synthetic-multiline-purchase'
  await owner.send({ action: 'register', name: 'Multi-line procurement', email: 'multiline-owner@example.test', password })
  await owner.send({ action: 'provision', role: 'finance-officer', email: 'multiline-finance@example.test', password })
  await finance.send({ action: 'login', email: 'multiline-finance@example.test', password })
  const create = async (module, fields) => (await owner.send({ action: 'create', module, ...fields })).id
  const customer = await create('customers', { title: 'Purchase customer', contact: 'Contact', email: 'multiline-contact@example.test' })
  const site = await create('sites', { title: 'Stock room', customer, kind: 'Site' })
  const supplier = await create('suppliers', { title: 'Vendor', contact: 'Vendor contact', email: 'multiline-vendor@example.test' })
  const first = await create('inventory', { title: 'Gloves', site, supplier, unit: 'box', quantity: '0', minimum: '0' })
  const second = await create('inventory', { title: 'Soap', site, supplier, unit: 'bottle', quantity: '0', minimum: '0' })
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const order = await create('purchase-orders', { title: 'PO-MULTI', supplier, item: first, quantity: '4', unitCost: '2.25', date, lines: [{ item: second, quantity: '10', unitCost: '3.10' }] })
  await owner.send({ action: 'status', id: order, status: 'Ordered' })
  const goods = [{ item: first, quantity: 4 }, { item: second, quantity: 6 }]
  const receipt = { action: 'purchase-receipt', id: order, reference: 'Delivery #1', lines: goods }
  const received = await owner.send(receipt)
  assert.equal((await owner.send({ ...receipt, lines: [...goods].reverse() })).id, received.id)
  await owner.send({ ...receipt, reference: 'Delivery #2', lines: [{ item: second, quantity: 5 }] }, 400)
  const invoice = { action: 'supplier-invoice', id: order, reference: 'INV-001', date, amount: '27.60', lines: goods }
  await finance.send({ ...invoice, amount: '27.61' }, 400)
  const matched = await finance.send(invoice)
  assert.equal((await finance.send(invoice)).id, matched.id)
  const contract = await create('contracts', { title: 'Allocation contract', site, start: date, end: date, target: '90', amount: '1000.00', scope: 'Cleaning' })
  await owner.send({ action: 'status', id: contract, status: 'Active' })
  const allocation = { action: 'create', module: 'costs', title: 'Invoice allocation', contract, supplierInvoice: matched.id, date, category: 'Materials', amount: '20.00' }
  const assigned = await finance.send(allocation)
  assert.equal((await finance.send(allocation)).id, assigned.id)
  await finance.send({ ...allocation, amount: '19.00' }, 409)
  await finance.send({ ...allocation, title: 'Excess allocation', amount: '7.61' }, 409)
  const allocationPath = '?contract-report=supplier-allocations&month=' + date.slice(0, 7)
  const allocationValues = async () => (await (await finance.get(allocationPath)).text()).split('\r\n')[1].split(',').slice(3).map(Number)
  assert.deepEqual(await allocationValues(), [27.6, 0, 27.6, 20, 7.6, 0])

  await finance.send({ ...invoice, reference: 'INV-002' }, 400)
  await finance.send({ action: 'supplier-invoice-paid', id: matched.id, reference: 'bank-verified-001' })
  await finance.send({ action: 'supplier-invoice-paid', id: matched.id, reference: 'different-reference' }, 409)
  const returnStock = { action: 'purchase-return', id: received.id, reference: 'RET-001', reason: 'Damaged stock', lines: [{ item: second, quantity: 2 }] }
  await owner.send(returnStock, 400)
  const balance = await owner.send({ ...receipt, reference: 'Delivery #2', lines: [{ item: second, quantity: 4 }] })
  const returnBalance = { ...returnStock, id: balance.id }
  const returned = await owner.send(returnBalance)
  assert.equal((await owner.send(returnBalance)).id, returned.id)
  await owner.send({ ...returnBalance, reference: 'RET-002', lines: [{ item: second, quantity: 3 }] }, 400)
  const reopened = (await (await owner.get()).json()).entries
  assert.equal(reopened.find(row => row.id === second).data.quantity, '8')
  assert.equal(reopened.find(row => row.id === order).status, 'Partially received')
  await finance.send({ ...invoice, reference: 'INV-002', amount: '12.40', lines: [{ item: second, quantity: 4 }] }, 400)
  await owner.send({ ...receipt, reference: 'Replacement delivery', lines: [{ item: second, quantity: 2 }] })
  const state = (await (await owner.get()).json()).entries
  assert.equal(state.find(row => row.id === first).data.quantity, '4')
  assert.equal(state.find(row => row.id === second).data.quantity, '10')
  assert.equal(state.find(row => row.id === order).status, 'Received')
  assert.equal(state.find(row => row.id === matched.id).status, 'Paid')
  assert.equal(state.find(row => row.id === matched.id).data.amountMinor, '2760')
  const creditedReturn = {
    ...returnStock, reference: 'RET-CREDITED', invoice: matched.id, creditReference: 'CN-001',
    lines: [{ item: first, quantity: 4 }],
  }
  await finance.send(creditedReturn, 403)
  const credit = await owner.send(creditedReturn)
  assert.deepEqual(await allocationValues(), [27.6, 9, 18.6, 20, 0, 1.4])
  const voidAllocation = { action: 'void-invoice-allocation', id: assigned.id, reason: 'Supplier issued a credit' }
  await finance.send(voidAllocation)
  await finance.send(voidAllocation)
  await finance.send({ ...voidAllocation, reason: 'Different reason' }, 409)
  assert.deepEqual(await allocationValues(), [27.6, 9, 18.6, 0, 18.6, 0])
  await finance.send({ ...allocation, title: 'Corrected allocation', amount: '18.60' })
  assert.deepEqual(await allocationValues(), [27.6, 9, 18.6, 18.6, 0, 0])
  assert.equal((await owner.send(creditedReturn)).id, credit.id)
  await owner.send({ ...creditedReturn, reference: 'RET-DUPLICATE' }, 409)
  const creditState = (await (await owner.get()).json()).entries
  assert.equal(creditState.find(row => row.id === credit.id).data.creditMinor, '900')
  assert.equal(creditState.find(row => row.id === first).data.quantity, '0')
  assert.equal(creditState.find(row => row.id === matched.id).status, 'Paid')
  const refund = { action: 'supplier-refund', id: matched.id, reference: 'REFUND-01', date, amount: '4.50' }
  await finance.send({ ...refund, amount: '9.01' }, 400)
  await finance.send(refund)
  await finance.send({ ...refund, reference: 'refund-01' })
  await finance.send({ ...refund, amount: '4.51' }, 409)
  await finance.send({ ...refund, reference: 'REFUND-02' })
  await finance.send({ ...refund, reference: 'REFUND-03', amount: '0.01' }, 400)
  const refundedInvoice = (await (await finance.get()).json()).entries.find(row => row.id === matched.id)
  assert.equal(refundedInvoice.data.paymentReference, 'bank-verified-001')
  assert.deepEqual(JSON.parse(refundedInvoice.data.refunds).map(item => item.amountMinor), [450, 450])
  const replacement = { ...invoice, reference: 'INV-REPLACEMENT', amount: '9.00', lines: creditedReturn.lines }
  await finance.send(replacement, 400)
  const replacementReceipt = await owner.send({ ...receipt, reference: 'Credit replacement delivery', lines: creditedReturn.lines })
  const replaced = await finance.send(replacement)
  assert.ok(replaced.id)
  await finance.send({ ...replacement, reference: 'INV-EXCESS' }, 400)
  await owner.send({ ...creditedReturn, id: replacementReceipt.id, invoice: replaced.id, reference: 'RET-REPLACEMENT', creditReference: 'CN-002' })
  const creditedInvoice = (await (await owner.get()).json()).entries.find(row => row.id === replaced.id)
  assert.equal(creditedInvoice.status, 'Credited')
  await finance.send({ action: 'supplier-invoice-paid', id: replaced.id, reference: 'no-balance' }, 400)
})

test('team leaders can reassign open work only within their own team', async () => {
  const owner = client()
  const leader = client()
  const password = 'synthetic-team-leader'
  await owner.send({ action: 'register', name: 'Team workspace', email: 'team-owner@example.test', password })
  const create = async (module, fields) => (await owner.send({ action: 'create', module, ...fields })).id
  const customer = await create('customers', { title: 'Team customer', contact: 'Example', email: 'team-contact@example.test' })
  const site = await create('sites', { title: 'Team site', customer, kind: 'Site' })
  const makeWorker = (title, team) => create('workforce', { title, team, site, email: title.toLowerCase() + '@team.example.test' })
  const original = await makeWorker('Original', 'Morning')
  const replacement = await makeWorker('Replacement', 'Morning')
  const outside = await makeWorker('Outside', 'Evening')
  const checklist = await create('checklists', { title: 'Team checklist', items: 'Complete routine' })
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const work = await create('work', { title: 'Morning work', site, employee: original, checklist, date })
  const otherWork = await create('work', { title: 'Evening work', site, employee: outside, checklist, date })
  const email = 'leader@example.test'
  await owner.send({ action: 'provision', role: 'team-leader', scope: 'Morning', email, password })
  await leader.send({ action: 'login', email, password })
  const view = await (await leader.get()).json()
  assert.equal(view.user.role, 'team-leader')
  assert.equal(view.entries.some(row => row.id === otherWork || row.id === outside), false)
  await leader.send({ action: 'assign-work', id: work, employee: outside }, 404)
  await leader.send({ action: 'status', id: work, status: 'In progress' }, 403)
  await leader.send({ action: 'assign-work', id: work, employee: replacement })
  assert.equal((await (await owner.get()).json()).entries.find(row => row.id === work).data.employee, replacement)
  await owner.send({ action: 'status', id: work, status: 'In progress' })
  await leader.send({ action: 'assign-work', id: work, employee: original }, 400)
})


test('contract amendments preserve recorded SLA terms and apply to new requests', async () => {
  const owner = client()
  await owner.send({ action: 'register', name: 'Contract amendments', email: 'amendment-owner@example.test', password: 'synthetic-amendment-password' })
  const create = async (module, fields) => (await owner.send({ action: 'create', module, ...fields })).id
  const customer = await create('customers', { title: 'Contract customer', contact: 'Example', email: 'amendment-contact@example.test' })
  const site = await create('sites', { title: 'Contract site', customer, kind: 'Site' })
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric', month: '2-digit', day: '2-digit' })
  const today = formatter.format(new Date())
  const contract = await create('contracts', {
    title: 'Service agreement', site, start: formatter.format(Date.now() - 86400000), end: formatter.format(Date.now() + 86400000),
    target: '98', responseMinutes: '30', amount: '1000.00', scope: 'Cleaning',
  })
  const attachment = new FormData()
  attachment.set('action', 'contract-attachment')
  attachment.set('id', contract)
  attachment.set('file', new Blob(['%PDF-1.7\n%%EOF'], { type: 'application/pdf' }), 'service-agreement.pdf')
  await owner.send(attachment)
  const { data: initial } = (await (await owner.get()).json()).entries.find(row => row.id === contract)
  const document = await owner.get('?file=' + initial.attachment)
  assert.equal(document.status, 200)
  assert.equal(document.headers.get('content-disposition'), 'attachment; filename="service-agreement.pdf"')
  assert.equal((await fetch(base + '/api/siteops?file=' + initial.attachment)).status, 401)
  await owner.send({ action: 'status', id: contract, status: 'Active' })
  await owner.send(attachment, 400)
  const request = fields => create('requests', { site, priority: 'Urgent', details: 'Follow up with the customer.', ...fields })
  const original = await request({ title: 'Original request' })
  const amendment = { action: 'amend-contract', id: contract, start: today, reason: 'Extended response window', responseMinutes: '90' }
  const cancelled = await owner.send(amendment)
  await owner.send({ action: 'status', id: contract, status: 'Expired' }, 400)
  await owner.send({ action: 'status', id: cancelled.id, status: 'Cancelled' })
  const version = await owner.send(amendment)
  await owner.send({ action: 'status', id: version.id, status: 'Active' })
  const latest = await request({ title: 'New request' })
  const rows = (await (await owner.get()).json()).entries
  assert.equal(rows.find(row => row.id === contract).data.supersededFrom, today)
  assert.equal(rows.find(row => row.id === version.id).data.version, '2')
  assert.equal(rows.find(row => row.id === version.id).data.attachment, undefined)
  assert.equal(rows.find(row => row.id === original).data.slaContract, contract)
  assert.equal(rows.find(row => row.id === latest).data.slaContract, version.id)
})

test('bulk training is atomic and does not duplicate a retried assignment', async () => {
  const owner = client()
  await owner.send({ action: 'register', name: 'Training batch', email: 'batch-owner@example.test', password: 'synthetic-batch-password' })
  const create = async (module, fields) => (await owner.send({ action: 'create', module, ...fields })).id
  const customer = await create('customers', { title: 'Training customer', contact: 'Example', email: 'batch-contact@example.test' })
  const site = await create('sites', { title: 'Training site', customer, kind: 'Site' })
  const makeWorker = title => create('workforce', { title, team: 'Cleaning', site, email: title.toLowerCase() + '@batch.example.test' })
  const first = await makeWorker('First')
  const second = await makeWorker('Second')
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const batch = { action: 'assign-training-batch', title: 'Chemical safety', date, employees: [first, second], passingScore: '80' }
  await owner.send({ ...batch, employees: [first, site] }, 400)
  assert.equal((await owner.send(batch)).count, 2)
  assert.equal((await owner.send(batch)).count, 0)
  const rows = (await (await owner.get()).json()).entries.filter(row => row.kind === 'training' && row.title === batch.title)
  assert.deepEqual(rows.map(row => row.data.employee).sort(), [first, second].sort())
})

test('owners can assign and revise tenant-scoped custom permissions', async () => {
  const owner = client()
  const outside = client()
  const member = client()
  const password = 'synthetic-custom-role-password'
  const email = 'custom-role-member@example.test'
  await owner.send({ action: 'register', name: 'Custom permissions', email: 'custom-role-owner@example.test', password })
  await outside.send({ action: 'register', name: 'Other workspace', email: 'custom-role-outside@example.test', password })
  const service = { action: 'create', module: 'services', title: 'Scheduled floor care', minutes: '15', scope: 'Clean and inspect' }
  const customer = await owner.send({ action: 'create', module: 'customers', title: 'Private customer', contact: 'Example', email: 'custom-role-customer@example.test' })
  const definition = { action: 'save-custom-role', title: 'Catalogue operator', readable: ['services'], writable: ['services'], statuses: ['services'] }
  await owner.send({ ...definition, writable: ['inventory'] }, 400)
  const { id } = await owner.send(definition)
  const assignment = { action: 'provision', role: 'custom:' + id, email, password }
  await outside.send(assignment, 404)
  await owner.send(assignment)
  await member.send({ action: 'login', email, password })
  await member.send(definition, 403)
  const { id: serviceId } = await member.send(service)
  await member.send({ action: 'status', id: serviceId, status: 'Archived' })
  await member.send({ action: 'status', id: customer.id, status: 'Archived' }, 404)
  await member.send({ ...service, module: 'customers' }, 403)
  const workspace = async () => (await member.get()).json()
  const initial = await workspace()
  assert.deepEqual(initial.entries.map(row => row.id), [serviceId])
  assert.deepEqual(initial.permissions.pages, ['overview', 'services'])
  await owner.send({ ...definition, id, title: 'Catalogue reader', writable: [], statuses: [] })
  assert.equal((await workspace()).permissions.label, 'Catalogue reader')
  await member.send(service, 403)
  await member.send({ action: 'status', id: serviceId, status: 'Active' }, 403)
  await owner.send({ ...definition, id, status: 'Archived' })
  assert.deepEqual((await workspace()).entries, [])
  const account = (await (await owner.get()).json()).accounts.find(item => item.email === email)
  await owner.send({ action: 'assign-account-role', id: account.id, role: 'manager' })
  assert.equal((await workspace()).user.role, 'manager')
})


test('Google sign-in validates its state before contacting the provider', async () => {
  const response = await fetch(base + '/api/siteops', {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'google-login' }),
  })
  assert.equal(response.status, 200)
  const { url } = await response.json()
  const authorization = new URL(url)
  assert.equal(authorization.origin, 'https://accounts.google.com')
  assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(authorization.searchParams.get('redirect_uri'), base + '/api/siteops?google-callback=1')
  const state = response.headers.get('set-cookie').split(';')[0]
  const failed = await fetch(base + '/api/siteops?google-callback=1&code=invalid&state=mismatch', { redirect: 'manual', headers: { cookie: state } })
  assert.equal(failed.status, 303)
  assert.equal(failed.headers.get('location'), base + '/?external=failed')
  assert.equal(failed.headers.get('set-cookie').includes('siteops_session='), false)
})

test('contract receipts are idempotent and integration exports are isolated', async () => {
  const owner = client()
  const second = client()
  const password = 'synthetic-accounting-password'
  await owner.send({ action: 'register', name: 'Accounting workspace', email: 'accounting-owner@example.test', password })
  await second.send({ action: 'register', name: 'Separate accounting workspace', email: 'accounting-other@example.test', password })
  const create = async (module, fields) => (await owner.send({ action: 'create', module, ...fields })).id
  const customer = await create('customers', { title: 'Accounting customer', contact: 'Example', email: 'accounting-contact@example.test' })
  const site = await create('sites', { title: 'Accounting site', kind: 'Site', customer })
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const month = date.slice(0, 7)
  const contract = await create('contracts', { title: 'Accounting contract', site, start: date, end: date, target: '90', amount: '1000.00', monthlyBudget: '800.00', materialsBudget: '1.00', scope: 'Cleaning' })
  await owner.send({ action: 'status', id: contract, status: 'Active' })
  await create('costs', { title: 'Supplies', contract, date, amount: '13.20', category: 'Materials' })
  const employee = await create('workforce', { title: 'Site employee', email: 'accounting-worker@example.test', team: 'Operations', site })
  const checklist = await create('checklists', { title: 'Visit checklist', items: 'Clean floor' })
  const work = { title: 'Additional visit', site, employee, checklist, date, visitType: 'Unplanned' }
  await owner.send({ action: 'create', module: 'work', ...work }, 400)
  const visit = await create('work', { ...work, contract })
  await owner.send({ action: 'status', id: visit, status: 'In progress' })
  await owner.send({ action: 'status', id: visit, status: 'Completed', answers: [true] })
  const shift = await create('shifts', { title: 'Overnight shift', site, employee, date, start: '22:00', end: '02:00', contract })
  const shiftData = (await (await owner.get()).json()).entries.find(row => row.id === shift).data
  await fixture('UPDATE entries SET status=?,data=? WHERE id=? RETURNING id', 'Checked out',
    JSON.stringify({ ...shiftData, checkedIn: date + 'T19:00:00Z', checkedOut: date + 'T23:30:00Z' }), shift)
  const driversPath = '?contract-report=drivers&month=' + month
  assert.equal((await fetch(base + '/api/siteops' + driversPath)).status, 401)
  const finance = client()
  await owner.send({ action: 'provision', role: 'finance-officer', email: 'accounting-finance@example.test', password })
  await finance.send({ action: 'login', email: 'accounting-finance@example.test', password })
  const drivers = await (await finance.get(driversPath)).json()
  assert.equal(drivers.contracts[0].materialsCost, 1320)
  assert.equal(drivers.contracts[0].unplannedVisits, 1)
  assert.equal(drivers.contracts[0].overtimeMinutes, 30)
  assert.equal(drivers.contracts[0].overtimeShifts, 1)
  const labour = { action: 'allocate-shift-labour', id: shift, hourlyRate: '40.00' }
  await finance.send(labour, 403)
  await second.send(labour, 404)
  const labourEntry = await owner.send(labour)
  assert.equal((await owner.send(labour)).id, labourEntry.id)
  await owner.send({ ...labour, hourlyRate: '41.00' }, 409)
  const posted = (await (await finance.get()).json()).entries.find(row => row.id === labourEntry.id)
  assert.equal(posted.data.amount, '180.00')
  assert.equal(posted.data.sourceShift, shift)
  assert.equal(posted.data.category, 'Labour')
  const labourReport = await (await finance.get('?contract-report=contribution&month=' + month)).text()
  assert.match(labourReport, /,193\.2,/)
  await finance.send({ action: 'void-invoice-allocation', id: labourEntry.id, reason: 'Rate correction' })
  const overheadContract = await create('contracts', { title: 'Shared overhead contract', site, start: date, end: date, target: '90', amount: '1000.00', scope: 'Cleaning' })
  await owner.send({ action: 'status', id: overheadContract, status: 'Active' })
  const overhead = { action: 'allocate-contract-overhead', contracts: [contract, overheadContract], reference: 'OH-01', amount: '10.01', date }
  await second.send(overhead, 404)
  await finance.send({ ...overhead, contracts: [contract, contract] }, 400)
  const { ids } = await finance.send(overhead)
  assert.deepEqual((await finance.send({ ...overhead, contracts: [...overhead.contracts].reverse() })).ids, ids)
  await finance.send({ ...overhead, amount: '10.02' }, 409)
  const costs = (await (await finance.get()).json()).entries.filter(row => ids.includes(row.id))
  assert.deepEqual(costs.map(row => row.data.amount).sort(), ['5.00', '5.01'])
  assert.ok(costs.every(row => row.data.category === 'Overhead'))
  await finance.send({ action: 'void-invoice-allocation', id: ids[0], reason: 'Reverse shared overhead' })
  const voided = (await (await finance.get()).json()).entries.filter(row => ids.includes(row.id))
  assert.equal(voided.length, 2)
  assert.ok(voided.every(row => row.status === 'Voided' && row.data.voidReason === 'Reverse shared overhead'))
  assert.equal((await (await second.get(driversPath)).json()).contracts.length, 0)

  const payment = { action: 'create', module: 'contract-receipts', title: 'PAY-01', contract, date, amount: '100.00' }
  assert.equal((await owner.send(payment)).id, (await owner.send(payment)).id)
  await owner.send({ ...payment, amount: '100.01' }, 409)
  const contribution = await owner.get('?contract-report=contribution&month=' + month)
  const csv = await contribution.text()
  const monthEnd = new Date(month + '-01T00:00:00Z')
  monthEnd.setUTCMonth(monthEnd.getUTCMonth() + 1, 0)
  const scheduled = Math.round(100000 / monthEnd.getUTCDate()) / 100
  assert.match(csv, /"Cash received \(QAR\)"/)
  assert.ok(csv.includes('"' + month + '",' + scheduled + ',100,'))

  const { key } = await owner.send({ action: 'rotate-accounting-key' })
  const { key: other } = await second.send({ action: 'rotate-accounting-key' })
  const getExport = token => fetch(base + '/api/integrations/v1/accounting?month=' + month, { headers: { Authorization: 'Bearer ' + token } })
  const records = await (await getExport(key)).json()
  assert.equal(records.contractReceipts[0].amountMinor, 10000)
  assert.equal(records.contractCosts[0].category, 'Materials')
  const xero = await fetch(base + '/api/integrations/v1/accounting?month=' + month + '&format=xero-bank', { headers: { Authorization: 'Bearer ' + key } })
  const statement = await xero.text()
  assert.ok(statement.startsWith('Date,Amount,Payee,Description,Reference'))
  assert.ok(statement.includes(date + ',100.00,'))
  assert.doesNotMatch(statement, /13\.20/)

  assert.equal((await (await getExport(other)).json()).contractCosts.length, 0)
  assert.equal((await getExport(key.slice(0, -1) + (key.endsWith('a') ? 'b' : 'a'))).status, 401)
  await owner.send({ action: 'rotate-accounting-key' })
  assert.equal((await getExport(key)).status, 401)
  assert.ok(!(await (await owner.get()).json()).entries.some(item => item.kind === 'accounting-key'))

  const asset = await create('assets', { title: 'Floor scrubber', site, serial: 'private-serial', date })
  const training = await create('training', { title: 'Safety induction', employee, date })
  const retired = await create('assets', { title: 'Retired scrubber', site, serial: 'old-serial', date })
  await owner.send({ action: 'status', id: retired, status: 'Retired' })
  await finance.send({ action: 'rotate-compliance-key' }, 403)
  const { key: compliance } = await owner.send({ action: 'rotate-compliance-key' })
  const { key: otherCompliance } = await second.send({ action: 'rotate-compliance-key' })
  const getCompliance = (token, through = date) => fetch(base + '/api/integrations/v1/compliance?through=' + through, { headers: { Authorization: 'Bearer ' + token } })
  assert.equal((await getCompliance(other)).status, 401)
  assert.equal((await getExport(compliance)).status, 401)
  assert.equal((await getCompliance(compliance, '2026-02-30')).status, 400)
  const feedResponse = await getCompliance(compliance)
  assert.equal(feedResponse.headers.get('cache-control'), 'private, no-store')
  const feed = await feedResponse.json()
  assert.deepEqual(feed.equipment, [{ id: asset, siteId: site, title: 'Floor scrubber', serviceDue: date, due: 'Due today' }])
  assert.deepEqual(feed.training, [{ id: training, employeeId: employee, course: 'Safety induction', status: 'Assigned', expiry: date, due: 'Due today' }])
  const isolatedFeed = await (await getCompliance(otherCompliance)).json()
  assert.deepEqual(isolatedFeed.equipment, [])
  assert.deepEqual(isolatedFeed.training, [])
  assert.deepEqual((await (await getCompliance(compliance, '2000-01-01')).json()).equipment, [])
  assert.ok(!(await (await owner.get()).json()).entries.some(item => item.kind === 'compliance-key'))
  await owner.send({ action: 'revoke-compliance-key' })
  assert.equal((await getCompliance(compliance)).status, 401)

  await finance.send({ action: 'rotate-quotation-key' }, 403)
  const { key: quotations } = await owner.send({ action: 'rotate-quotation-key' })
  const { key: otherQuotations } = await second.send({ action: 'rotate-quotation-key' })
  const quoteLookup = (key, query = '') => fetch(base + '/api/integrations/v1/quotations' + query, {
    headers: { Authorization: 'Bearer ' + key },
  })
  assert.equal((await quoteLookup(other)).status, 401)
  const locations = await (await quoteLookup(quotations)).json()
  assert.deepEqual(locations.sites.find(row => row.id === site), { id: site, title: 'Accounting site', kind: 'Site', parent: null })
  assert.equal(locations.nextCursor, null)
  assert.ok(!(await (await quoteLookup(otherQuotations)).json()).sites.some(row => row.id === site))
  assert.equal((await quoteLookup(quotations, '?after=bad')).status, 400)
  const quote = { reference: 'QS-42', title: 'Quotation import', site, start: date, end: date, target: '95', amount: '150.50', scope: 'Cleaning' }
  const importQuote = (token, body = quote) => fetch(base + '/api/integrations/v1/quotations', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  assert.equal((await importQuote(other, quote)).status, 401)
  assert.equal((await importQuote(otherQuotations)).status, 404)
  assert.equal((await importQuote(quotations, { ...quote, target: '101' })).status, 400)
  const imports = await Promise.all([importQuote(quotations), importQuote(quotations)])
  assert.deepEqual(imports.map(response => response.status).sort(), [200, 201])
  const [firstImport, retry] = await Promise.all(imports.map(response => response.json()))
  assert.deepEqual(retry, firstImport)
  assert.equal((await importQuote(quotations, { ...quote, amount: '151.00' })).status, 409)
  const workspace = await (await owner.get()).json()
  const imported = workspace.entries.find(row => row.id === firstImport.contractId)
  assert.equal(imported.status, 'Draft')
  assert.equal(imported.data.amount, '150.50')
  assert.equal(workspace.entries.filter(row => row.title === quote.title).length, 1)
  assert.deepEqual(await (await quoteLookup(quotations, '?reference=QS-42')).json(),
    { version: 1, contractId: imported.id, status: 'Draft' })
  assert.equal((await quoteLookup(otherQuotations, '?reference=QS-42')).status, 404)
  await owner.send({ action: 'status', id: imported.id, status: 'Active' })
  assert.equal((await (await quoteLookup(quotations, '?reference=QS-42')).json()).status, 'Active')
  assert.ok(!workspace.entries.some(row => row.kind === 'quotation-key'))
  await owner.send({ action: 'revoke-quotation-key' })
  assert.equal((await importQuote(quotations)).status, 401)
})


test('automatic collection guards pending invoices and settles signed Stripe events once', async () => {
  const owner = client('192.0.2.80')
  const email = 'automatic-payment-owner@example.test'
  await owner.send({ action: 'register', name: 'Automatic payment checks', email, password: 'synthetic-autopay-password' })
  const health = await fetch(base + '/api/health')
  assert.equal(health.headers.get('siteops-revision'), 'b'.repeat(40))
  assert.deepEqual(await health.json(), { status: 'ready', storage: process.env.SITEOPS_TEST_POSTGRES_URL ? 'postgresql' : 'sqlite' })
  const { tenant } = await fixture('SELECT tenant FROM accounts WHERE email=?', email)
  await fixture('INSERT INTO invoices(id,tenant,plan,amount_minor,period,issued) VALUES(?,?,?,?,?,?)', 'autopay-test-invoice', tenant, 'Starter', 14900, '2026-12', new Date().toISOString())
  await fixture('INSERT INTO automatic_payment_attempts VALUES(?,?,?,?,?,NULL,?)',
    'autopay-test-invoice', 'test-autopay-attempt', 'cus_Synthetic', 'pm_Synthetic', new Date().toISOString(), 'pending')
  await owner.send({ action: 'start-checkout', id: 'autopay-test-invoice' }, 409)
  const webhook = async (customer, amount) => {
    const body = JSON.stringify({ type: 'payment_intent.succeeded', data: { object: {
      id: 'pi_Synthetic', status: 'succeeded', currency: 'qar', customer, amount, amount_received: amount,
      metadata: { siteops_invoice: 'autopay-test-invoice', siteops_auto_attempt: 'test-autopay-attempt' },
    } } })
    const time = Math.floor(Date.now() / 1000)
    const digest = createHmac('sha256', 'synthetic-webhook-secret').update(time + '.' + body).digest('hex')
    return fetch(base + '/api/payment-webhook', { method: 'POST', body, headers: { 'stripe-signature': 't=' + time + ',v1=' + digest } })
  }
  await webhook('cus_OtherAccount', 14900)
  await webhook('cus_Synthetic', 15000)
  assert.equal((await fixture('SELECT paid FROM invoices WHERE id=?', 'autopay-test-invoice')).paid, null)
  assert.equal((await webhook('cus_Synthetic', 14900)).status, 200)
  assert.equal((await webhook('cus_Synthetic', 14900)).status, 200)
  const invoice = (await (await owner.get()).json()).billing.invoices.find(item => item.id === 'autopay-test-invoice')
  assert.ok(invoice.paid)
  assert.equal(invoice.automaticStatus, 'paid')
  assert.equal(Number((await fixture("SELECT COUNT(*) AS count FROM audit WHERE entry=? AND action='invoice:autopay-collected'", invoice.id)).count), 1)
})


test('Xero supplier synchronization is encrypted, tenant-specific and repeatable', async () => {
  const owner = client('192.0.2.83')
  const other = client('192.0.2.84')
  const password = 'synthetic-xero-password'
  await owner.send({ action: 'register', name: 'Xero workspace', email: 'xero-owner@example.test', password })
  await other.send({ action: 'register', name: 'Separate Xero workspace', email: 'xero-other@example.test', password })
  const sync = { action: 'sync-xero-bills', month: '2026-12', page: 1 }
  await other.send(sync, 409)
  await owner.send({ action: 'connect-xero', clientId: 'synthetic-xero-client', clientSecret: 'synthetic-xero-secret' })
  assert.equal((await owner.send(sync)).count, 1)
  assert.equal((await owner.send(sync)).count, 1)
  const snapshot = await (await owner.get()).json()
  assert.equal(snapshot.xeroIntegration.bills.length, 1)
  assert.equal(snapshot.xeroIntegration.bills[0].data.dueMinor, '2550')
  assert.equal(JSON.stringify(snapshot).includes('synthetic-xero-secret'), false)
  assert.equal((await (await other.get()).json()).xeroIntegration.bills.length, 0)
  const create = async (module, fields) => (await owner.send({ action: 'create', module, ...fields })).id
  const customer = await create('customers', { title: 'Xero customer', contact: 'Example', email: 'xero-contact@example.test' })
  const site = await create('sites', { title: 'Xero site', customer, kind: 'Site' })
  const supplier = await create('suppliers', { title: 'Xero vendor', contact: 'Example', email: 'xero-vendor@example.test' })
  const stock = await create('inventory', { title: 'Xero gloves', site, supplier, unit: 'box', quantity: '0', minimum: '0' })
  const date = '2026-12-01'
  const order = await create('purchase-orders', { title: 'XERO-PO', supplier, item: stock, quantity: '2', unitCost: '5.00', date })
  await owner.send({ action: 'status', id: order, status: 'Ordered' })
  await owner.send({ action: 'purchase-receipt', id: order, quantity: 2, reference: 'XERO-DELIVERY' })
  const match = async reference => (await owner.send({ action: 'supplier-invoice', id: order, reference, date, amount: '5.00',
    lines: [{ item: stock, quantity: 1 }] })).id
  const invoice = await match('XERO-DRAFT')
  const pending = await match('XERO-PENDING')
  const contact = '55555d62-3d67-4251-98d0-5ca3645f588b'
  const draft = { action: 'send-xero-draft-bill', id: invoice, contact, account: '400' }
  await owner.send(draft, 409)
  await owner.send({ action: 'connect-xero', clientId: 'synthetic-xero-client', clientSecret: 'synthetic-xero-secret', writeDrafts: 'on' })
  const { externalId } = await owner.send(draft)
  assert.equal((await owner.send(draft)).externalId, externalId)
  await owner.send({ ...draft, id: pending }, 502)
  await owner.send({ ...draft, id: pending }, 409)
  await owner.send({ action: 'confirm-xero-draft-bill', id: pending, xeroId: externalId }, 409)
  await owner.send({ action: 'confirm-xero-draft-bill', id: pending, xeroId: 'd8855d62-3d67-4251-98d0-5ca3645f588b' })
  const after = await (await owner.get()).json()
  assert.equal(after.xeroIntegration.exports.filter(item => item.status === 'Sent').length, 2)
  assert.equal(after.entries.find(row => row.id === invoice).status, 'Matched')
  assert.equal(after.xeroIntegration.reconciliation.length, 2)
  assert.ok(after.xeroIntegration.reconciliation.every(row => row.remoteStatus === null))
  const refresh = { action: 'refresh-xero-bill', id: invoice }
  await other.send(refresh, 409)
  assert.equal((await owner.send(refresh)).externalId, externalId)
  assert.equal((await owner.send(refresh)).externalId, externalId)
  const refreshed = (await (await owner.get()).json()).xeroIntegration
  assert.equal(refreshed.reconciliation.find(row => row.invoice === invoice).remoteStatus, 'DRAFT')
  assert.equal(refreshed.bills.filter(row => row.data.externalId === externalId).length, 1)
  assert.equal((await owner.send(sync)).count, 3)
  const reconciled = (await (await owner.get()).json()).xeroIntegration.reconciliation
  const draftCheck = reconciled.find(row => row.invoice === invoice)
  assert.deepEqual([draftCheck.remoteStatus, draftCheck.remoteDue, draftCheck.localDue, draftCheck.differences], ['DRAFT', null, 500, []])
  const changed = reconciled.find(row => row.invoice === pending)
  assert.deepEqual([changed.total, changed.remoteTotal, changed.remoteDue, changed.differences], [500, 600, 200, ['Invoice total differs', 'Balance due differs']])
  assert.ok(Number.isFinite(Date.parse(changed.syncedAt)))
  assert.deepEqual((await (await other.get()).json()).xeroIntegration.reconciliation, [])
  await owner.send({ action: 'disconnect-xero' })
  await owner.send(sync, 409)
  const stored = await fixture("SELECT data FROM entries WHERE kind='xero-connection' AND status='Revoked'")
  assert.equal(stored.data, '{}')
})

test('contract forecast prorates active revenue and estimates costs from completed months', async () => {
  const owner = client('192.0.2.85')
  await owner.send({ action: 'register', name: 'Forecast workspace', email: 'forecast-owner@example.test', password: 'synthetic-forecast-password' })
  const create = async (module, fields) => (await owner.send({ action: 'create', module, ...fields })).id
  const customer = await create('customers', { title: 'Forecast customer', contact: 'Example', email: 'forecast-contact@example.test' })
  const site = await create('sites', { title: 'Forecast site', customer, kind: 'Site' })
  const now = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const prior = new Date(now.slice(0, 7) + '-01T00:00:00Z')
  prior.setUTCMonth(prior.getUTCMonth() - 1)
  const start = prior.toISOString().slice(0, 10)
  prior.setUTCMonth(prior.getUTCMonth() + 1, 0)
  const historicalDays = prior.getUTCDate()
  const future = new Date(now.slice(0, 7) + '-01T00:00:00Z')
  future.setUTCMonth(future.getUTCMonth() + 1, 15)
  const end = future.toISOString().slice(0, 10)
  const daysInFutureMonth = new Date(Date.UTC(future.getUTCFullYear(), future.getUTCMonth() + 1, 0)).getUTCDate()
  const contract = await create('contracts', { title: 'Forecast contract', site, start, end, amount: '1500.00', target: '95', scope: 'Cleaning' })
  await owner.send({ action: 'status', id: contract, status: 'Active' })
  await create('costs', { title: 'Forecast source', contract, date: start, amount: String(historicalDays * 10), category: 'Labour' })
  const response = await owner.get('?contract-report=forecast')
  assert.equal(response.status, 200)
  const { contracts } = await response.json()
  assert.equal(contracts[0].observedMonths, 1)
  const [first, second] = contracts[0].periods
  assert.equal(first.revenue, Math.round(150000 * 15 / daysInFutureMonth))
  assert.equal(first.costs, 15000)
  assert.equal(first.costRange, null)
  assert.equal(second.coveredDays, 0)

  const earlier = new Date(start + 'T00:00:00Z')
  earlier.setUTCMonth(earlier.getUTCMonth() - 1)
  const olderStart = earlier.toISOString().slice(0, 10)
  earlier.setUTCMonth(earlier.getUTCMonth() + 1, 0)
  const comparison = await create('contracts', { title: 'Historical comparison contract', site, start: olderStart, end: prior.toISOString().slice(0, 10), amount: '2000.00', target: '95', scope: 'Cleaning' })
  await owner.send({ action: 'status', id: comparison, status: 'Active' })
  const olderCost = await create('costs', { title: 'Known cost', contract: comparison, date: olderStart, amount: String(earlier.getUTCDate() * 5) })
  await fixture('UPDATE entries SET created=? WHERE id=? RETURNING id', olderStart + 'T00:00:00.000Z', olderCost)
  await create('costs', { title: 'Backfilled cost', contract: comparison, date: olderStart, amount: '500.00' })
  await create('costs', { title: 'Recorded comparison cost', contract: comparison, date: start, amount: '100.00' })
  const historical = await (await owner.get('?contract-report=forecast')).json()
  assert.equal(historical.validationMonth, start.slice(0, 7))
  assert.equal(historical.contracts.some(row => row.id === comparison), false)
  assert.deepEqual(historical.validation.find(row => row.id === comparison), {
    id: comparison, title: 'Historical comparison contract', estimate: historicalDays * 500, recorded: 10000,
  })
  assert.equal(historical.validation.find(row => row.id === contract).estimate, null)
  const [latestCheck, olderCheck, emptyCheck] = historical.validationPeriods
  assert.deepEqual(latestCheck, {
    month: historical.validationMonth, rows: historical.validation, compared: 1,
    meanAbsoluteError: Math.abs(historicalDays * 500 - 10000),
    meanSignedError: historicalDays * 500 - 10000,
    weightedAbsoluteError: Math.abs(historicalDays * 500 - 10000) / 10000,
  })
  assert.equal(olderCheck.month, olderStart.slice(0, 7))
  assert.equal(olderCheck.compared, 0)
  assert.equal(olderCheck.meanAbsoluteError, null)
  assert.equal(olderCheck.meanSignedError, null)
  assert.equal(olderCheck.weightedAbsoluteError, null)
  assert.deepEqual(olderCheck.rows, [{
    id: comparison, title: 'Historical comparison contract', estimate: null, recorded: earlier.getUTCDate() * 500 + 50000,
  }])
  assert.deepEqual(emptyCheck.rows, [])

  const original = (await (await owner.get()).json()).entries.find(row => row.id === contract)
  await fixture('UPDATE entries SET data=? WHERE id=? RETURNING id', JSON.stringify({ ...original.data, start: olderStart }), contract)
  const olderDays = earlier.getUTCDate()
  await create('costs', { title: 'Second forecast month', contract, date: olderStart, amount: String(olderDays * 20), category: 'Labour' })
  const withRange = await (await owner.get('?contract-report=forecast')).json()
  const revised = withRange.contracts.find(row => row.id === contract)
  assert.equal(revised.observedMonths, 2)
  assert.deepEqual(revised.periods[0].costRange, { low: 15000, high: 30000 })
  assert.equal(revised.periods[0].costs, Math.round(15 * (historicalDays * 1000 + olderDays * 2000) / (historicalDays + olderDays)))
  assert.equal(revised.periods[1].costRange, null)
})


test('linked Google and Microsoft accounts retain SiteOps MFA and consume challenges once', async () => {
  const email = 'google-linked@example.test'
  const password = 'synthetic-google-account-password'
  const post = (payload, cookie = '') => fetch(base + '/api/siteops', {
    method: 'POST', headers: { origin: base, cookie, 'x-real-ip': '192.0.2.90', 'content-type': 'application/json' }, body: JSON.stringify(payload),
  })
  const session = await post({ action: 'register', name: 'Google sign-in workspace', email, password })
  assert.equal(session.status, 200)
  const ownerCookie = session.headers.getSetCookie()[0].split(';')[0]
  const { user } = await (await fetch(base + '/api/siteops', { headers: { cookie: ownerCookie } })).json()
  const completeFlow = async (action, cookie, fields = {}) => {
    const started = await post({ action, ...fields }, cookie)
    assert.equal(started.status, 200)
    const url = new URL((await started.json()).url)
    const callback = new URL(url.searchParams.get('redirect_uri'))
    callback.searchParams.set('state', url.searchParams.get('state'))
    callback.searchParams.set('code', 'synthetic-' + url.searchParams.get('code_challenge'))
    const state = started.headers.getSetCookie()[0].split(';')[0]
    return fetch(callback, { redirect: 'manual', headers: { cookie: [cookie, state].filter(Boolean).join('; ') } })
  }
  const beforeLink = await completeFlow('microsoft-login', '')
  assert.equal(beforeLink.headers.get('location'), base + '/?external=failed&external-provider=microsoft')
  const microsoft = await completeFlow('link-microsoft', ownerCookie, { password, expectedWorkspace: user.id })
  assert.equal(microsoft.headers.get('location'), base + '/?external=linked&external-provider=microsoft')
  const linked = await completeFlow('link-google', ownerCookie, { password, expectedWorkspace: user.id })
  assert.equal(linked.headers.get('location'), base + '/?external=linked')
  const secret = 'JBSWY3DPEHPK3PXP'
  await fixture('INSERT INTO second_factors VALUES(?,?,1,-1) RETURNING account', user.id, secret)
  const challenge = await completeFlow('google-login', '')
  assert.equal(challenge.headers.get('location'), base + '/?external=verify')
  const cookies = challenge.headers.getSetCookie()
  assert.equal(cookies.some(cookie => cookie.startsWith('siteops_session=')), false)
  const proof = cookies.find(cookie => cookie.startsWith('siteops_google_login=')).split(';')[0]
  assert.equal((await post({ action: 'finish-google-login', code: 'invalid' }, proof)).status, 401)
  const signedIn = await post({ action: 'finish-google-login', code: authenticatorCode(secret) }, proof)
  assert.equal(signedIn.status, 200)
  const newSession = signedIn.headers.getSetCookie().find(cookie => cookie.startsWith('siteops_session=')).split(';')[0]
  const view = await (await fetch(base + '/api/siteops', { headers: { cookie: newSession } })).json()
  assert.equal(view.user.id, user.id)
  assert.equal((await post({ action: 'finish-google-login', code: authenticatorCode(secret) }, proof)).status, 401)
  const microsoftChallenge = await completeFlow('microsoft-login', '')
  assert.equal(microsoftChallenge.headers.get('location'), base + '/?external=verify&external-provider=microsoft')
  const microsoftCookies = microsoftChallenge.headers.getSetCookie()
  assert.ok(!microsoftCookies.some(cookie => cookie.startsWith('siteops_session=')))
  const microsoftProof = microsoftCookies.find(cookie => cookie.startsWith('siteops_microsoft_login=')).split(';')[0]
  assert.equal((await post({ action: 'finish-microsoft-login', code: authenticatorCode(secret, 1) }, proof)).status, 401)
  const microsoftSession = await post({ action: 'finish-microsoft-login', code: authenticatorCode(secret, 1) }, microsoftProof)
  assert.equal(microsoftSession.status, 200)
  const microsoftCookie = microsoftSession.headers.getSetCookie().find(cookie => cookie.startsWith('siteops_session=')).split(';')[0]
  assert.equal((await (await fetch(base + '/api/siteops', { headers: { cookie: microsoftCookie } })).json()).user.id, user.id)
  assert.equal((await post({ action: 'finish-microsoft-login', code: authenticatorCode(secret, 1) }, microsoftProof)).status, 401)
  assert.equal((await post({ action: 'unlink-microsoft', expectedWorkspace: user.id }, microsoftCookie)).status, 200)
  assert.equal((await completeFlow('microsoft-login', '')).headers.get('location'), base + '/?external=failed&external-provider=microsoft')
})

test('Stripe setup consent enables future invoices and cron collects an eligible invoice once', async () => {
  const owner = client('192.0.2.91')
  const email = 'stripe-setup@example.test'
  await owner.send({ action: 'register', name: 'Automatic collection workspace', email, password: 'synthetic-stripe-setup-password' })
  const { tenant } = await fixture('SELECT tenant FROM accounts WHERE email=?', email)
  assert.equal((await owner.send({ action: 'setup-automatic-payment' })).url, 'https://checkout.stripe.com/c/pay/synthetic-setup')
  const setting = await fixture('SELECT setup FROM automatic_payment_settings WHERE tenant=?', tenant)
  const body = JSON.stringify({ type: 'checkout.session.completed', data: { object: {
    mode: 'setup', customer: 'cus_TestSetup', setup_intent: 'seti_TestSetup',
    metadata: { siteops_workspace: tenant, siteops_autopay_setup: setting.setup },
  } } })
  const timestamp = Math.floor(Date.now() / 1000)
  const digest = createHmac('sha256', 'synthetic-webhook-secret').update(timestamp + '.' + body).digest('hex')
  const webhook = () => fetch(base + '/api/payment-webhook', { method: 'POST', body, headers: { 'stripe-signature': 't=' + timestamp + ',v1=' + digest } })
  assert.equal((await webhook()).status, 200)
  const active = await fixture('SELECT method,enabled_at FROM automatic_payment_settings WHERE tenant=?', tenant)
  assert.equal(active.method, 'pm_TestSetup')
  for (const [invoice, period, offset] of [['earlier-invoice', '2026-10', -1], ['eligible-invoice', '2026-11', 1]]) {
    await fixture('INSERT INTO invoices(id,tenant,plan,amount_minor,period,issued) VALUES(?,?,?,?,?,?)',
      invoice, tenant, 'Starter', 14900, period, new Date(Date.parse(active.enabled_at) + offset).toISOString())
  }
  if (process.env.SITEOPS_TEST_POSTGRES_URL) {
    for (let attempt = 0; attempt < 2; attempt++) {
      assert.equal((await fetch(base + '/api/cron', { headers: { Authorization: 'Bearer test-cron-secret' } })).status, 200)
    }
    assert.equal((await fixture("SELECT reference FROM invoices WHERE id='eligible-invoice'")).reference, 'pi_TestSetup')
    assert.equal((await fixture("SELECT reference FROM invoices WHERE id='earlier-invoice'")).reference, null)
    assert.equal(Number((await fixture("SELECT COUNT(*) AS count FROM audit WHERE entry='eligible-invoice' AND action='invoice:autopay-collected'")).count), 1)
  }
  await owner.send({ action: 'disable-automatic-payment' })
  assert.equal((await webhook()).status, 200)
  assert.equal((await fixture('SELECT method FROM automatic_payment_settings WHERE tenant=?', tenant)).method, null)
})

test('release load verifies overlapping PostgreSQL report and health requests', {
  skip: process.env.SITEOPS_RUN_LOAD !== '1',
}, async () => {
  assert.ok(pgFixture, 'Set SITEOPS_TEST_POSTGRES_URL to an isolated PostgreSQL test database.')
  const owner = client('192.0.2.98')
  const email = 'release-load@example.test'
  await owner.send({ action: 'register', name: 'Release load fixture', email, password: 'synthetic-release-password' })
  const { tenant } = await fixture('SELECT tenant FROM accounts WHERE email=?', email)
  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Qatar', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date())
  const current = new Date(day.slice(0, 7) + '-01T00:00:00Z')
  const month = offset => new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() + offset, 1)).toISOString().slice(0, 7)
  const contracts = 24
  const rows = []
  const created = month(-7) + '-01T00:00:00Z'
  for (let index = 0; index < contracts; index++) {
    const id = randomUUID()
    rows.push({ id, kind: 'contracts', title: 'Load contract ' + index, status: 'Active', created,
      data: JSON.stringify({ start: month(-6) + '-01', end: month(4) + '-01', amount: '1500.00' }) })
    for (let offset = -6; offset < 0; offset++) {
      for (let dayOfMonth = 1; dayOfMonth <= 20; dayOfMonth++) {
        rows.push({ id: randomUUID(), kind: 'costs', title: 'Load cost', status: 'Recorded', created,
          data: JSON.stringify({ contract: id, date: month(offset) + '-' + String(dayOfMonth).padStart(2, '0'), amount: '10.00', category: 'Labour' }) })
      }
    }
  }
  await pgFixture.query(`INSERT INTO entries(tenant,id,kind,title,status,data,created)
    SELECT $1,id,kind,title,status,data,created FROM jsonb_to_recordset($2::jsonb)
    AS records(id text,kind text,title text,status text,data text,created text)`, [tenant, JSON.stringify(rows)])

  const forecast = '?contract-report=forecast'
  const check = async type => {
    const started = performance.now()
    const response = type === 'health' ? await fetch(base + '/api/health') : await owner.get(forecast)
    assert.equal(response.status, 200)
    const result = await response.json()
    if (type === 'health') assert.deepEqual(result, { status: 'ready', storage: 'postgresql' })
    else {
      assert.equal(result.contracts.length, contracts)
      assert.equal(result.validationPeriods[0].compared, contracts)
      assert.ok(result.contracts.every(contract => contract.periods[0].costs > 0))
    }
    return performance.now() - started
  }
  await Promise.all([check('health'), check('forecast')])
  const durations = { health: [], forecast: [] }
  await Promise.all(Array.from({ length: 8 }, async (_, worker) => {
    for (let iteration = 0; iteration < 12; iteration++) {
      const type = (worker + iteration) % 3 === 0 ? 'health' : 'forecast'
      durations[type].push(await check(type))
    }
  }))
  for (const [type, times] of Object.entries(durations)) {
    times.sort((a, b) => a - b)
    const p95 = Math.ceil(times[Math.ceil(times.length * 0.95) - 1])
    console.log(type + ' ' + times.length + ' successful requests, p95 ' + p95 + ' ms')
    assert.ok(p95 < 2000, type + ' p95 exceeded the 2-second local regression threshold')
  }
})
