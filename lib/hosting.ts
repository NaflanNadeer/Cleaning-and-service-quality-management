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
