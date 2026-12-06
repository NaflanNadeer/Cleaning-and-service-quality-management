import { reconcileAutomaticPayment } from '../../../lib/automatic-payments'
import { verifyWebhook, reconcileCheckout } from '../../../lib/checkout'

export async function POST(request: Request) {
  const signature = request.headers.get('stripe-signature')
  const reader = request.body?.getReader()
  if (!signature || !reader) return new Response(null, { status: 400 })
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const part = await reader.read()
    if (part.done) break
    size += part.value.byteLength
    if (size > 128_000) {
      await reader.cancel()
      return new Response(null, { status: 413 })
    }
    chunks.push(part.value)
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!verifyWebhook(raw, signature)) return new Response(null, { status: 400 })
  let event
  try { event = JSON.parse(raw) } catch { return new Response(null, { status: 400 }) }
  if (!event || typeof event.type !== 'string') return new Response(null, { status: 400 })
  reconcileCheckout(event)
  await reconcileAutomaticPayment(event)
  return Response.json({ received: true })
}
