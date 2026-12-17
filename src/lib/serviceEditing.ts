// Who is editing a service at this moment and where: the slide each person is on, the words they
// are typing (as they type them), and every save of that service as it lands, so open editors can
// take it in at once. Nothing is stored: it lives in this process's memory while someone has the
// service open, like the Show live link.
import { createHash } from 'node:crypto'

const MAX_TEXT = 8000
const MAX_SPANS_JSON = 16_000
// Someone heard from only by what they send (their stream never opened) is forgotten after this.
const QUIET_MS = 45_000
const ROOM_IDLE_MS = 60 * 60 * 1000

export type EditingPlace = {
  rowId: string | null; itemId: string | null; index: number | null; screen: string | null; field: string | null; typing: boolean
  draft: { key: string; text: string; spans: unknown[] | null } | null
}
export type EditingPerson = { tab: string; person: string; name: string; place: EditingPlace | null; at: number }
export type SavedNotice = { revision: string; syncVersion: number; savedBy: string; requestId: string }
type Listener = { tab: string; send: (chunk: string) => void; close: () => void }
type Room = { people: Map<string, EditingPerson>; listeners: Set<Listener>; touchedAt: number }

const rooms = new Map<string, Room>()

export const editingKey = (communityId: unknown, syncId: string) => `${communityId}:${syncId}`
/** The same person in every window and device, without saying who they are in the stream. */
export const personKey = (userId: unknown) => createHash('sha256').update(`service-editing:${userId ?? 'syncshow'}`).digest('hex').slice(0, 12)
export const editingEvent = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`

function room(key: string, create = true) {
  let found = rooms.get(key)
  if (!found && create) rooms.set(key, found = { people: new Map(), listeners: new Set(), touchedAt: Date.now() })
  if (found) found.touchedAt = Date.now()
  if (create) for (const [other, value] of rooms) if (!value.listeners.size && !value.people.size && Date.now() - value.touchedAt > ROOM_IDLE_MS) rooms.delete(other)
  return found
}

const text = (value: unknown, max = 300) => typeof value === 'string' && value ? value.slice(0, max) : null

/** Only what a place is made of, each part bounded. */
export function cleanPlace(value: unknown): EditingPlace | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const place = value as Record<string, unknown>
  const draft = place.draft && typeof place.draft === 'object' && !Array.isArray(place.draft) ? place.draft as Record<string, unknown> : null
  let spans: unknown[] | null = null
  if (draft && Array.isArray(draft.spans)) {
    try { if (JSON.stringify(draft.spans).length <= MAX_SPANS_JSON) spans = draft.spans } catch { spans = null }
  }
  const key = draft ? text(draft.key) : null
  return {
    rowId: text(place.rowId), itemId: text(place.itemId), screen: text(place.screen, 80), field: text(place.field),
    index: Number.isInteger(place.index) && Number(place.index) >= 0 && Number(place.index) < 100_000 ? Number(place.index) : null,
    typing: place.typing === true,
    draft: key && typeof draft?.text === 'string' && draft.text.length <= MAX_TEXT ? { key, text: draft.text, spans } : null,
  }
}

function people(current: Room) {
  const now = Date.now()
  const listening = new Set([...current.listeners].map(listener => listener.tab))
  for (const [tab, person] of current.people) if (!listening.has(tab) && now - person.at > QUIET_MS) current.people.delete(tab)
  return [...current.people.values()]
}

function tell(current: Room) {
  const message = editingEvent('people', { people: people(current) })
  for (const listener of current.listeners) listener.send(message)
}

/** Someone opened the service to edit: they are counted while their stream is open. */
export function joinEditing(key: string, who: { tab: string; person: string; name: string }, listener: Listener) {
  const current = room(key)!
  current.listeners.add(listener)
  const known = current.people.get(who.tab)
  current.people.set(who.tab, { tab: who.tab, person: who.person, name: who.name, place: known?.place ?? null, at: Date.now() })
  listener.send(editingEvent('hello', { tab: who.tab, person: who.person }))
  tell(current)
}

/** Their stream closed: a window shut, a computer asleep, the page left. */
export function leaveEditing(key: string, listener: Listener) {
  const current = room(key, false)
  if (!current || !current.listeners.delete(listener)) return
  if (![...current.listeners].some(other => other.tab === listener.tab)) current.people.delete(listener.tab)
  tell(current)
}

/** Where someone is now, and what they are typing. */
export function placeEditing(key: string, who: { tab: string; person: string; name: string }, place: EditingPlace | null) {
  const current = room(key)!
  current.people.set(who.tab, { tab: who.tab, person: who.person, name: who.name, place, at: Date.now() })
  tell(current)
  return people(current).length
}

/** A save of this service landed: everyone with it open takes it in. */
export function announceServiceSaved(communityId: unknown, syncId: string, notice: SavedNotice) {
  const current = room(editingKey(communityId, syncId), false)
  if (!current?.listeners.size) return
  const message = editingEvent('saved', notice)
  for (const listener of current.listeners) listener.send(message)
}

/** For tests: forget every room. */
export function resetServiceEditing() { rooms.clear() }
