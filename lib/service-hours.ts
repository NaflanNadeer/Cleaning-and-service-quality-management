const minute = 60_000
const day = 86_400_000
// Qatar uses UTC+03:00 year-round.
const qatarOffset = 3 * 60 * minute

export function hourMinutes(value: string) {
  const [hour, minutes] = value.split(':').map(Number)
  return hour * 60 + minutes
}
export type ServiceHours = { opens: string; closes: string; weekdays: string; closures: { start: string; end: string }[] }
export function serviceDeadline(from: number, minutes: number, hours?: ServiceHours) {
  if (!hours) return new Date(from + minutes * minute).toISOString()
  const start = hourMinutes(hours.opens) * minute
  const end = hourMinutes(hours.closes) * minute
  const days = new Set(hours.weekdays.split(',').map(Number))
  const closures = hours.closures.map(({ start, end }) => ({
    first: Date.parse(start + 'T00:00:00Z'), last: Date.parse(end + 'T00:00:00Z'),
  }))
  const local = from + qatarOffset
  let midnight = Math.floor(local / day) * day
  let remaining = minutes * minute
  while (remaining > 0) {
    const blockedUntil = closures.reduce((latest, closure) => midnight >= closure.first && midnight <= closure.last ? Math.max(latest, closure.last) : latest, -Infinity)
    if (Number.isFinite(blockedUntil)) {
      midnight = blockedUntil + day
      continue
    }
    if (days.has(new Date(midnight).getUTCDay() || 7)) {
      const opensAt = Math.max(midnight + start, local)
      const available = midnight + end - opensAt
      if (available >= remaining) return new Date(opensAt + remaining - qatarOffset).toISOString()
      if (available > 0) remaining -= available
    }
    midnight += day
  }
  throw new Error('Invalid SLA duration.')
}
