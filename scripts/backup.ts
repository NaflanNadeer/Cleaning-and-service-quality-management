import { backup, DatabaseSync } from 'node:sqlite'
import { closeSync, openSync } from 'node:fs'
import { resolve } from 'node:path'
import { db } from '../lib/db'

async function main() {
  const destination = process.argv[2]
  if (!destination) throw new Error('Supply a new destination path.')
  if (!(db instanceof DatabaseSync)) throw new Error('For Neon, use its managed backup or pg_dump.')
  const target = resolve(destination)
  closeSync(openSync(target, 'wx', 0o600))
  await backup(db, target)
  const copy = new DatabaseSync(target, { readOnly: true })
  try {
    const result = copy.prepare('PRAGMA quick_check').get()
    if (result?.quick_check !== 'ok') throw new Error('Backup failed SQLite integrity validation.')
    console.log('Backup created and passed SQLite quick_check.')
  } finally {
    copy.close()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => db.close())
