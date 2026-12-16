import type { NextRequest } from 'next/server'
import { logBackendFailure, mayRunBackend, unavailableBackend } from '../../../../../lib/hosting'

export const runtime = 'nodejs'

async function handle(request: NextRequest, method: 'GET' | 'POST') {
  if (!mayRunBackend()) return unavailableBackend()
  const backend = await import('./backend').catch((error: unknown) => {
    logBackendFailure('initialization', error)
    return undefined
  })
  return backend ? backend[method](request) : unavailableBackend()
}

export const GET = (request: NextRequest) => handle(request, 'GET')
export const POST = (request: NextRequest) => handle(request, 'POST')
