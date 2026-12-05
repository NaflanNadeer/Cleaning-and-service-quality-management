import { db } from './db'

export const plans = {
  Starter: { monthlyQar: 149, sites: 5, employees: 15 },
  Professional: { monthlyQar: 349, sites: 25, employees: 75 },
  Business: { monthlyQar: 799, sites: 100, employees: 250 },
} as const
export type Plan = keyof typeof plans
export const trialLength = 14 * 86_400_000
export function subscription(tenant: string, demo: number) {
  const row = db.prepare('SELECT plan, trial_end AS "trialEnd" FROM subscriptions WHERE tenant=?').get(tenant) as { plan: Plan; trialEnd: number | null } | undefined
  const trial = !!row?.trialEnd && row.trialEnd > Date.now()
  const plan = demo || trial ? 'Business' : row?.plan ?? 'Starter'
  return { plan, ...plans[plan], trialEnd: row?.trialEnd ?? null, trial }
}
