import type { FieldData } from './field-work'

type SealedVault = { account: string; revision: string; salt: Uint8Array<ArrayBuffer>; iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer }
export type FieldVault = { data: FieldData; key: CryptoKey; salt: Uint8Array<ArrayBuffer>; revision?: string }

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore, finish: (value: T) => void, tx: IDBTransaction) => void) {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('siteops-field', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('vault')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('Offline storage is in use by another page.'))
  })
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = database.transaction('vault', mode)
      let value: T
      tx.oncomplete = () => resolve(value)
      tx.onabort = () => reject(tx.error ?? new Error('Offline data changed in another tab. Reload before saving.'))
      tx.onerror = () => reject(tx.error)
      run(tx.objectStore('vault'), result => { value = result }, tx)
    })
  } finally { database.close() }
}
function read() {
  return withStore<SealedVault | undefined>('readonly', (store, finish) => {
    const request = store.get('device')
    request.onsuccess = () => finish(request.result)
  })
}
async function derive(passphrase: string, salt: Uint8Array<ArrayBuffer>) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600_000, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}
export async function saveVault(vault: FieldVault): Promise<FieldVault> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const revision = crypto.randomUUID()
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, vault.key, new TextEncoder().encode(JSON.stringify(vault.data)))
  await withStore<void>('readwrite', (store, finish, tx) => {
    const request = store.get('device')
    request.onsuccess = () => {
      if (request.result?.revision !== vault.revision) {
        tx.abort()
        return
      }
      store.put({ account: vault.data.account, revision, salt: vault.salt, iv, ciphertext } satisfies SealedVault, 'device')
      finish()
    }
  })
  return { ...vault, revision }
}
export async function createVault(data: FieldData, passphrase: string) {
  if (passphrase.length < 12 || passphrase.length > 128) throw new Error('Use an offline passphrase of 12 to 128 characters.')
  const salt = crypto.getRandomValues(new Uint8Array(16))
  return saveVault({ data, key: await derive(passphrase, salt), salt })
}
export async function unlockVault(passphrase: string) {
  const stored = await read()
  if (!stored) throw new Error('This browser has no field download.')
  const key = await derive(passphrase, stored.salt)
  let data: FieldData
  try {
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: stored.iv }, key, stored.ciphertext)
    data = JSON.parse(new TextDecoder().decode(plaintext))
  } catch { throw new Error('The offline passphrase is incorrect.') }
  return { data, key, salt: stored.salt, revision: stored.revision }
}
export async function hasVault() {
  return !!await read()
}
export async function deleteVault(account?: string) {
  await withStore<void>('readwrite', (store, finish) => {
    const request = store.get('device')
    request.onsuccess = () => {
      if (!account || request.result?.account === account) store.delete('device')
      finish()
    }
  })
}
