import { readNeonRecovery } from '../lib/neon-recovery'

const site = process.env.SITEOPS_PUBLIC_URL
const includeProviders = process.argv.includes('--providers')
const requireNeonRecovery = process.argv.includes('--require-neon-recovery')
const requireMicrosoft = process.argv.includes('--require-microsoft')
const expectedRevision = process.env.SITEOPS_EXPECTED_REVISION?.toLowerCase()
const requirePostgres = process.argv.includes('--require-postgres')

async function check(label: string, verify: () => Promise<boolean>) {
  try {
    if (await verify()) {
      console.log(label + ' passed')
      return
    }
  } catch {
    // Provider responses may contain credentials and account data.
  }
  console.error(label + ' failed')
  process.exitCode = 1
}

async function readiness() {
  if (!site) {
    console.error('Set SITEOPS_PUBLIC_URL to the environment being checked.')
    process.exitCode = 1
    return
  }
  if (expectedRevision !== undefined && !/^[a-f0-9]{7,40}$/.test(expectedRevision)) {
    console.error('SITEOPS_EXPECTED_REVISION must contain 7 to 40 hexadecimal Git commit characters.')
    process.exitCode = 1
    return
  }
  const origin = new URL(site)
  const local = ['localhost', '127.0.0.1'].includes(origin.hostname)
  if ((!local && origin.protocol !== 'https:') || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    console.error('SITEOPS_PUBLIC_URL must be an HTTPS origin or a local test origin.')
    process.exitCode = 1
    return
  }
  const bypass = process.env.SITEOPS_VERCEL_BYPASS_SECRET
  if (bypass && (origin.protocol !== 'https:' || !origin.hostname.endsWith('.vercel.app') || origin.port)) {
    console.error('Set SITEOPS_PUBLIC_URL to the protected HTTPS vercel.app deployment when using the bypass secret.')
    process.exitCode = 1
    return
  }
  const request = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    if (bypass) headers.set('x-vercel-protection-bypass', bypass)
    return fetch(new URL(path, origin), { ...init, headers, signal: AbortSignal.timeout(8000), redirect: 'manual' })
  }
  await Promise.all([
    check('Application route', async () => {
      const response = await request('/')
      return response.ok && (await response.text()).includes('SiteOps')
    }),
    check('Database readiness', async () => {
      const response = await request('/api/health')
      const location = response.headers.get('location')
      if (response.status >= 300 && response.status < 400 && location) {
        const redirect = new URL(location, origin)
        if (redirect.origin === 'https://vercel.com' && redirect.pathname === '/sso-api') {
          console.error('Vercel Deployment Protection blocked this check. Configure a valid protection bypass secret for this deployment.')
          return false
        }
      }
      const revision = response.headers.get('siteops-revision')
      if (revision && /^[a-f0-9]{40}$/.test(revision)) console.log('Deployment revision ' + revision)
      const revisionMatches = expectedRevision === undefined || !!revision && /^[a-f0-9]{40}$/.test(revision) && revision.startsWith(expectedRevision)
      if (!revisionMatches) console.error('The target did not report the expected SiteOps revision.')
      if (response.status === 404) {
        console.error('The target returned HTTP 404 for /api/health. Verify the deployment revision and domain assignment.')
        return false
      }
      if (response.status === 503) {
        console.error('The target returned HTTP 503 for /api/health. Check the database environment and backend logs.')
        return false
      }
      if (!response.ok) {
        console.error('The target returned HTTP ' + response.status + ' for /api/health.')
        return false
      }
      const readiness = await response.json()
      if (readiness.status === 'ready' && requirePostgres && readiness.storage !== 'postgresql') {
        console.error('The target did not report PostgreSQL storage.')
        return false
      }
      return readiness.status === 'ready' && revisionMatches
    }),
    check('Cron authentication', async () => (await request('/api/cron')).status === 401),
    check('Stripe webhook authentication', async () => {
      const response = await request('/api/payment-webhook', { method: 'POST', body: '{}' })
      return response.status === 400
    }),
  ])
  if (includeProviders) {
    await check('Stripe account connectivity', async () => {
      if (!process.env.STRIPE_SECRET_KEY) return false
      const response = await fetch('https://api.stripe.com/v1/account', {
        headers: { Authorization: 'Bearer ' + process.env.STRIPE_SECRET_KEY }, signal: AbortSignal.timeout(8000), redirect: 'error',
      })
      return response.ok
    })
    await check('Google sign-in configuration and discovery', async () => {
      const response = await request('/api/siteops?capabilities')
      if (!response.ok || !(await response.json()).googleSignIn) return false
      const discovery = await fetch('https://accounts.google.com/.well-known/openid-configuration', { signal: AbortSignal.timeout(8000), redirect: 'error' })
      return discovery.ok && (await discovery.json()).issuer === 'https://accounts.google.com'
    })
  }
  if (requireMicrosoft) {
    await check('Microsoft Entra configuration and tenant discovery', async () => {
      const tenant = process.env.SITEOPS_MICROSOFT_TENANT_ID?.toLowerCase()
      if (!tenant || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(tenant)) return false
      const response = await request('/api/siteops?capabilities')
      if (!response.ok || !(await response.json()).microsoftSignIn) return false
      const authority = 'https://login.microsoftonline.com/' + tenant + '/v2.0'
      const discovery = await fetch(authority + '/.well-known/openid-configuration', {
        signal: AbortSignal.timeout(8000), redirect: 'error',
      })
      return discovery.ok && (await discovery.json()).issuer === authority
    })
  }
  if (requireNeonRecovery) {
    await check('Neon branch and retained history', async () => {
      const recovery = await readNeonRecovery()
      return !!recovery && recovery.retentionSeconds > 0
    })
  }
}
void readiness().catch(() => {
  console.error('Readiness check failed.')
  process.exitCode = 1
})
