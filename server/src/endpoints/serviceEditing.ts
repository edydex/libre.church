// Editing a service together: each open editor follows a stream that says who else has the service
// open, which slide they are on and what they are typing, and when a save of it lands; and it says
// where it is itself. Only people who may change the service (planners, or those it was shared
// with to edit) take part.
import { createHash } from 'node:crypto'
import { headersWithCors, type Endpoint, type PayloadRequest } from 'payload'
import { documentRole, editorError } from './serviceDocuments'
import { cleanPlace, editingKey, joinEditing, leaveEditing, personKey, placeEditing } from '../lib/serviceEditing'

const MAX_BODY = 32 * 1024
const HEARTBEAT_MS = 15_000
const ACCESS_FOR_MS = 60_000

class EditingError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

type Grant = { key: string; person: string; name: string; until: number }
const granted = new Map<string, Grant>()

const validTab = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(value) ? value : null

/** The signed-in editor and this service; remembered briefly, since someone typing says so often. */
async function access(req: PayloadRequest) {
  const syncId = String(req.routeParams?.syncId || '')
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(syncId)) throw new EditingError(404, 'Choose a valid service.')
  const authorization = req.headers.get('authorization') || ''
  const cacheKey = authorization ? `${createHash('sha256').update(authorization).digest('hex')}:${syncId}` : ''
  const known = cacheKey ? granted.get(cacheKey) : undefined
  if (known && known.until > Date.now()) return known
  const { context, role } = await documentRole(req, syncId, 'read')
  if (role !== 'editor') throw new EditingError(403, 'This service was shared with you to look at, not to change.')
  const grant = { key: editingKey(context.communityId, syncId), person: personKey(context.userId), name: String(context.name || 'Someone').slice(0, 120) || 'Someone',
    until: Date.now() + ACCESS_FOR_MS }
  if (cacheKey) granted.set(cacheKey, grant)
  if (granted.size > 5000) for (const [entry, value] of granted) if (value.until < Date.now()) granted.delete(entry)
  return grant
}

const noStore = (req: PayloadRequest) => headersWithCors({ req, headers: new Headers({ 'Cache-Control': 'no-store' }) })
function failure(req: PayloadRequest, error: unknown) {
  if (error instanceof EditingError) return Response.json({ error: error.message }, { status: error.status, headers: noStore(req) })
  return editorError(req, error)
}

export const serviceEditingEndpoints: Endpoint[] = [
  // An editor opens the service: who else is here, and each save as it lands.
  { path: '/community/service-documents/:syncId/editing', method: 'get', handler: async req => {
    try {
      const tab = validTab(new URL(req.url || 'http://localhost/', 'http://localhost').searchParams.get('tab'))
      if (!tab) throw new EditingError(400, 'Say which window this is.')
      const grant = await access(req)
      let heartbeat: ReturnType<typeof setInterval> | null = null
      let listener: { tab: string; send: (chunk: string) => void; close: () => void } | null = null
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const encoder = new TextEncoder()
          let closed = false
          listener = {
            tab,
            send: chunk => { try { controller.enqueue(encoder.encode(chunk)) } catch { listener?.close() } },
            close: () => {
              if (closed) return
              closed = true
              if (heartbeat) clearInterval(heartbeat)
              if (listener) leaveEditing(grant.key, listener)
              try { controller.close() } catch { /* already closed */ }
            },
          }
          listener.send('retry: 2000\n\n')
          joinEditing(grant.key, { tab, person: grant.person, name: grant.name }, listener)
          // Someone who went away without saying so stops reading: their messages pile up unread.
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
        'Content-Encoding': 'none', 'X-Accel-Buffering': 'no', Vary: 'Authorization',
      }) }) })
    } catch (error) { return failure(req, error) }
  } },

  // An editor says where they are: the slide, the words they are in, and what they have typed so far.
  { path: '/community/service-documents/:syncId/editing', method: 'post', handler: async req => {
    try {
      const raw = typeof req.text === 'function' ? await req.text() : ''
      if (!raw || raw.length > MAX_BODY) throw new EditingError(413, 'That is too much to send at once.')
      let body: Record<string, unknown>
      try { body = JSON.parse(raw) } catch { throw new EditingError(400, 'Send where you are as JSON.') }
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new EditingError(400, 'Send where you are as JSON.')
      const tab = validTab(body.tab)
      if (!tab) throw new EditingError(400, 'Say which window this is.')
      const grant = await access(req)
      const count = placeEditing(grant.key, { tab, person: grant.person, name: grant.name }, cleanPlace(body.place))
      return Response.json({ people: count }, { headers: noStore(req) })
    } catch (error) { return failure(req, error) }
  } },
]

/** For tests: forget who may take part. */
export function resetServiceEditingAccess() { granted.clear() }
