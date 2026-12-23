// Reads what the song report counts: the church's services in a range of dates, reduced to their
// songs, and the library's songs. Server-only; the counting itself is in songReport.ts.
import type { PayloadRequest } from 'payload'
import { addDays, canonicalTimeZone, localDate } from '../../packages/calendar-core/index.js'
import { reportRange, songsInService, type ReportService, type ReportSong } from './songReport'

export type SongReportData = {
  from: string
  to: string
  today: string
  /** The first service saved on this server; nothing before it can be counted. */
  firstService: string | null
  services: ReportService[]
  songs: ReportSong[]
}

type Doc = Record<string, any>
const PAGE = 25

/** Callers check that the person may see the song report; these reads skip the collections' own rules. */
export async function loadSongReport(req: PayloadRequest, communityId: number, asked: { from?: unknown; to?: unknown }): Promise<SongReportData> {
  const church = await req.payload.findByID({ collection: 'communities', id: communityId, depth: 0, overrideAccess: true, req }) as Doc
  const today = localDate(new Date(), canonicalTimeZone(church?.timeZone) || 'UTC')
  const { from, to } = reportRange(asked.from, asked.to, today)
  const ofChurch = [{ community: { equals: communityId } }, { purpose: { not_equals: 'sermon' } }]

  const [first, library] = await Promise.all([
    req.payload.find({ collection: 'service-documents' as never, depth: 0, limit: 1, sort: 'serviceDate', overrideAccess: true, req,
      select: { serviceDate: true } as never, where: { and: ofChurch } as never }),
    req.payload.find({ collection: 'songs', depth: 0, pagination: false, sort: 'id', overrideAccess: true, showHiddenFields: true, req,
      where: { community: { equals: communityId } },
      select: { syncId: true, title: true, russianTitle: true, alternateTitles: true, authors: true, ccliNumber: true, rightsStatus: true, status: true } as never }),
  ])

  // A service's document holds every slide, so only a few are in memory at a time.
  const services: ReportService[] = []
  for (let page = 1; ; page++) {
    const found = await req.payload.find({ collection: 'service-documents' as never, depth: 0, limit: PAGE, page, sort: ['serviceDate', 'id'], overrideAccess: true, showHiddenFields: true, req,
      select: { syncId: true, title: true, serviceDate: true, status: true, documentSource: true } as never,
      where: { and: [...ofChurch, { serviceDate: { greater_than_equal: `${from}T00:00:00.000Z` } }, { serviceDate: { less_than: `${addDays(to, 1)}T00:00:00.000Z` } }] } as never })
    for (const doc of found.docs as Doc[]) {
      services.push({ id: Number(doc.id), syncId: String(doc.syncId || ''), date: String(doc.serviceDate).slice(0, 10), title: String(doc.title || ''),
        status: String(doc.status || ''), songs: songsInService(doc.documentSource) })
    }
    if (!found.hasNextPage) break
  }

  const songs = (library.docs as Doc[]).map((song): ReportSong => ({
    id: Number(song.id), syncId: String(song.syncId || ''), title: String(song.title || ''), russianTitle: String(song.russianTitle || ''),
    alternateTitles: (song.alternateTitles || []).map(String), authors: (song.authors || []).map(String), ccliNumber: String(song.ccliNumber || ''),
    rightsStatus: String(song.rightsStatus || 'needs-review'), archived: song.status === 'archived',
  }))
  const firstDate = (first.docs[0] as Doc | undefined)?.serviceDate
  return { from, to, today, firstService: firstDate ? String(firstDate).slice(0, 10) : null, services, songs }
}
