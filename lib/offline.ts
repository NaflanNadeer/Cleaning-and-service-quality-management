import type { ChecklistAnswer } from './checklists'
type PendingCompletion = { key: string; account: string; id: string; answers: ChecklistAnswer[]; created: number }
const day = 86_400_000

function openQueue(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('siteops-operations', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('completions', { keyPath: 'key' })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('The offline queue is unavailable.'))
  })
}
async function query<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await openQueue()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('completions', mode)
      const request = operation(tx.objectStore('completions'))
      tx.oncomplete = () => resolve(request.result)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error ?? new Error('Offline storage transaction was aborted.'))
    })
  } finally {
    db.close()
  }
}
export async function queueCompletion(account: string, id: string, answers: ChecklistAnswer[]) {
  const record: PendingCompletion = { key: account + ':' + id, account, id, answers, created: Date.now() }
  await query('readwrite', store => store.put(record))
}
export async function pendingCompletions(account: string) {
  const records: PendingCompletion[] = await query('readonly', store => store.getAll())
  const old = records.filter(record => Date.now() - record.created > day)
  await Promise.all(old.map(record => removeCompletion(record.key)))
  return records.filter(record => record.account === account && Date.now() - record.created <= day)
}
export async function removeCompletion(key: string) {
  await query('readwrite', store => store.delete(key))
}
export async function clearCompletions(account: string) {
  const rows = await pendingCompletions(account)
  await Promise.all(rows.map(row => removeCompletion(row.key)))
}
