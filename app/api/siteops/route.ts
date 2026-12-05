import type { NextRequest } from 'next/server'
import { isVercel, unavailableBackend } from '../../../lib/hosting'

export const runtime = 'nodejs'

export async function GET(request: NextRequest) {
  if (isVercel()) return unavailableBackend()
  const backend = await import('./backend')
  return backend.GET(request)
}

export async function POST(request: NextRequest) {
  if (isVercel()) return unavailableBackend()
  const backend = await import('./backend')
  return backend.POST(request)
}
