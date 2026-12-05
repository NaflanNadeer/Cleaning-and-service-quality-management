import type { NextConfig } from 'next'

const backend = process.env.SITEOPS_BACKEND_URL
let backendOrigin: string | undefined
if (backend) {
  const url = new URL(backend)
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if ((!loopback && url.protocol !== 'https:') || (loopback && (process.env.VERCEL || !['http:', 'https:'].includes(url.protocol))) ||
    url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('SITEOPS_BACKEND_URL must be an HTTPS origin without a path or credentials.')
  }
  backendOrigin = url.origin
}
if (process.env.VERCEL && !backendOrigin) {
  throw new Error('A persistent SiteOps backend is required on Vercel. Set SITEOPS_BACKEND_URL before deploying.')
}

const config: NextConfig = {
  poweredByHeader: false,
  async rewrites() {
    return {
      beforeFiles: backendOrigin ? ['/api/siteops', '/api/platform', '/api/payment-webhook'].map(source => ({
        source,
        destination: backendOrigin + source,
      })) : [],
    }
  },
}

export default config
