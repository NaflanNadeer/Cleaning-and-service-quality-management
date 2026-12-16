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

const config: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ['pg', 'synckit', 'pdfkit'],
  outputFileTracingIncludes: {
    '/api/siteops': ['./assets/fonts/DejaVuSans.ttf'],
    // The runtime worker path keeps Next's tracer from following the worker's imports.
    '/api/**/*': [
      './lib/postgres-worker.cjs', './node_modules/pg*/**/*', './node_modules/postgres-*/**/*',
      './node_modules/split2/**/*', './node_modules/xtend/**/*', './node_modules/synckit/**/*',
    ],
  },
  async rewrites() {
    return {
      beforeFiles: backendOrigin && !process.env.DATABASE_URL && !process.env.POSTGRES_URL && !process.env.STORAGE_DATABASE_URL ? ['/api/siteops', '/api/health', '/api/platform', '/api/payment-webhook', '/api/whatsapp-webhook', '/api/integrations/v1/accounting', '/api/integrations/v1/compliance', '/api/integrations/v1/quotations'].map(source => ({
        source,
        destination: backendOrigin + source,
      })) : [],
    }
  },
}

export default config
