import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export function googleConfig() {
  const { SITEOPS_GOOGLE_CLIENT_ID: clientId, SITEOPS_GOOGLE_CLIENT_SECRET: secret, SITEOPS_PUBLIC_URL: site } = process.env
  if (!clientId || !secret || !site) return
  const origin = new URL(site)
  if (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(origin.hostname))) return
  return { clientId, secret, origin: origin.origin, redirect: origin.origin + '/api/siteops?google-callback=1' }
}

export function googleStart(config: NonNullable<ReturnType<typeof googleConfig>>) {
  const state = randomBytes(32).toString('base64url')
  const verifier = randomBytes(48).toString('base64url')
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  url.search = new URLSearchParams({
    client_id: config.clientId, redirect_uri: config.redirect, response_type: 'code', scope: 'openid email',
    state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString()
  return { state, verifier, url: url.href }
}

export async function googleIdentity(config: NonNullable<ReturnType<typeof googleConfig>>, code: string, verifier: string) {
  const token = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({
      code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: config.redirect,
      client_id: config.clientId, client_secret: config.secret,
    }),
  })
  if (!token.ok) return
  const { access_token: access } = await token.json()
  if (typeof access !== 'string' || !access) return
  const response = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: 'Bearer ' + access }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) return
  const { sub, email, email_verified } = await response.json()
  if (typeof sub === 'string' && sub.length > 0 && sub.length <= 255 && typeof email === 'string' && email_verified === true) {
    return { sub, email: email.toLowerCase() }
  }
}

export function googleState(secret: string, state: string, verifier: string, link: string) {
  const body = [state, verifier, link, Date.now() + 300_000].join('.')
  return body + '.' + createHmac('sha256', secret).update(body).digest('hex')
}

export function validateGoogleState(secret: string, value: string) {
  const [state, verifier, link, expires, signature, extra] = value.split('.')
  if (extra !== undefined || !state || !verifier || !expires || !/^[a-f0-9]{64}$/.test(signature ?? '') ||
    !Number.isSafeInteger(Number(expires)) || Number(expires) <= Date.now()) return
  const expected = createHmac('sha256', secret).update([state, verifier, link, expires].join('.')).digest()
  if (timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return { state, verifier, link }
}
