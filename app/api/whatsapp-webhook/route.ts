import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { mayRunBackend, unavailableBackend } from '../../../lib/hosting'

export const runtime = 'nodejs'

const digest = (value: string) => createHash('sha256').update(value).digest()

export async function GET(request: Request) {
  if (!mayRunBackend()) return unavailableBackend()
  const { whatsappWebhookConfiguration } = await import('../../../lib/notification-whatsapp')
  const config = whatsappWebhookConfiguration()
  const query = new URL(request.url).searchParams
  const challenge = query.get('hub.challenge')
  if (!config || query.get('hub.mode') !== 'subscribe' || !challenge || !/^\d{1,64}$/.test(challenge) ||
    !timingSafeEqual(digest(query.get('hub.verify_token') ?? ''), digest(config.verifyToken))) {
    return new Response(null, { status: 403 })
  }
  return new Response(challenge, { headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } })
}

export async function POST(request: Request) {
  if (!mayRunBackend()) return unavailableBackend()
  const { confirmWhatsAppLink, whatsappWebhookConfiguration } = await import('../../../lib/notification-whatsapp')
  const config = whatsappWebhookConfiguration()
  const signature = /^sha256=([a-f0-9]{64})$/.exec(request.headers.get('x-hub-signature-256') ?? '')?.[1]
  const reader = request.body?.getReader()
  if (!config || !signature || !reader) return new Response(null, { status: 403 })
  const hmac = createHmac('sha256', config.secret)
  const decoder = new TextDecoder()
  let raw = ''
  let bytes = 0
  for (;;) {
    const part = await reader.read()
    if (part.done) break
    bytes += part.value.length
    if (bytes > 65_536) {
      await reader.cancel()
      return new Response(null, { status: 413 })
    }
    hmac.update(part.value)
    raw += decoder.decode(part.value, { stream: true })
  }
  if (!timingSafeEqual(hmac.digest(), Buffer.from(signature, 'hex'))) return new Response(null, { status: 403 })
  let body: unknown
  try { body = JSON.parse(raw + decoder.decode()) } catch { return new Response(null, { status: 400 }) }
  confirmWhatsAppLink(body, config.phoneId)
  return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } })
}
