import { timingSafeEqual } from 'node:crypto'
import { hash } from './auth'
import { entry } from './db'

export function integrationTenant(authorization: string | null, kind: 'accounting-key' | 'compliance-key' | 'quotation-key') {
  const match = /^Bearer ([a-f0-9-]{36})\.([a-f0-9-]{36})\.([a-f0-9]{64})$/.exec(authorization ?? '')
  if (!match) return
  const [, tenant, id, secret] = match
  const key = entry(tenant, id)
  if (key?.kind !== kind || key.status !== 'Active' || !/^[a-f0-9]{64}$/.test(key.data.digest ?? '')) return
  if (timingSafeEqual(Buffer.from(key.data.digest, 'hex'), Buffer.from(hash(secret), 'hex'))) return tenant
}
