// Plain-language wording for an event's repeat settings, worked out from its first date:
// "The first Saturday", "Repeats every month, on the first Saturday." Russian needs the
// weekday's gender and case, so the phrases are built here rather than in the text catalog.
import { addDays, canonicalTimeZone, eventOccurrences, isLastWeekOfMonth, localDate, validDate, weekOfMonth, weekdayOf } from '../../packages/calendar-core/index.js'
import type { WorkspaceLanguage } from './workspaceLanguage'

type Pattern = 'date' | 'weekday' | 'last-weekday'
type Gender = 'm' | 'f' | 'n'

const EN_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const EN_WEEKS = ['first', 'second', 'third', 'fourth']
// Sunday first, as Date.getUTCDay() counts.
const RU_DAYS = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота']
const RU_DAYS_ACCUSATIVE = ['воскресенье', 'понедельник', 'вторник', 'среду', 'четверг', 'пятницу', 'субботу']
const RU_DAYS_EVERY = ['по воскресеньям', 'по понедельникам', 'по вторникам', 'по средам', 'по четвергам', 'по пятницам', 'по субботам']
const RU_GENDER: Gender[] = ['n', 'm', 'm', 'f', 'm', 'f', 'f']
const RU_WEEKS: Record<Gender, string[]> = {
  m: ['первый', 'второй', 'третий', 'четвёртый'], f: ['первая', 'вторая', 'третья', 'четвёртая'], n: ['первое', 'второе', 'третье', 'четвёртое'],
}
const RU_WEEKS_ACCUSATIVE: Record<Gender, string[]> = { ...RU_WEEKS, f: ['первую', 'вторую', 'третью', 'четвёртую'] }
const RU_LAST: Record<Gender, string> = { m: 'последний', f: 'последняя', n: 'последнее' }
const RU_LAST_ACCUSATIVE: Record<Gender, string> = { ...RU_LAST, f: 'последнюю' }

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
function englishOrdinal(day: number) {
  const tens = day % 100
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[day % 10] || 'th'
  return `${day}${suffix}`
}

/** "The first Saturday", "The last Monday", "The 5th of each month" (and the Russian). */
export function monthlyPatternLabel(startDate: string, pattern: Pattern, language: WorkspaceLanguage) {
  if (!validDate(startDate)) return ''
  const day = Number(startDate.slice(8, 10))
  const weekday = weekdayOf(startDate)
  const week = Math.min(4, weekOfMonth(startDate)) - 1
  const gender = RU_GENDER[weekday]
  if (language === 'ru') {
    if (pattern === 'weekday') return capital(`${RU_WEEKS[gender][week]} ${RU_DAYS[weekday]} месяца`)
    if (pattern === 'last-weekday') return capital(`${RU_LAST[gender]} ${RU_DAYS[weekday]} месяца`)
    return `${day}-е число каждого месяца`
  }
  if (pattern === 'weekday') return `The ${EN_WEEKS[week]} ${EN_DAYS[weekday]}`
  if (pattern === 'last-weekday') return `The last ${EN_DAYS[weekday]}`
  return `The ${englishOrdinal(day)} of each month`
}

/** Whether a pattern still fits a first date ("the last Monday" needs a date in the month's last week). */
export function patternFits(startDate: string, pattern: Pattern) {
  if (pattern === 'weekday') return weekOfMonth(startDate) <= 4
  if (pattern === 'last-weekday') return isLastWeekOfMonth(startDate)
  return true
}

/** "Repeats every month, on the first Saturday." / "Repeats every 2 weeks, on Saturday." */
export function repeatSummary(options: { startDate: string; recurrence: string; interval: number; pattern: Pattern }, language: WorkspaceLanguage) {
  const { startDate, recurrence } = options
  if (!validDate(startDate) || (recurrence !== 'weekly' && recurrence !== 'monthly')) return ''
  const interval = Math.max(1, Math.min(52, Math.round(Number(options.interval) || 1)))
  const weekday = weekdayOf(startDate)
  const pattern = options.pattern || 'date'
  if (language === 'ru') {
    const gender = RU_GENDER[weekday]
    const week = Math.min(4, weekOfMonth(startDate)) - 1
    if (recurrence === 'weekly') return interval === 1 ? `Повторяется каждую неделю, ${RU_DAYS_EVERY[weekday]}.` : `Повторяется раз в ${interval} нед., ${RU_DAYS_EVERY[weekday]}.`
    const when = pattern === 'weekday' ? `в ${RU_WEEKS_ACCUSATIVE[gender][week]} ${RU_DAYS_ACCUSATIVE[weekday]} месяца`
      : pattern === 'last-weekday' ? `в ${RU_LAST_ACCUSATIVE[gender]} ${RU_DAYS_ACCUSATIVE[weekday]} месяца` : `${Number(startDate.slice(8, 10))}-го числа`
    return interval === 1 ? `Повторяется каждый месяц, ${when}.` : `Повторяется раз в ${interval} мес., ${when}.`
  }
  if (recurrence === 'weekly') return `Repeats every ${interval === 1 ? 'week' : `${interval} weeks`}, on ${EN_DAYS[weekday]}.`
  const when = pattern === 'weekday' || pattern === 'last-weekday' ? `on ${monthlyPatternLabel(startDate, pattern, 'en').replace(/^The/, 'the')}`
    : `on the ${englishOrdinal(Number(startDate.slice(8, 10)))}`
  return `Repeats every ${interval === 1 ? 'month' : `${interval} months`}, ${when}.`
}

const WINDOW_DAYS = 62

/** The next few dates a repeating event will really have (from today, or its first date if later), worked out as the calendar does. */
export function nextDates(event: Record<string, any>, today: string, count = 4) {
  const zone = canonicalTimeZone(event.timeZone) || 'UTC'
  if (!event.startsAt || !Number.isFinite(Date.parse(event.startsAt)) || !validDate(today)) return []
  const first = localDate(event.startsAt, zone)
  const found: Array<Record<string, any>> = []
  // Up to about four years ahead, two months at a time (the calendar's own limit per call).
  for (let from = first > today ? first : today, step = 0; found.length < count && step < 24; step++, from = addDays(from, WINDOW_DAYS + 1)) {
    found.push(...eventOccurrences({ ...event, id: 'preview' }, from, addDays(from, WINDOW_DAYS), { includeCancelled: true }))
  }
  // A long event can reach into the next window; keep each date once.
  return found.filter((item, index) => found.findIndex(other => other.instanceId === item.instanceId) === index).slice(0, count)
}
