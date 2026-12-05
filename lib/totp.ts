import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { db } from './db'

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export function newTotpSecret() {
  const bits = [...randomBytes(20)].map(byte => byte.toString(2).padStart(8, '0')).join('')
  return bits.match(/.{5}/g)!.map(group => alphabet[parseInt(group, 2)]).join('')
}

export function totp(secret: string, counter: number) {
  const bits = [...secret].map(symbol => alphabet.indexOf(symbol).toString(2).padStart(5, '0')).join('')
  const key = Buffer.from(bits.match(/.{8}/g)!.map(group => parseInt(group, 2)))
  const message = Buffer.alloc(8)
  message.writeBigUInt64BE(BigInt(counter))
  const digest = createHmac('sha1', key).update(message).digest()
  const offset = digest[19] & 15
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}
export function verifyTotp(secret: string, value: unknown, after: number) {
  if (typeof value !== 'string' || !/^\d{6}$/.test(value)) return null
  const now = Math.floor(Date.now() / 30_000)
  return [now, now - 1, now + 1].find(step => step > after && timingSafeEqual(Buffer.from(totp(secret, step)), Buffer.from(value))) ?? null
}

export function useSecondFactor(account: string, value: unknown) {
  const row = db.prepare('SELECT secret,last_step AS "lastStep" FROM second_factors WHERE account=? AND enabled=1').get(account) as { secret: string; lastStep: number } | undefined
  if (!row) return true
  const step = verifyTotp(row.secret, value, row.lastStep)
  return step !== null && !!db.prepare('UPDATE second_factors SET last_step=? WHERE account=? AND last_step<?').run(step, account, step).changes
}
