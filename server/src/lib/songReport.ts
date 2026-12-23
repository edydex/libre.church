// The song report: which songs the church's services put on the screens, and on how many days, for
// filling in CCLI's report by hand. Pure counting, shared by the page and its tests; the page's data
// is read in songReportData.ts.
//
// The count is what the saved services hold, not a recording of the screens. A song counts once a
// day, however often it was used that day, and only when its words are in the service.
import { csvFile } from './csv'

/** One song in one service: the library entry it came from (when known) and the title it was shown under. */
export type ServiceSong = { syncId: string | null; title: string }

export type ReportService = {
  id: number
  syncId: string
  /** YYYY-MM-DD */
  date: string
  title: string
  status: string
  songs: ServiceSong[]
}

export type ReportSong = {
  id: number
  syncId: string
  title: string
  russianTitle: string
  alternateTitles: string[]
  authors: string[]
  ccliNumber: string
  rightsStatus: string
  archived: boolean
}

export type ReportRow = {
  key: string
  ccliNumber: string
  /** The library entries behind this row: more than one when two entries carry the same CCLI number. */
  songs: ReportSong[]
  dates: string[]
  /** Days found by the song's title, because that service's copy was not added from the library. */
  datesByTitle: string[]
}

export type UnknownSong = { title: string; dates: string[] }

export type SongReport = {
  /** Songs with a CCLI number, most used first: these are typed into CCLI's report. */
  numbered: ReportRow[]
  /** Songs that need a CCLI number, or to be marked public domain. */
  unnumbered: ReportRow[]
  publicDomain: ReportRow[]
  /** Songs typed into a service that match nothing in the library. */
  unknown: UnknownSong[]
}

type Item = {
  kind?: string; title?: string; childIds?: string[]; operatorNotes?: string
  arrangement?: unknown[]; variants?: Record<string, { resourceId?: string } | undefined>
}
type Project = {
  items?: Record<string, Item>; rootItemIds?: string[]
  resources?: Record<string, { origin?: { provider?: string; providerId?: string; itemId?: string } } | undefined>
}

const clean = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim()

/** The library entry a service's song was added from: its note, else the copy it still shows. */
function librarySyncId(item: Item, project: Project) {
  const noted = /From Community song ([A-Za-z0-9][A-Za-z0-9._:-]{0,127}) v\d+/.exec(String(item.operatorNotes || ''))
  if (noted) return noted[1]
  for (const variant of Object.values(item.variants || {})) {
    const origin = variant?.resourceId ? project.resources?.[variant.resourceId]?.origin : null
    if (origin?.provider === 'heritage-community' && origin.providerId === 'song-library' && origin.itemId) return String(origin.itemId)
  }
  return null
}

/** The songs whose words a service shows, each once. Empty when the document can't be read. */
export function songsInService(source: unknown): ServiceSong[] {
  let project: Project | undefined
  try { project = (typeof source === 'string' ? JSON.parse(source) : source as any)?.project } catch { return [] }
  const items = project?.items || {}
  const found = new Map<string, ServiceSong>()
  const seen = new Set<string>()
  const queue = [...(project?.rootItemIds || [])]
  while (queue.length) {
    const id = queue.shift()!
    const item = items[id]
    if (!item || seen.has(id)) continue
    seen.add(id)
    queue.unshift(...(item.childIds || []))
    // A title slide on its own shows no lyrics.
    if (item.kind !== 'song' || (Array.isArray(item.arrangement) && !item.arrangement.length)) continue
    const syncId = librarySyncId(item, project!)
    const title = clean(item.title)
    if (!syncId && !titleKey(title)) continue
    const key = syncId ? `id:${syncId}` : `title:${titleKey(title)}`
    if (!found.has(key)) found.set(key, { syncId, title })
  }
  return [...found.values()]
}

