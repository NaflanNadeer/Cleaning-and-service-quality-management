export const isVercel = () => process.env.VERCEL === '1'

export function databaseUrl() {
  return process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.STORAGE_DATABASE_URL
}

export function mayRunBackend() {
  return !isVercel() || !!databaseUrl()
}

export function needsBackendSetup() {
  return isVercel() && !databaseUrl() && !process.env.SITEOPS_BACKEND_URL
}

export function unavailableBackend() {
  const error = needsBackendSetup()
    ? 'SiteOps deployment needs a persistent backend. Connect Neon and redeploy, or configure SITEOPS_BACKEND_URL.'
    : 'SiteOps could not reach its persistent backend.'
  return Response.json({ error }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
}

export function logBackendFailure(stage: 'initialization' | 'health check', error: unknown) {
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  const safeCode = typeof code === 'string' && /^(?:[0-9A-Z]{5}|E[A-Z]+|ERR_[A-Z_]+|MODULE_NOT_FOUND)$/.test(code)
    ? code : 'UNKNOWN'
  const variable = process.env.DATABASE_URL ? 'DATABASE_URL' : process.env.POSTGRES_URL ? 'POSTGRES_URL'
    : process.env.STORAGE_DATABASE_URL ? 'STORAGE_DATABASE_URL' : 'none'
  console.error('SiteOps backend failure', { stage, code: safeCode, databaseVariable: variable })
}
