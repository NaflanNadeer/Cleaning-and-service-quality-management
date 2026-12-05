import { isVercel, unavailableBackend } from '../../../lib/hosting'

export const runtime = 'nodejs'

export async function POST(request: Request) {
  if (isVercel()) return unavailableBackend()
  const backend = await import('./backend')
  return backend.POST(request)
}
