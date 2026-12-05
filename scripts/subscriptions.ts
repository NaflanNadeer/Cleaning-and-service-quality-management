import { db, transaction } from '../lib/db'
import { plans } from '../lib/subscriptions'

const [command, tenant, plan] = process.argv.slice(2)
if (command === 'list') {
  console.table(db.prepare(`
    SELECT t.id, t.name, COALESCE(s.plan,'Starter') AS plan,
    datetime(s.trial_end / 1000,'unixepoch') AS trial_end_utc
    FROM tenants t LEFT JOIN subscriptions s ON s.tenant=t.id
    WHERE t.demo=0 ORDER BY t.name
  `).all())
} else if (command === 'set' && tenant && plan && Object.hasOwn(plans, plan)) {
  transaction(() => {
    if (!db.prepare('SELECT id FROM tenants WHERE id=? AND demo=0').get(tenant)) throw new Error('Workspace unavailable.')
    db.prepare('INSERT INTO subscriptions VALUES(?,?,NULL) ON CONFLICT(tenant) DO UPDATE SET plan=excluded.plan, trial_end=NULL').run(tenant, plan)
    db.prepare('INSERT INTO audit(tenant,actor,action,entry,at) VALUES(?,?,?,?,?)').run(tenant, 'local-platform-operator', 'plan:set:' + plan, tenant, new Date().toISOString())
  })
  console.log('Plan updated.')
} else {
  console.error('Usage: npm run subscriptions -- list | set <tenant-id> <Starter|Professional|Business>')
  process.exitCode = 1
}
db.close()
