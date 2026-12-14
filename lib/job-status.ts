import { randomUUID } from 'node:crypto'
import { db } from './db'

type Source = 'cron' | 'worker' | 'sqlite-backup'

export function startJob(source: Source) {
  const run = randomUUID()
  const started = new Date().toISOString()
  db.prepare(`INSERT INTO scheduled_job_status(source,run_id,started,result) VALUES(?,?,?,'Running')
    ON CONFLICT(source) DO UPDATE SET run_id=excluded.run_id,started=excluded.started,finished=NULL,result=excluded.result`)
    .run(source, run, started)
  return (ok: boolean) => {
    const finished = new Date().toISOString()
    db.prepare('UPDATE scheduled_job_status SET finished=?,result=? WHERE source=? AND run_id=?')
      .run(finished, ok ? 'Succeeded' : 'Failed', source, run)
    if (ok) db.prepare(`UPDATE scheduled_job_status SET last_success=? WHERE source=? AND started<=?
      AND (last_success IS NULL OR last_success < ?)`).run(finished, source, finished, finished)
  }
}
