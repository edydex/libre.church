export function canonicalTimeZone(zone: unknown): string
export function formatEventTime(value: string, zone?: string): string
export function eventPagePath(event: Record<string, any>): string
export function validTimeZone(zone: unknown): boolean
export function zonedParts(value: string | number | Date, zone?: string): Record<string, string>
export function localDate(value: string | number | Date, zone?: string): string
export function localDateTime(value: string | number | Date, zone?: string): string
export function validDate(value: unknown): boolean
export function addDays(date: string, days: number): string
export function localToInstant(value: string, zone?: string): string
export function shiftMonth(month: string, amount: number): string
export function monthDays(month: string): string[]
export function eventDateRange(event: Record<string, any>, zone?: string): { start: string; end: string } | null
export function eventIncludesDate(event: Record<string, any>, date: string, zone?: string): boolean
export function calendarWeeks(month: string, events: Array<Record<string, any>>, zone?: string): Array<{ dates: string[]; lanes: number; entries: Array<{ event: Record<string, any>; start: number; end: number; lane: number; continuesBefore: boolean; continuesAfter: boolean }> }>
export function eventIsPublic(event: Record<string, any>, defaultVisibility?: string): boolean
export function eventOccurrences(event: Record<string, any>, from: string, to: string, options?: { includeCancelled?: boolean }): Array<Record<string, any>>
export function validTimeOfDay(value: unknown): boolean
export function dateException(event: Record<string, any>, date: string): Record<string, any> | null
export const COMMON_TIME_ZONES: string[]
export function allTimeZones(): string[]
export function timeZoneLabel(zone: unknown, locale?: string, at?: number): string
export function formatEventDate(value: string, zone?: string, locale?: string): string
export function buildIcs(occurrences: Array<Record<string, any>>, options?: { name?: string; timeZone?: string; host?: string; pageUrl?: (event: Record<string, any>) => string; refreshHours?: number; now?: number }): string
export function safeEventUrl(value: unknown): string
export function zeffyForm(value: unknown): { type: string, slug: string, url: string, embedUrl: string | null } | null
export function eventAddress(event: Record<string, any> | null | undefined): string
export function eventPlaceText(event: Record<string, any> | null | undefined): string
export function mapLinks(place: string): { google: string; apple: string }
export function weekdayOf(date: string): number
export function weekOfMonth(date: string): number
export function isLastWeekOfMonth(date: string): boolean
export const MONTHLY_PATTERNS: readonly ['date', 'weekday', 'last-weekday']
export function monthlyPatternChoices(startDate: string): Array<'date' | 'weekday' | 'last-weekday'>
export function listedAsRecurring(event: Record<string, any> | null | undefined): boolean
export function formatEventSpan(event: { startsAt?: string | null; endsAt?: string | null; timeZone?: string | null }, locale?: string): { date: string; time: string }
export function formatEventShort(event: { startsAt?: string | null; endsAt?: string | null; timeZone?: string | null; allDay?: boolean | null }, locale?: string): string
