import { mayRunBackend, unavailableBackend } from '../../../lib/hosting'

export const runtime = 'nodejs'

export async function POST(request: Request) {
  if (!mayRunBackend()) return unavailableBackend()
  const backend = await import('./backend').catch(() => undefined)
  return backend ? backend.POST(request) : unavailableBackend()
}
