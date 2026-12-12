// The church's songs and sermons, as the church workspace keeps them. Songs are the church server's
// own song records (the server turns the lyrics into slides); sermons are made and listed through
// the workspace's "Prepare a sermon" requests, and their slides are a service document of their own.
import { churchApi, currentChurch, currentSession } from '../lib/church.js'

/** A request to the church server's records, which explain a refusal in their own way. */
export async function records(path, { method = 'GET', body } = {}) {
  const church = currentChurch(), session = currentSession()
  if (!church || !session) throw new Error('Sign in first.')
  const response = await fetch(`${church.apiBaseUrl}/${path}`, { method, credentials: 'omit', cache: 'no-store',
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), Authorization: `Community ${session.token}` },
    body: body ? JSON.stringify(body) : undefined })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) {
    const first = result.errors?.[0]
    const field = first?.data?.errors?.[0]
    const message = response.status === 403 ? 'Your access does not include this. Ask your church’s administrator.'
      : field?.message ? `${field.label || field.path}: ${field.message}` : first?.message || result.message || 'Something went wrong. Please try again.'
    const error = new Error(message)
    error.status = response.status
    throw error
  }
  return result
}

// ── Songs ────────────────────────────────────────────────────────────────────────────────────────

const LISTED = ['title', 'russianTitle', 'authors', 'songbookVisibility', 'updatedAt']
export const SONG_FIELDS = ['title', 'russianTitle', 'lyrics', 'russianLyrics', 'authors', 'chordSheet', 'russianChordSheet', 'songbookVisibility', 'defaultSongLanguage',
  'tags', 'key', 'tempo', 'alternateTitles', 'description', 'rightsStatus', 'ccliNumber', 'copyright', 'rightsNotes', 'sourceUrl']

/** Every song of the church that isn't archived, by title. */
export async function listSongs() {
  const select = LISTED.map(field => `select[${field}]=true`).join('&')
  const result = await records(`songs?depth=0&limit=2000&sort=title&where[status][not_equals]=archived&${select}`)
  return result.docs.map(song => ({ id: song.id, title: song.title, russianTitle: song.russianTitle || '', authors: song.authors || [], songbook: song.songbookVisibility, updatedAt: song.updatedAt }))
}

export const readSong = id => records(`songs/${encodeURIComponent(id)}?depth=0`)

/** The song as the form shows it: lists as text, missing values empty. */
export function songForm(song = {}) {
  const form = {}
  for (const field of SONG_FIELDS) form[field] = song[field] ?? ''
  form.authors = (song.authors || []).join(', ')
  form.alternateTitles = (song.alternateTitles || []).join(', ')
  form.tags = song.tags || []
  form.songbookVisibility = song.songbookVisibility || 'members'
  form.defaultSongLanguage = song.defaultSongLanguage || 'ru'
  form.rightsStatus = song.rightsStatus || 'needs-review'
  form.tempo = song.tempo == null ? '' : String(song.tempo)
  return form
}

const list = text => String(text || '').split(/[,\n]/).map(part => part.trim()).filter(Boolean)

/** What the server stores for the form (only what changed since the stored song `before`, if given). */
export function songRecord(form, before = null) {
  const record = { ...form, authors: list(form.authors), alternateTitles: list(form.alternateTitles), tempo: form.tempo === '' ? null : Number(form.tempo) }
  for (const field of ['title', 'russianTitle']) record[field] = String(record[field] || '').trim()
  if (!before) return record
  const old = songRecord(songForm(before))
  return Object.fromEntries(Object.entries(record).filter(([field, value]) => JSON.stringify(value) !== JSON.stringify(old[field])))
}

/** Slides the lyrics make: blank lines separate them. */
export const slideCount = lyrics => String(lyrics || '').split(/\n\s*\n/).filter(part => part.trim()).length

// ── Sermons ──────────────────────────────────────────────────────────────────────────────────────

export const listSermons = () => churchApi('community/sermon-presentations')

/** A new sermon (as "Prepare a sermon" makes them); its slides are prepared next. */
export function createSermon({ title, speaker, language, serviceDate, preacherId }) {
  return churchApi('community/sermon-drafts', { method: 'POST', body: { title: title.trim(), speaker: speaker.trim(), language, serviceDate,
    requestId: globalThis.crypto.randomUUID(), ...(preacherId ? { preacherId: Number(preacherId) } : {}) } })
}

/** A sermon's title, speaker and date, changed against the revision that was listed. */
export function saveSermonDetails(item, { title, speaker, serviceDate }) {
  return churchApi(`community/sermon-presentations/${encodeURIComponent(item.syncId)}`, { method: 'PATCH',
    body: { title: title.trim(), speaker: speaker.trim(), serviceDate, baseRevision: item.revision } })
}

/** Someone from the directory as the preacher, or nobody. */
export const setSermonPreacher = (syncId, personId) => churchApi(`community/sermon-presentations/${encodeURIComponent(syncId)}/preacher`,
  { method: 'POST', body: { personId: personId ? Number(personId) : null } })

/** A sermon's slides: made on first opening, then edited like a service. */
export async function openSermonSlides(syncId) {
  await churchApi(`community/sermon-presentations/${encodeURIComponent(syncId)}`, { method: 'POST', body: {} })
  return `slides-${syncId}`
}

export const nextSunday = () => { const next = new Date(); next.setDate(next.getDate() + ((7 - next.getDay()) % 7 || 7)); return next.toISOString().slice(0, 10) }
