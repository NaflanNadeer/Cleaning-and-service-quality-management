import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

const mockFetch = `
  import assert from 'node:assert/strict'
  globalThis.fetch = async (input, options) => {
    const url = new URL(input)
    const headers = new Headers(options.headers)
    if (url.origin === 'https://siteops-test.vercel.app') {
      assert.equal(options.redirect, 'manual')
      if (!process.env.SITEOPS_VERCEL_BYPASS_SECRET) {
        return new Response(null, { status: 302, headers: { location: 'https://vercel.com/sso-api?secret=must-not-print' } })
      }
      assert.equal(headers.get('x-vercel-protection-bypass'), 'synthetic-bypass')
      if (url.pathname === '/') return new Response('SiteOps')
      if (url.pathname === '/api/health') return Response.json({ status: 'ready', storage: 'postgresql' })
      if (url.pathname === '/api/cron') return new Response(null, { status: 401 })
      if (url.pathname === '/api/siteops') return Response.json({ googleSignIn: true })
      assert.equal(url.pathname, '/api/payment-webhook')
      assert.equal(options.method, 'POST')
      return new Response(null, { status: 400 })
    }
    assert.equal(headers.has('x-vercel-protection-bypass'), false)
    if (url.hostname === 'api.stripe.com') return Response.json({})
    assert.equal(url.hostname, 'accounts.google.com')
    return Response.json({ issuer: 'https://accounts.google.com' })
  }
`

function runReadiness(secret, extra = {}) {
  return spawnSync(process.execPath, [
    '--import', 'data:text/javascript,' + encodeURIComponent(mockFetch),
    '--import', 'tsx', 'scripts/check-readiness.ts', '--require-postgres', '--providers',
  ], {
    env: { ...process.env, SITEOPS_PUBLIC_URL: 'https://siteops-test.vercel.app', SITEOPS_VERCEL_BYPASS_SECRET: secret,
      SITEOPS_EXPECTED_REVISION: undefined, STRIPE_SECRET_KEY: 'synthetic-stripe', ...extra },
    encoding: 'utf8', timeout: 15000,
  })
}

test('protected preview readiness supplies bypass headers only to the selected preview', () => {
  const result = runReadiness('synthetic-bypass')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /Database readiness passed/)
  assert.match(result.stdout, /Google sign-in configuration and discovery passed/)
  assert.doesNotMatch(result.stdout + result.stderr, /synthetic-bypass/)
})

test('readiness reports Vercel sign-in without printing the redirect, and rejects unsafe bypass targets', () => {
  const denied = runReadiness('')
  assert.equal(denied.status, 1)
  assert.match(denied.stderr, /Vercel Deployment Protection blocked this check/)
  assert.doesNotMatch(denied.stderr + denied.stdout, /must-not-print/)
  const unsafe = runReadiness('synthetic-bypass', { SITEOPS_PUBLIC_URL: 'https://unrelated.example' })
  assert.equal(unsafe.status, 1)
  assert.match(unsafe.stderr, /protected HTTPS vercel\.app deployment/)
})
