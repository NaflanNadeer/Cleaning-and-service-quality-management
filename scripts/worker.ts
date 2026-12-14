import { db } from '../lib/db'
import { runScheduledBatch } from '../lib/scheduled-batch'

let delivery: Promise<boolean | void> | undefined
function run() {
  delivery ??= runScheduledBatch('worker').catch(() => console.error('Could not record background job status.')).finally(() => { delivery = undefined })
}
run()
const clock = setInterval(run, 60_000)
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => { clearInterval(clock); await delivery; db.close() })
}
