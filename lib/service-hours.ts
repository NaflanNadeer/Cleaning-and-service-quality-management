const minute = 60_000
const day = 86_400_000
// Qatar uses UTC+03:00 year-round.
const qatarOffset = 3 * 60 * minute

export function hourMinutes(value: string) {
  const [hour, minutes] = value.split(':').map(Number)
  return hour * 60 + minutes
}
type WeeklyHours = { opens: string; closes: string; weekdays: string }
type CalendarRange = { start: string; end: string }
export type ServiceHours = WeeklyHours & { closures: CalendarRange[]; seasonal?: (WeeklyHours & CalendarRange)[] }
export function serviceDeadline(from: number, minutes: number, hours?: ServiceHours) {
  if (!hours) return new Date(from + minutes * minute).toISOString()
  const calendarDate = (value: string) => Date.parse(value + 'T00:00:00Z')
  const window = ({ opens, closes, weekdays }: WeeklyHours) => ({
    opens: hourMinutes(opens) * minute, closes: hourMinutes(closes) * minute, days: new Set(weekdays.split(',').map(Number)),
  })
  const standard = window(hours)
  const seasonal = hours.seasonal?.map(rule => ({ ...window(rule), first: calendarDate(rule.start), last: calendarDate(rule.end) })) ?? []
  const closures = hours.closures.map(({ start, end }) => ({ first: calendarDate(start), last: calendarDate(end) }))
  const local = from + qatarOffset
  let midnight = Math.floor(local / day) * day
  let remaining = minutes * minute
  while (remaining > 0) {
    const blockedUntil = closures.reduce((latest, closure) => midnight >= closure.first && midnight <= closure.last ? Math.max(latest, closure.last) : latest, -Infinity)
    if (Number.isFinite(blockedUntil)) {
      midnight = blockedUntil + day
      continue
    }
    const hoursToday = seasonal.find(rule => midnight >= rule.first && midnight <= rule.last) ?? standard
    if (hoursToday.days.has(new Date(midnight).getUTCDay() || 7)) {
      const opensAt = Math.max(midnight + hoursToday.opens, local)
      const available = midnight + hoursToday.closes - opensAt
      if (available >= remaining) return new Date(opensAt + remaining - qatarOffset).toISOString()
      if (available > 0) remaining -= available
    }
    midnight += day
  }
  throw new Error('Invalid SLA duration.')
}
