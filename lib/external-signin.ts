import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export type ExternalProvider = 'google' | 'microsoft'

export function externalConfig(provider: ExternalProvider) {
  const microsoft = provider === 'microsoft'
  const site = process.env.SITEOPS_PUBLIC_URL
  const clientId = microsoft ? process.env.SITEOPS_MICROSOFT_CLIENT_ID : process.env.SITEOPS_GOOGLE_CLIENT_ID
  const secret = microsoft ? process.env.SITEOPS_MICROSOFT_CLIENT_SECRET : process.env.SITEOPS_GOOGLE_CLIENT_SECRET
  const tenant = microsoft ? process.env.SITEOPS_MICROSOFT_TENANT_ID?.toLowerCase() : undefined
  if (!clientId || !secret || !site || (microsoft && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(tenant ?? ''))) return
  const origin = new URL(site)
  if (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(origin.hostname))) return
  const authority = 'https://login.microsoftonline.com/' + tenant + '/oauth2/v2.0/'
  return {
    provider, tenant, clientId, secret, origin: origin.origin, redirect: origin.origin + '/api/siteops?' + provider + '-callback=1',
    authorize: microsoft ? authority + 'authorize' : 'https://accounts.google.com/o/oauth2/v2/auth',
    token: microsoft ? authority + 'token' : 'https://oauth2.googleapis.com/token',
    userInfo: microsoft ? 'https://graph.microsoft.com/oidc/userinfo' : 'https://openidconnect.googleapis.com/v1/userinfo',
  }
}

type Config = NonNullable<ReturnType<typeof externalConfig>>

export function externalStart(config: Config) {
  const state = randomBytes(32).toString('base64url')
  const verifier = randomBytes(48).toString('base64url')
  const url = new URL(config.authorize)
  url.search = new URLSearchParams({
    client_id: config.clientId, redirect_uri: config.redirect, response_type: 'code', scope: config.provider === 'microsoft' ? 'openid profile email' : 'openid email',
    state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString()
  return { state, verifier, url: url.href }
}

export async function externalIdentity(config: Config, code: string, verifier: string) {
  const token = await fetch(config.token, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({
      code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: config.redirect,
      client_id: config.clientId, client_secret: config.secret,
    }),
  })
  if (!token.ok) return
  const { access_token: access } = await token.json()
  if (typeof access !== 'string' || !access) return
  const response = await fetch(config.userInfo, {
    headers: { Authorization: 'Bearer ' + access }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) return
  const { sub, email, email_verified } = await response.json()
  if (typeof sub !== 'string' || !sub || sub.length > 255 || typeof email !== 'string' || !email) return
  if (config.provider === 'google' && email_verified !== true) return
  return { sub: config.tenant ? config.tenant + ':' + sub : sub, email: email.toLowerCase() }
}

export function externalState(secret: string, state: string, verifier: string, link: string) {
  const body = [state, verifier, link, Date.now() + 300_000].join('.')
  return body + '.' + createHmac('sha256', secret).update(body).digest('hex')
}

export function validateExternalState(secret: string, value: string) {
  const [state, verifier, link, expires, signature, extra] = value.split('.')
  if (extra !== undefined || !state || !verifier || !expires || !/^[a-f0-9]{64}$/.test(signature ?? '') ||
    !Number.isSafeInteger(Number(expires)) || Number(expires) <= Date.now()) return
  const expected = createHmac('sha256', secret).update([state, verifier, link, expires].join('.')).digest()
  if (timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return { state, verifier, link }
}
