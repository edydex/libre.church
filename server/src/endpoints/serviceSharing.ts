// Sharing a service or a sermon's slides, its view-only link, and comments and suggested changes.
// The rules are in lib/serviceSharing; who may open a document at all is serviceDocuments' documentRole.
import type { Endpoint, PayloadRequest } from 'payload'
import serviceCore from '../../packages/service-core/node.js'
import {
  addComment, COMMENT_STATUSES, deleteComment, documentIdForLink, findComment, GENERAL_ACCESS, listComments, listEntries, roleAtLeast,
  saveSharing, setCommentStatus, SHARE_ROLES, sharedWith, sharingSettings, withoutPrivateNotes,
  type CommentStatus, type EntryInput, type GeneralAccess, type ShareRole, type Suggestion,
} from '@/lib/serviceSharing'
import { readServiceDocumentAsset, serviceDocumentAssetId, ServiceDocumentAssetError } from '@/lib/syncshow/ServiceDocumentAssetStore'
import { serviceDocumentResponse, serviceDocumentSummary } from './syncShow'
import { documentRole, editorError, json, memberContext, responseHeaders } from './serviceDocuments'

class SharingError extends Error {
  constructor(readonly code: string, message: string, readonly status: number) { super(message) }
}
const fail = (code: string, message: string, status = 400): never => { throw new SharingError(code, message, status) }
const answer = (req: PayloadRequest, error: unknown) => error instanceof SharingError
  ? json(req, { code: error.code, error: error.message }, { status: error.status })
  : editorError(req, error)

const syncIdOf = (req: PayloadRequest) => {
  const syncId = String(req.routeParams?.syncId || '')
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(syncId)) fail('INVALID_SERVICE', 'Service identity is invalid.')
  return syncId
}

async function body(req: PayloadRequest) {
  if (!String(req.headers.get('content-type') || '').toLowerCase().startsWith('application/json') || !req.text) fail('INVALID_REQUEST', 'Send JSON.', 415)
  const text = await req.text!()
  if (Buffer.byteLength(text) > 64 * 1024) fail('REQUEST_TOO_LARGE', 'That is too long.', 413)
  try {
    const value = JSON.parse(text || '{}')
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object')
    return value as Record<string, unknown>
  } catch { return fail('INVALID_JSON', 'That is not valid JSON.') }
}

/** Where the view-only link opens: libre.show, the app that shows it, told which church it belongs to. */
function linkUrl(token: string | null) {
  if (!token) return null
  let church = ''
  try { const url = new URL(process.env.COMMUNITY_PUBLIC_URL || ''); church = url.protocol === 'https:' ? url.host : url.origin } catch { /* no address set */ }
  return `${(process.env.LIBRE_SHOW_URL || 'https://libre.show').replace(/\/+$/, '')}/view/${token}${church ? `?church=${encodeURIComponent(church)}` : ''}`
}

async function sharingView(req: PayloadRequest, documentId: number) {
  const settings = await sharingSettings(req, documentId)
  return { access: settings.access, link: settings.access === 'link' ? linkUrl(settings.linkToken) : null, entries: await listEntries(req, documentId) }
}

/** The people and teams of the church, to share with. */
async function directory(req: PayloadRequest, communityId: number) {
  const people = await req.payload.find({ collection: 'people', req, depth: 0, pagination: false, overrideAccess: true, sort: 'fullName',
    where: { and: [{ community: { equals: communityId } }, { status: { not_equals: 'inactive' } }] } })
  const teams = await req.payload.find({ collection: 'teams' as never, req, depth: 0, pagination: false, overrideAccess: true, sort: 'name',
    where: { community: { equals: communityId } } })
  return {
    people: people.docs.map(person => ({ id: Number(person.id), name: String((person as { fullName?: unknown }).fullName || '') })).filter(person => person.name),
    teams: (teams.docs as unknown as Array<{ id: unknown; name?: unknown; members?: unknown }>).map(team => ({ id: Number(team.id), name: String(team.name || ''),
      size: Array.isArray(team.members) ? team.members.length : 0 })),
  }
}

