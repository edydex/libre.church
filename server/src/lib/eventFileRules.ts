// Event file rules that the browser needs too (no Node imports here): who sees which file,
// which kinds of file are allowed, and how big they may be.

export const EVENT_FILE_VISIBILITIES = ['event', 'members', 'leaders', 'private'] as const
export type EventFileVisibility = typeof EVENT_FILE_VISIBILITIES[number]
export const EVENT_FILES_DIR = 'media/event-files'
export const EVENT_FILE_MAX_BYTES = 50 * 1024 * 1024
export const DOWNLOAD_LINK_SECONDS = 12 * 60 * 60

/**
 * Documents, pictures, audio and video people open with their own apps. Nothing a browser would
 * run as part of this site (HTML, SVG, scripts), so a file can never act as the church's website.
 */
export const EVENT_FILE_TYPES = [
  'application/pdf', 'text/plain', 'text/csv', 'application/rtf',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.oasis.opendocument.text', 'application/vnd.oasis.opendocument.spreadsheet', 'application/vnd.oasis.opendocument.presentation',
  'application/zip', 'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/heif',
  'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/wav', 'video/mp4', 'video/quicktime',
]

/** manager: owner, administrator or leader. admin: owner, administrator or the server administrator. */
export type Viewer = { authenticated: boolean; manager: boolean; admin?: boolean; userId?: number | string | null }

/** Which levels a viewer may download: everyone "event", members also "members", leaders also "leaders". */
export function visibilitiesFor(viewer: Viewer): EventFileVisibility[] {
  if (viewer.manager || viewer.admin) return ['event', 'members', 'leaders']
  return viewer.authenticated ? ['event', 'members'] : ['event']
}

type FileRow = { id: number | string; title?: string | null; filename?: string | null; filesize?: number | null; mimeType?: string | null
  visibility?: string | null; date?: string | null; uploadedBy?: unknown }

const uploaderOf = (row: FileRow) => row.uploadedBy && typeof row.uploadedBy === 'object' ? (row.uploadedBy as { id?: unknown }).id : row.uploadedBy

/**
 * Private files: church owners and administrators, the server administrator, and the leader who
 * uploaded them while they are still a leader (someone moved back to Basic loses them).
 */
export function canSeePrivate(viewer: Viewer, row: FileRow) {
  return Boolean(viewer.admin || (viewer.manager && viewer.userId != null && uploaderOf(row) != null && String(uploaderOf(row)) === String(viewer.userId)))
}

/** The files shown on one date of an event: files for every date, plus files for that date. */
export function filesFor(rows: FileRow[], viewer: Viewer, date: string | null) {
  const allowed = new Set<string>(visibilitiesFor(viewer))
  return rows.filter(row => (allowed.has(String(row.visibility || 'event')) || (row.visibility === 'private' && canSeePrivate(viewer, row)))
    && (!row.date || row.date === date))
}

export function readableSize(bytes: number | null | undefined) {
  const value = Number(bytes) || 0
  if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(value >= 10 * 1024 * 1024 ? 0 : 1)} MB`
  if (value >= 1024) return `${Math.round(value / 1024)} KB`
  return `${value} B`
}
