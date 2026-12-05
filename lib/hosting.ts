export const isVercel = () => process.env.VERCEL === '1'

export function needsBackendSetup() {
  return isVercel() && !process.env.SITEOPS_BACKEND_URL
}

export function unavailableBackend() {
  const error = needsBackendSetup()
    ? 'SiteOps deployment needs a persistent backend. Set SITEOPS_BACKEND_URL and redeploy.'
    : 'SiteOps could not reach its persistent backend.'
  return Response.json({ error }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
}
