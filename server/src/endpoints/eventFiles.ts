import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import type { Endpoint, PayloadRequest } from 'payload'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { attachmentHeader, downloadToken, EVENT_FILES_DIR, filesFor, validDownloadToken, type Viewer } from '@/lib/eventFiles'
import { relationId } from '@/lib/peopleProfiles'
import { publicUrl } from '@/lib/publicConfig'

const noStore = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
const notFound = () => Response.json({ error: 'This file is not available. Open the event again for a fresh link.' }, { status: 404, headers: noStore })

/** The files one viewer may download on one date of an event, each with its own expiring link. */
export async function eventFileLinks(req: PayloadRequest, eventId: number | string,
  access: { authenticated: boolean; manager: boolean; user?: { id: number | string; systemRole?: string | null } | null }, date: string | null) {
  const rows = (await req.payload.find({ collection: 'event-files', depth: 0, limit: 200, overrideAccess: true, req, sort: ['date', 'createdAt'],
    select: { title: true, filename: true, filesize: true, mimeType: true, visibility: true, date: true, uploadedBy: true }, where: { event: { equals: eventId } } })).docs as any[]
  if (!rows.length) return []
  // Private files: owners, administrators and the server administrator (and whoever uploaded them).
  let admin = access.user?.systemRole === 'system-admin'
  if (!admin && access.manager && access.user) {
    const church = await getConfiguredCommunityId(req.payload)
    const role = (await req.payload.find({ collection: 'memberships', depth: 0, limit: 1, overrideAccess: true, req,
      where: { and: [{ user: { equals: access.user.id } }, { community: { equals: church } }] } })).docs[0]?.role
    admin = role === 'owner' || role === 'admin'
  }
  const viewer: Viewer = { authenticated: access.authenticated, manager: access.manager, admin, userId: access.user?.id ?? null }
  return filesFor(rows, viewer, date).map(row => ({
    id: row.id, title: row.title || row.filename, filename: row.filename, size: Number(row.filesize) || 0, mimeType: row.mimeType || null,
    visibility: row.visibility || 'event', date: row.date || null,
    url: `${publicUrl}/api/community/event-files/${row.id}/download?t=${encodeURIComponent(downloadToken(row.id))}`,
  }))
}

/** Streams a file for a valid link. The link was only handed to someone allowed to see the file. */
export async function eventFileDownloadResponse(req: PayloadRequest) {
  const id = Number(req.routeParams?.id)
  const token = new URL(req.url || '/', 'http://localhost').searchParams.get('t')
  if (!Number.isSafeInteger(id) || id < 1 || !validDownloadToken(id, token)) return notFound()
  const file = await req.payload.findByID({ collection: 'event-files', id, depth: 0, overrideAccess: true, req, disableErrors: true }) as Record<string, any> | null
  const church = await getConfiguredCommunityId(req.payload)
  if (!file?.filename || Number(relationId(file.community)) !== Number(church)) return notFound()
  // The same folder the upload was saved to (relative folders are under the server's working folder).
  const folder = String((req.payload.collections['event-files']?.config.upload as { staticDir?: string } | undefined)?.staticDir || EVENT_FILES_DIR)
  const location = path.resolve(folder, path.basename(String(file.filename)))
  const info = await stat(location).catch(() => null)
  if (!info?.isFile()) return notFound()
  const extension = path.extname(String(file.filename))
  const name = file.title && !String(file.title).toLowerCase().endsWith(extension.toLowerCase()) ? `${file.title}${extension}` : file.title || file.filename
  return new Response(Readable.toWeb(createReadStream(location)) as unknown as ReadableStream, { headers: {
    ...noStore, 'Content-Type': String(file.mimeType || 'application/octet-stream'), 'Content-Length': String(info.size),
    'Content-Disposition': attachmentHeader(String(name)), 'Content-Security-Policy': "default-src 'none'; sandbox",
  } })
}

export const eventFileEndpoints: Endpoint[] = [
  { path: '/community/event-files/:id/download', method: 'get', handler: req => eventFileDownloadResponse(req) },
]
