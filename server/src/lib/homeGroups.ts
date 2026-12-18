// Home groups: small groups that meet weekly at a leader's discretion. Each
// leader marks, week by week, whether the group meets, with an optional
// public note ("Pavel's house, 7pm"). Pure helpers shared by the workspace,
// the website and the endpoints.
import { addDays } from '../../packages/calendar-core/index.js'
import { refId } from './serving'

export const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const
export type Weekday = typeof WEEKDAYS[number]
export const AUDIENCES = ['all', 'young-adults', 'teens'] as const
export type Audience = typeof AUDIENCES[number]
export const MEETING_STATUSES = ['meeting', 'not-meeting'] as const
export type MeetingStatus = typeof MEETING_STATUSES[number]
export const NOTE_LIMIT = 140
/** Leaders can answer for the next few meetings. */
export const WEEKS_AHEAD = 4

export type HomeGroupRecord = {
  id: number; name: string; weekday: Weekday; audience?: Audience | null; description?: string | null
  leaders?: Array<number | { id: number }> | null; showOnWebsite?: boolean | null; active?: boolean | null
}
export type GroupWeekRecord = { id: number; group: number | { id: number }; date: string; status: MeetingStatus; note?: string | null }

const weekdayIndex = (weekday: Weekday) => WEEKDAYS.indexOf(weekday)

/** The group's next meeting dates, starting today when today is its day. */
export function upcomingMeetingDates(weekday: Weekday, today: string, count = WEEKS_AHEAD) {
  const target = weekdayIndex(weekday)
  if (target < 0) return []
  const offset = (target - new Date(`${today}T12:00:00Z`).getUTCDay() + 7) % 7
  return Array.from({ length: count }, (_, index) => addDays(today, offset + index * 7))
}

/** "meeting" or "not-meeting" as the leader said, or "unknown" when nobody has said yet. */
export function weekStatus(groupId: number, date: string, weeks: GroupWeekRecord[]) {
  const row = weeks.find(week => refId(week.group) === groupId && week.date === date)
  return { status: (row?.status || 'unknown') as MeetingStatus | 'unknown', note: row?.note || null }
}

export function cleanGroupNote(value: unknown) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, NOTE_LIMIT) || null : null
}

export function leaderIds(group: HomeGroupRecord) {
  return (group.leaders || []).map(value => refId(value)).filter((id): id is number => id != null)
}

/** By weekday (Sunday first), then by name. */
export function sortGroups<T extends HomeGroupRecord>(groups: T[]) {
  return [...groups].sort((a, b) => weekdayIndex(a.weekday) - weekdayIndex(b.weekday)
    || String(a.name).localeCompare(String(b.name)))
}

export type VisitRequest = { name: string; contact: string; message: string | null; language: string }

/** A visitor's "I'd like to visit" request: a name and a way to reach them (email or phone). */
export function normalizeVisitRequest(body: unknown): VisitRequest | string {
  const value = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const name = typeof value.name === 'string' ? value.name.replace(/\s+/g, ' ').trim().slice(0, 100) : ''
  const contact = typeof value.contact === 'string' ? value.contact.trim().slice(0, 200) : ''
  if (!name) return 'Please enter your name.'
  if (!/@/.test(contact) && (contact.match(/\d/g) || []).length < 7) return 'Please enter an email address or a phone number.'
  const message = typeof value.message === 'string' ? value.message.trim().slice(0, 1000) || null : null
  const language = value.language === 'ru' ? 'ru' : 'en'
  return { name, contact, message, language }
}
