import { backup, DatabaseSync } from 'node:sqlite'
import { closeSync, openSync } from 'node:fs'
import { resolve } from 'node:path'
import { db } from '../lib/db'
import { startJob } from '../lib/job-status'

async function main() {
  const destination = process.argv[2]
  if (!destination) throw new Error('Supply a new destination path.')
  if (!(db instanceof DatabaseSync)) throw new Error('For Neon, use its managed backup or pg_dump.')
  const target = resolve(destination)
  const finish = startJob('sqlite-backup')
  let ok = false
  try {
    closeSync(openSync(target, 'wx', 0o600))
    await backup(db, target)
    const copy = new DatabaseSync(target, { readOnly: true })
    try {
      if (copy.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') throw new Error('Backup failed SQLite integrity validation.')
    } finally {
      copy.close()
    }
    ok = true
    console.log('Backup created and passed SQLite quick_check.')
  } finally {
    finish(ok)
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => db.close())
