import { DatabaseSync } from 'node:sqlite'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

async function main() {
  const input = process.argv[2]
  if (!input) throw new Error('Supply a standalone backup created with npm run backup.')
  const scratch = await mkdtemp(join(tmpdir(), 'siteops-restore-'))
  try {
    const restored = join(scratch, 'restored.sqlite')
    await copyFile(resolve(input), restored)
    const copy = new DatabaseSync(restored, { readOnly: true })
    try {
      if (copy.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') throw new Error('Database integrity check failed.')
      if (copy.prepare('PRAGMA foreign_key_check').get()) throw new Error('Foreign key integrity check failed.')
      const badEvidence = copy.prepare(`SELECT 1 FROM files f LEFT JOIN entries e ON e.tenant=f.tenant AND e.id=f.entry
        WHERE e.id IS NULL OR length(f.content)=0 LIMIT 1`).get()
      if (badEvidence) throw new Error('Missing attachment record or content.')
      const totals = copy.prepare(`SELECT (SELECT COUNT(*) FROM tenants) AS workspaces,
        (SELECT COUNT(*) FROM entries) AS records, (SELECT COUNT(*) FROM files) AS attachments`).get()
      console.log('Isolated backup restore passed integrity, foreign-key and attachment checks.', totals)
    } finally { copy.close() }
  } finally { await rm(scratch, { recursive: true, force: true }) }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
