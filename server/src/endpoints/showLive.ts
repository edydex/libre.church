// A live link for one service's slides: the church app's controller (a phone, tablet or computer)
// sends where the show is and what is marked on the slide; every screen watching that service
// gets it straight away as a server-sent event stream. Nothing is stored: the newest state lives
// in this process's memory until the last watcher leaves and the controller goes quiet.
import { headersWithCors, type Endpoint, type PayloadRequest } from 'payload'
import { documentAccess, editorError, managerContext, PLANNER_PERMISSIONS } from './serviceDocuments'

const MAX_STATE_BYTES = 64 * 1024
const HEARTBEAT_MS = 15_000
const ACCESS_FOR_MS = 60_000
const ROOM_IDLE_MS = 6 * 60 * 60 * 1000

type Listener = { send: (chunk: string) => void; close: () => void; screen: boolean }
type Room = { state: string | null; version: number; listeners: Set<Listener>; touchedAt: number }

const rooms = new Map<string, Room>()
const allowed = new Map<string, number>()

function room(key: string) {
  let found = rooms.get(key)
  if (!found) rooms.set(key, found = { state: null, version: 0, listeners: new Set(), touchedAt: Date.now() })
  found.touchedAt = Date.now()
  // Rooms nobody watches or drives for a long while are forgotten.
  for (const [other, value] of rooms) if (!value.listeners.size && Date.now() - value.touchedAt > ROOM_IDLE_MS) rooms.delete(other)
  return found
}

class LiveError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

/** The signed-in planner and the service they may open; remembered briefly, since a controller sends often. */
async function access(req: PayloadRequest) {
  const syncId = String(req.routeParams?.syncId || '')
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(syncId)) throw new LiveError(404, 'Choose a valid service.')
  const context = await managerContext(req, 'read', PLANNER_PERMISSIONS)
  const key = `${context.communityId}:${syncId}`
  const grantKey = `${context.userId}:${key}`
  if ((allowed.get(grantKey) || 0) > Date.now()) return { key }
  const document = (await req.payload.find({ collection: 'service-documents' as never, depth: 0, limit: 1, overrideAccess: true, req,
    where: { and: [{ community: { equals: context.communityId } }, { syncId: { equals: syncId } }] } })).docs[0] as { purpose?: unknown; sermon?: unknown } | undefined
  if (!document) throw new LiveError(404, 'This service was not found.')
  await documentAccess(req, context, document)
  allowed.set(grantKey, Date.now() + ACCESS_FOR_MS)
  if (allowed.size > 5000) for (const [entry, until] of allowed) if (until < Date.now()) allowed.delete(entry)
  return { key }
}

function failure(req: PayloadRequest, error: unknown) {
  if (error instanceof LiveError) return Response.json({ error: error.message }, { status: error.status, headers: headersWithCors({ req, headers: new Headers({ 'Cache-Control': 'no-store' }) }) })
  return editorError(req, error)
}

const event = (name: string, data: string) => `event: ${name}\ndata: ${data}\n\n`
const presence = (value: Room) => JSON.stringify({ screens: [...value.listeners].filter(listener => listener.screen).length })

export const showLiveEndpoints: Endpoint[] = [
  // A screen (or another controller) follows the show.
  { path: '/community/show/:syncId/live', method: 'get', handler: async req => {
    try {
      const { key } = await access(req)
      const current = room(key)
      // Screens are counted for the controller; a controller follows too, but isn't a screen.
      const screen = new URL(req.url || 'http://localhost/', 'http://localhost').searchParams.get('role') !== 'controller'
      let listener: Listener | null = null
      let heartbeat: ReturnType<typeof setInterval> | null = null
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const encoder = new TextEncoder()
          listener = {
            screen,
            send: chunk => { try { controller.enqueue(encoder.encode(chunk)) } catch { listener?.close() } },
            close: () => {
              if (heartbeat) clearInterval(heartbeat)
              if (listener && current.listeners.delete(listener)) for (const other of current.listeners) other.send(event('presence', presence(current)))
              try { controller.close() } catch { /* already closed */ }
            },
          }
          current.listeners.add(listener)
          listener.send(`retry: 2000\n\n`)
          if (current.state) listener.send(event('state', current.state))
          for (const other of current.listeners) other.send(event('presence', presence(current)))
          // A watcher that went away without saying so stops reading: its messages pile up unread.
          heartbeat = setInterval(() => {
            if ((controller.desiredSize ?? 1) < -2) { listener?.close(); return }
            listener?.send(': ping\n\n')
          }, HEARTBEAT_MS)
        },
        cancel() { listener?.close() },
      })
      req.signal?.addEventListener('abort', () => listener?.close())
      return new Response(stream, { headers: headersWithCors({ req, headers: new Headers({
        'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform',
        // Streamed as it happens: no compression or proxy buffering in between.
        'Content-Encoding': 'none', 'X-Accel-Buffering': 'no', Vary: 'Authorization',
      }) }) })
    } catch (error) { return failure(req, error) }
  } },

  // The controller says where the show is: the slide, blank or not, and what is marked on it.
  { path: '/community/show/:syncId/live', method: 'post', handler: async req => {
    try {
      const { key } = await access(req)
      const text = typeof req.text === 'function' ? await req.text() : ''
      if (!text || text.length > MAX_STATE_BYTES) throw new LiveError(413, 'That is too much to send at once.')
      let state: unknown
      try { state = JSON.parse(text) } catch { throw new LiveError(400, 'Send the show state as JSON.') }
      if (!state || typeof state !== 'object' || Array.isArray(state)) throw new LiveError(400, 'Send the show state as JSON.')
      const current = room(key)
      current.version++
      current.state = JSON.stringify({ ...(state as Record<string, unknown>), version: current.version })
      for (const listener of current.listeners) listener.send(event('state', current.state))
      return Response.json({ version: current.version, screens: [...current.listeners].filter(listener => listener.screen).length }, { headers: headersWithCors({ req, headers: new Headers({ 'Cache-Control': 'no-store' }) }) })
    } catch (error) { return failure(req, error) }
  } },
]

/** For tests: forget every room. */
export function resetShowLive() { rooms.clear(); allowed.clear() }