export const serviceSharingEndpoints: Endpoint[] = [
  // The Share dialog: who has access, and the general access with its link.
  { path: '/community/service-documents/:syncId/sharing', method: 'get', handler: async req => {
    try {
      const { document, role } = await documentRole(req, syncIdOf(req))
      if (role !== 'editor') fail('MANAGER_REQUIRED', 'Only people who can edit this can share it.', 403)
      return json(req, { schemaVersion: 1, ...await sharingView(req, Number(document.id)) })
    } catch (error) { return answer(req, error) }
  } },
  { path: '/community/service-documents/:syncId/sharing', method: 'put', handler: async req => {
    try {
      const { context, document, role } = await documentRole(req, syncIdOf(req), 'write')
      if (role !== 'editor') fail('MANAGER_REQUIRED', 'Only people who can edit this can share it.', 403)
      const input = await body(req)
      const access = input.access as GeneralAccess
      if (!GENERAL_ACCESS.includes(access)) fail('INVALID_SHARING', 'Choose who else can open it.')
      if (!Array.isArray(input.entries) || input.entries.length > 200) fail('INVALID_SHARING', 'Choose up to 200 people or teams.')
      const { people, teams } = await directory(req, Number(context.communityId))
      const seen = new Set<string>()
      const entries: EntryInput[] = (input.entries as unknown[]).map(raw => {
        const entry = raw as Record<string, unknown>
        const type = entry.type === 'team' ? 'team' : entry.type === 'person' ? 'person' : fail('INVALID_SHARING', 'Share with people or teams.')
        const id = Number(entry.id)
        const known = type === 'person' ? people.some(person => person.id === id) : teams.some(team => team.id === id)
        if (!known) fail('INVALID_SHARING', `That ${type} is not in this church’s directory.`)
        if (!SHARE_ROLES.includes(entry.role as ShareRole)) fail('INVALID_SHARING', 'Choose Viewer, Commenter or Editor.')
        if (seen.has(`${type}:${id}`)) fail('INVALID_SHARING', 'Each person or team once.')
        seen.add(`${type}:${id}`)
        return { type, id, role: entry.role as ShareRole }
      })
      await saveSharing(req, Number(context.communityId), Number(document.id), { access, entries, newLink: input.newLink === true })
      return json(req, { schemaVersion: 1, ...await sharingView(req, Number(document.id)) })
    } catch (error) { return answer(req, error) }
  } },
  { path: '/community/service-sharing/directory', method: 'get', handler: async req => {
    try {
      const context = await memberContext(req)
      return json(req, { schemaVersion: 1, ...await directory(req, Number(context.communityId)) })
    } catch (error) { return answer(req, error) }
  } },
  // Services and sermon slides shared with the person asking.
  { path: '/community/service-sharing/shared-with-me', method: 'get', handler: async req => {
    try {
      const context = await memberContext(req)
      const shared = await sharedWith(req, Number(context.communityId), context.personId)
      if (!shared.length) return json(req, { schemaVersion: 1, items: [] })
      const found = await req.payload.find({ collection: 'service-documents' as never, req, depth: 0, pagination: false, overrideAccess: true, showHiddenFields: true,
        where: { id: { in: shared.map(item => item.id) } } })
      const byId = new Map((found.docs as unknown as Array<Record<string, unknown>>).map(doc => [Number(doc.id), doc]))
      return json(req, { schemaVersion: 1, items: shared.flatMap(item => {
        const doc = byId.get(item.id)
        return doc ? [{ ...serviceDocumentSummary(doc), purpose: doc.purpose === 'sermon' ? 'sermon' : 'service', role: item.role }] : []
      }) })
    } catch (error) { return answer(req, error) }
  } },
  // The view-only link: no sign-in. The operator's and the team's notes are left out.
  { path: '/community/service-sharing/links/:token', method: 'get', handler: async req => {
    try {
      const found = await documentIdForLink(req, String(req.routeParams?.token || ''))
      if (!found) fail('LINK_NOT_FOUND', 'This link is turned off, or was never made.', 404)
      const document = await req.payload.findByID({ collection: 'service-documents' as never, id: found!.documentId, depth: 0, overrideAccess: true, showHiddenFields: true, req, disableErrors: true }) as Record<string, unknown> | null
      if (!document) fail('LINK_NOT_FOUND', 'This link is turned off, or was never made.', 404)
      const church = await req.payload.findByID({ collection: 'communities', id: found!.communityId, depth: 0, overrideAccess: true, req, disableErrors: true }) as { name?: unknown } | null
      const serviceDocument = serviceDocumentResponse(document!)
      serviceDocument.documentSource = withoutPrivateNotes(serviceDocument.documentSource)
      return json(req, { schemaVersion: 1, church: { name: String(church?.name || '') }, serviceDocument, access: { role: 'viewer', planner: false, canShare: false } })
    } catch (error) { return answer(req, error) }
  } },
  { path: '/community/service-sharing/links/:token/assets/:assetId', method: 'get', handler: async req => {
    try {
      const found = await documentIdForLink(req, String(req.routeParams?.token || ''))
      if (!found) fail('LINK_NOT_FOUND', 'This link is turned off, or was never made.', 404)
      const identity = serviceDocumentAssetId(req.routeParams?.assetId)
      const document = await req.payload.findByID({ collection: 'service-documents' as never, id: found!.documentId, depth: 0, overrideAccess: true, showHiddenFields: true, req, disableErrors: true }) as Record<string, unknown> | null
      const asset = document ? serviceCore.parseHeritageServiceDocumentSource(String(document.documentSource || ''), { requireCanonical: false }).project.assets[identity.id] : null
      if (!asset || asset.kind !== 'image') throw new ServiceDocumentAssetError('SERVICE_ASSET_NOT_FOUND', 'That picture is not part of this service.', 404)
      const bytes = await readServiceDocumentAsset(found!.communityId, asset)
      return new Response(new Uint8Array(bytes), { status: 200, headers: responseHeaders(req, { 'Content-Type': asset.mediaType, 'Content-Length': String(asset.size) }) })
    } catch (error) { return answer(req, error) }
  } },
  // Comments and suggested changes: commenters and editors read and write them; editors settle them.
  { path: '/community/service-documents/:syncId/comments', method: 'get', handler: async req => {
    try {
      const { context, document, role } = await documentRole(req, syncIdOf(req))
      if (!roleAtLeast(role, 'commenter')) fail('MANAGER_REQUIRED', 'This service was shared with you to look at, without comments.', 403)
      return json(req, { schemaVersion: 1, comments: await listComments(req, Number(document.id), Number(context.userId)) })
    } catch (error) { return answer(req, error) }
  } },
  { path: '/community/service-documents/:syncId/comments', method: 'post', handler: async req => {
    try {
      const { context, document, role } = await documentRole(req, syncIdOf(req))
      if (!roleAtLeast(role, 'commenter')) fail('MANAGER_REQUIRED', 'This service was shared with you to look at, without comments.', 403)
      const input = await body(req)
      const text = (value: unknown, limit: number) => typeof value === 'string' ? value.slice(0, limit) : ''
      const comment = text(input.body, 4000).trim()
      const parentId = input.parentId == null ? null : Number(input.parentId)
      if (parentId !== null && !(Number.isSafeInteger(parentId) && await findComment(req, Number(document.id), parentId))) fail('INVALID_COMMENT', 'That comment is gone.', 404)
      const project = serviceCore.parseHeritageServiceDocumentSource(String(document.documentSource || ''), { requireCanonical: false }).project
      const itemId = input.itemId == null ? null : text(input.itemId, 200)
      if (itemId && !project.items[itemId]) fail('INVALID_COMMENT', 'That slide is no longer in this service.')
      const screen = input.screen == null ? null : text(input.screen, 64)
      let suggestion: Suggestion | null = null
      if (input.suggestion != null) {
        const raw = input.suggestion as Record<string, unknown>
        suggestion = { fieldKey: text(raw.fieldKey, 200), label: text(raw.label, 200), before: text(raw.before, 4000), after: text(raw.after, 4000) }
        if (!suggestion.fieldKey || !itemId || suggestion.before === suggestion.after) fail('INVALID_COMMENT', 'Suggest a change to the words on a slide.')
      }
      if (!comment && !suggestion) fail('INVALID_COMMENT', 'Write a comment.')
      const authorName = context.personId
        ? String(((await req.payload.findByID({ collection: 'people', id: context.personId, depth: 0, overrideAccess: true, req, disableErrors: true })) as { fullName?: unknown } | null)?.fullName || context.name)
        : context.name
      await addComment(req, { documentId: Number(document.id), communityId: Number(context.communityId), parentId, itemId, screen, body: comment, suggestion,
        userId: Number(context.userId), authorName: (authorName || 'Someone').slice(0, 200) })
      return json(req, { schemaVersion: 1, comments: await listComments(req, Number(document.id), Number(context.userId)) }, { status: 201 })
    } catch (error) { return answer(req, error) }
  } },
  { path: '/community/service-documents/:syncId/comments/:commentId', method: 'patch', handler: async req => {
    try {
      const { context, document, role } = await documentRole(req, syncIdOf(req))
      const comment = await findComment(req, Number(document.id), Number(req.routeParams?.commentId))
      if (!comment) fail('COMMENT_NOT_FOUND', 'That comment is gone.', 404)
      const status = (await body(req)).status as CommentStatus
      if (!COMMENT_STATUSES.includes(status)) fail('INVALID_COMMENT', 'Choose open, resolved, accepted or declined.')
      // Editors settle anything; a commenter may resolve or reopen their own comment.
      const own = comment!.authorUserId === Number(context.userId) && roleAtLeast(role, 'commenter') && (status === 'resolved' || status === 'open')
      if (role !== 'editor' && !own) fail('MANAGER_REQUIRED', 'Only people who can edit this can settle comments.', 403)
      if ((status === 'accepted' || status === 'declined') && !comment!.suggestion) fail('INVALID_COMMENT', 'Only a suggested change is accepted or declined.')
      await setCommentStatus(req, comment!.id, status, context.name || null)
      return json(req, { schemaVersion: 1, comments: await listComments(req, Number(document.id), Number(context.userId)) })
    } catch (error) { return answer(req, error) }
  } },
  { path: '/community/service-documents/:syncId/comments/:commentId', method: 'delete', handler: async req => {
    try {
      const { context, document, role } = await documentRole(req, syncIdOf(req))
      const comment = await findComment(req, Number(document.id), Number(req.routeParams?.commentId))
      if (!comment) fail('COMMENT_NOT_FOUND', 'That comment is gone.', 404)
      if (role !== 'editor' && comment!.authorUserId !== Number(context.userId)) fail('MANAGER_REQUIRED', 'Only its writer or an editor can delete a comment.', 403)
      await deleteComment(req, comment!.id)
      return json(req, { schemaVersion: 1, comments: await listComments(req, Number(document.id), Number(context.userId)) })
    } catch (error) { return answer(req, error) }
  } },
]
