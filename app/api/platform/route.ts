import type { NextRequest } from 'next/server'
import { logBackendFailure, mayRunBackend, unavailableBackend } from '../../../lib/hosting'

export const runtime = 'nodejs'

export async function GET(request: NextRequest) {
  if (!mayRunBackend()) return unavailableBackend()
  const backend = await import('./backend').catch((error: unknown) => {
    logBackendFailure('initialization', error)
    return undefined
  })
  return backend ? backend.GET(request) : unavailableBackend()
}

export async function POST(request: NextRequest) {
  if (!mayRunBackend()) return unavailableBackend()
  const backend = await import('./backend').catch((error: unknown) => {
    logBackendFailure('initialization', error)
    return undefined
  })
  return backend ? backend.POST(request) : unavailableBackend()
}