/** Titles compare without case, punctuation or ё/е differences. */
export function titleKey(value: string) {
  return value.normalize('NFKC').toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

/** "English title / Русское название" is two titles of one song. */
const titleKeys = (value: string) => [...new Set([value, ...value.split(/\s+\/\s+/)].map(titleKey).filter(Boolean))]

/** Finds the library song a service's song means. */
export function songMatcher(library: ReportSong[]) {
  const bySyncId = new Map(library.map(song => [song.syncId, song]))
  const byTitle = new Map<string, Set<ReportSong>>()
  for (const song of library) {
    for (const key of new Set([song.title, song.russianTitle, ...song.alternateTitles].flatMap(titleKeys))) {
      const songs = byTitle.get(key) || new Set<ReportSong>()
      byTitle.set(key, songs.add(song))
    }
  }
  return (entry: ServiceSong): { song: ReportSong; byTitle: boolean } | null => {
    const linked = entry.syncId ? bySyncId.get(entry.syncId) : null
    if (linked) return { song: linked, byTitle: false }
    // Only a title that means one song: a title two songs share is left for a person to sort out.
    const candidates = [...new Set(titleKeys(entry.title).flatMap(key => [...(byTitle.get(key) || [])]))]
    const active = candidates.filter(song => !song.archived)
    const choices = active.length ? active : candidates
    const numbers = new Set(choices.map(song => ccliDigits(song.ccliNumber)))
    if (!choices.length || (choices.length > 1 && (numbers.size > 1 || numbers.has('')))) return null
    return { song: choices[0], byTitle: true }
  }
}

/** CCLI song numbers are digits; people also type "CCLI #1234567" or spaces. */
export const ccliDigits = (value: string) => String(value || '').replace(/\D+/g, '').replace(/^0+/, '')

/** Archived and cancelled services start out of the count; a person can still put one back. */
export const countedByDefault = (service: Pick<ReportService, 'status'>) => service.status !== 'archived' && service.status !== 'cancelled'

export type CountChoices = { on: number[]; off: number[] }

export function isCounted(service: ReportService, choices: CountChoices) {
  if (choices.off.includes(service.id)) return false
  return choices.on.includes(service.id) || countedByDefault(service)
}

export function buildSongReport(services: ReportService[], library: ReportSong[]): SongReport {
  const match = songMatcher(library)
  const rows = new Map<string, { ccliNumber: string; uses: Map<ReportSong, number>; dates: Set<string>; linked: Set<string> }>()
  const unknown = new Map<string, { title: string; dates: Set<string> }>()
  for (const service of services) {
    for (const entry of service.songs) {
      const matched = match(entry)
      if (!matched) {
        const key = titleKey(entry.title)
        const row = unknown.get(key) || { title: entry.title, dates: new Set<string>() }
        row.dates.add(service.date)
        unknown.set(key, row)
        continue
      }
      const { song, byTitle } = matched
      const number = ccliDigits(song.ccliNumber)
      // CCLI counts by its number, so two library entries of one song share a row. A public domain
      // song keeps its own row even with a number: it isn't reported.
      const key = number && song.rightsStatus !== 'public-domain' ? `ccli:${number}` : `song:${song.id}`
      const row = rows.get(key) || { ccliNumber: number, uses: new Map(), dates: new Set<string>(), linked: new Set<string>() }
      row.uses.set(song, (row.uses.get(song) || 0) + 1)
      row.dates.add(service.date)
      if (!byTitle) row.linked.add(service.date)
      rows.set(key, row)
    }
  }
  const report: SongReport = { numbered: [], unnumbered: [], publicDomain: [],
    unknown: [...unknown.values()].map(row => ({ title: row.title, dates: [...row.dates].sort() })).sort((a, b) => a.title.localeCompare(b.title)) }
  for (const [key, row] of rows) {
    const songs = [...row.uses].sort((a, b) => b[1] - a[1] || a[0].id - b[0].id).map(([song]) => song)
    const dates = [...row.dates].sort()
    const result: ReportRow = { key, ccliNumber: row.ccliNumber, songs, dates, datesByTitle: dates.filter(date => !row.linked.has(date)) }
    if (songs[0].rightsStatus === 'public-domain') report.publicDomain.push(result)
    else if (row.ccliNumber) report.numbered.push(result)
    else report.unnumbered.push(result)
  }
  const order = (a: ReportRow, b: ReportRow) => b.dates.length - a.dates.length || songTitle(a.songs[0]).localeCompare(songTitle(b.songs[0]))
  report.numbered.sort(order)
  report.unnumbered.sort(order)
  report.publicDomain.sort(order)
  return report
}

/** Both titles, the English one first, as the library's own lists show them. */
export function songTitle(song: Pick<ReportSong, 'title' | 'russianTitle'>) {
  const titles = [clean(song.title), clean(song.russianTitle)].filter(Boolean)
  return titles.filter((title, index) => titles.findIndex(other => titleKey(other) === titleKey(title)) === index).join(' / ')
}

/**
 * Services saved twice: the same songs as another service up to three days earlier. Copying a service to
 * try something, or saving it under a second date, leaves both in the list, and both would count.
 */
export function repeatedServices(services: ReportService[]) {
  const repeats = new Map<number, string>()
  const signature = (service: ReportService) => service.songs.map(song => song.syncId || titleKey(song.title)).sort().join('|')
  const ordered = [...services].filter(service => service.songs.length > 1).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
  ordered.forEach((service, index) => {
    const earlier = ordered.slice(0, index).reverse().find(other => signature(other) === signature(service)
      && dayNumber(service.date) - dayNumber(other.date) <= 3 && other.date !== service.date)
    if (earlier) repeats.set(service.id, earlier.date)
  })
  return repeats
}

const dayNumber = (date: string) => Math.round(Date.parse(`${date}T00:00:00Z`) / 86400000)
const dayText = (day: number) => new Date(day * 86400000).toISOString().slice(0, 10)

/** Weeks (named by their Sunday) in the range with no counted song, so a missing service is noticed. */
export function weeksWithoutSongs(counted: ReportService[], from: string, to: string) {
  const weekOf = (day: number) => day - (day + 4) % 7 // Day 0 was a Thursday.
  const withSongs = new Set(counted.filter(service => service.songs.length).map(service => weekOf(dayNumber(service.date))))
  const weeks: string[] = []
  const first = dayNumber(from)
  for (let week = weekOf(first + 6); week <= dayNumber(to); week += 7) if (!withSongs.has(week)) weeks.push(dayText(week))
  return weeks
}

const isDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && dayText(dayNumber(value)) === value

/** The asked-for dates, never past today (a later service hasn't happened); six months when none are given. */
export function reportRange(from: unknown, to: unknown, today: string) {
  const [year, month] = today.split('-').map(Number)
  let start = isDate(from) ? from : new Date(Date.UTC(year, month - 6, 1)).toISOString().slice(0, 10)
  let end = isDate(to) ? to : today
  if (start > end) [start, end] = [end, start]
  if (end > today) end = today
  if (start > end) start = end
  return { from: start, to: end }
}

/** A date for the page. Russian years lose their "г.", which would end a sentence with two periods. */
export function reportDate(value: string, language: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat(language === 'ru' ? 'ru' : 'en-US', { ...options, timeZone: 'UTC' }).format(new Date(`${value}T12:00:00Z`)).replace(/\s+г\.$/, '')
}

/** "28,31" from the page's address. */
export const idList = (value: unknown) => [...new Set(String(Array.isArray(value) ? value.join(',') : value ?? '').split(',')
  .map(Number).filter(id => Number.isSafeInteger(id) && id > 0))].slice(0, 500)

export type CsvLabels = Record<'number' | 'title' | 'authors' | 'digital' | 'print' | 'record' | 'translate' | 'dates' | 'note' | 'noNumber' | 'notInLibrary', string>

/** One line per song. Print, Record and Translate stay empty: a service can't say how often those happened. */
export function songReportCsv(report: SongReport, label: CsvLabels) {
  const line = (row: ReportRow, note: string) => [row.ccliNumber, songTitle(row.songs[0]), row.songs[0].authors.join(', '),
    row.dates.length, '', '', '', row.dates.join('; '), note]
  return csvFile([
    [label.number, label.title, label.authors, label.digital, label.print, label.record, label.translate, label.dates, label.note],
    ...report.numbered.map(row => line(row, '')),
    ...report.unnumbered.map(row => line(row, label.noNumber)),
    ...report.unknown.map(row => ['', row.title, '', row.dates.length, '', '', '', row.dates.join('; '), label.notInLibrary]),
  ])
}
