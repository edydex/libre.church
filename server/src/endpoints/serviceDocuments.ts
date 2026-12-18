import typography from '../../packages/service-core/node/services/project/SlideTypography.js'
import { insertReusableSlide, extractReusableSlides, MAX_TEMPLATE_SLIDES } from '../components/plannerReusableSlides'
import { BibleImportError } from '../../packages/bible-import/index.js'
import { BUILTIN_BIBLES, installedBibleCatalog, installedBiblePassage } from '../lib/bible/InstalledBibles'
import { ONLINE_BIBLES } from '../lib/bible/OnlineBibleSources'
import { firstSongSections } from '../../packages/song-text/index.js'
import { createHash, randomUUID } from 'node:crypto'
import {
  headersWithCors,
  type Endpoint,
  type PayloadRequest,
} from 'payload'
import serviceCore from '../../packages/service-core/node.js'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { grants, permissionsOf, type Permission } from '@/lib/churchPermissions'
import { scheduleLinkedSermonRefresh } from '@/lib/linkedSermons'
import { workspaceLanguage } from '@/lib/workspaceLanguage'
import {
  serializeSongForSync,
  legacyFieldsFromSyncDocuments,
  SYNCSHOW_SERVICE_DOCUMENT_READ_SCOPE,
  SYNCSHOW_SERVICE_DOCUMENT_WRITE_SCOPE,
  SyncShowProtocolError,
} from '@/lib/syncShowProtocol'
import {
  HeritageServiceBibleLookupError,
  loadHeritageServiceBiblePassage,
} from '@/lib/syncshow/HeritageServiceBibleLookup'
import { CANONICAL_BIBLE_BOOKS } from '@/lib/syncshow/BibleRange'
import {
  authorizeSyncShow,
  findServiceDocument,
  mutateServiceDocument,
  serviceDocumentResponse,
  serviceDocumentSummary,
} from './syncShow'
import {
  ServiceDocumentAssetError,
  readServiceDocumentAsset,
  serviceDocumentAssetId,
  storeServiceDocumentAsset,
} from '@/lib/syncshow/ServiceDocumentAssetStore'
import { editsSomething, entriesFor, resolveShareRole, sharingSettings, withoutPrivateNotes, type ShareRole } from '@/lib/serviceSharing'
import { changedMediaSettings, collectMedia, mediaUses, MAX_MEDIA_SETTINGS, type MediaDocument, type MediaRecord, type MediaSetting } from '@/lib/syncshow/ServiceMediaLibrary'
import sharp from 'sharp'

type RequestDoc = Record<string, unknown>

const MAX_REQUEST_BYTES = 32 * 1024 * 1024

class ServiceDocumentEditorError extends Error {
  code: string
  status: number

  constructor(code: string, message: string, status: number) {
    super(message)
    this.name = 'ServiceDocumentEditorError'
    this.code = code
    this.status = status
  }
}

function relationId(value: unknown) {
  const raw = value && typeof value === 'object' && 'id' in value
    ? (value as { id: unknown }).id
    : value
  const id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : 0
}

export function responseHeaders(req: PayloadRequest, extra: HeadersInit = {}) {
  const headers = headersWithCors({ headers: new Headers(extra), req })
  headers.set('Cache-Control', 'private, no-store')
  headers.set('Vary', 'Authorization, Cookie')
  headers.set('X-Content-Type-Options', 'nosniff')
  return headers
}

export function json(req: PayloadRequest, value: unknown, init: ResponseInit = {}) {
  return Response.json(value, {
    ...init,
    headers: responseHeaders(req, init.headers),
  })
}

export function editorError(req: PayloadRequest, error: unknown) {
  if (error instanceof ServiceDocumentEditorError) {
    return json(req, { code: error.code, error: error.message }, { status: error.status })
  }
  if (error instanceof SyncShowProtocolError) {
    return json(req, { code: error.code, error: error.message }, { status: error.status })
  }
  if (error instanceof ServiceDocumentAssetError) {
    return json(req, { code: error.code, error: error.message }, {
      status: error.status,
      headers: error.retryable ? { 'Retry-After': '5' } : {},
    })
  }
  if (error instanceof HeritageServiceBibleLookupError || error instanceof BibleImportError) {
    return json(req, { code: error.code, error: error.message }, { status: error.status })
  }
  req.payload.logger.error({ err: error }, 'Manager service-document endpoint failed')
  return json(req, {
    code: 'SERVICE_DOCUMENT_EDITOR_SERVER_ERROR',
    error: 'Heritage Community could not safely save the service.',
  }, { status: 500 })
}

async function boundedJson(req: PayloadRequest) {
  const contentType = String(req.headers.get('content-type') || '')
    .split(';', 1)[0]
    .trim()
    .toLowerCase()
  if (contentType !== 'application/json' || !req.text) {
    throw new ServiceDocumentEditorError(
      'INVALID_REQUEST',
      'Service edits must use application/json.',
      415,
    )
  }
  const declared = Number(req.headers.get('content-length') || 0)
  if (Number.isFinite(declared) && declared > MAX_REQUEST_BYTES) {
    throw new ServiceDocumentEditorError('REQUEST_TOO_LARGE', 'That service is too large.', 413)
  }
  const source = await req.text()
  if (Buffer.byteLength(source, 'utf8') > MAX_REQUEST_BYTES) {
    throw new ServiceDocumentEditorError('REQUEST_TOO_LARGE', 'That service is too large.', 413)
  }
  try {
    const value = JSON.parse(source || '{}')
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid')
    return value as RequestDoc
  } catch {
    throw new ServiceDocumentEditorError('INVALID_JSON', 'The service edit is not valid JSON.', 400)
  }
}

/** The planner's tools (songs, Scripture, templates, pictures) serve whole services and sermon slides alike. */
export const PLANNER_PERMISSIONS: Permission[] = ['services', 'sermons', 'own-sermons']

async function membershipOf(req: PayloadRequest, userId: unknown, communityId: number) {
  return (await req.payload.find({ collection: 'memberships', depth: 0, limit: 1, overrideAccess: true, req,
    where: { and: [{ user: { equals: userId as number } }, { community: { equals: communityId } }] } })).docs[0] as { role?: string | null; permissions?: unknown } | undefined
}

/**
 * Who is planning, and what their checkboxes allow. `need` names the checkboxes this request needs
 * (any one of them); opening or saving one document also asks documentAccess, by its purpose.
 */
export async function managerContext(
  req: PayloadRequest,
  access: 'read' | 'write' = 'read',
  need: Permission[] = PLANNER_PERMISSIONS,
) {
  if ((req.headers.get('authorization') || '').startsWith('SyncShow ')) {
    const authorized = await authorizeSyncShow(
      req,
      access === 'write'
        ? SYNCSHOW_SERVICE_DOCUMENT_WRITE_SCOPE
        : SYNCSHOW_SERVICE_DOCUMENT_READ_SCOPE,
    )
    // A paired SyncShow acts for the person who approved it, with their current checkboxes.
    const membership = await membershipOf(req, authorized.userId, Number(authorized.communityId))
    if (!grants(membership, ...need)) throw new ServiceDocumentEditorError('MANAGER_REQUIRED', 'Your access does not include this.', 403)
    return {
      communityId: authorized.communityId,
      userId: authorized.userId,
      workspaceLanguageSource: 'device' as const,
      permissions: permissionsOf(membership),
    }
  }
  const current = req.user || (await req.payload.auth({ headers: req.headers })).user
  const userId = relationId(current)
  const communityId = await getConfiguredCommunityId(req.payload)
  if (!userId || communityId == null) {
    throw new ServiceDocumentEditorError(
      'COMMUNITY_AUTH_REQUIRED',
      'Sign in to Heritage Community to plan a service.',
      401,
    )
  }
  const membership = await membershipOf(req, userId, Number(communityId))
  if (!grants(membership, ...need)) {
    throw new ServiceDocumentEditorError(
      'MANAGER_REQUIRED',
      need.includes('services') && need.length === 1 ? 'Your access does not include planning services.' : 'Your Community role cannot plan services.',
      403,
    )
  }
  return {
    communityId,
    userId,
    workspaceLanguageSource: 'account' as const,
    workspaceLanguage: workspaceLanguage(current?.preferredLanguage),
    permissions: permissionsOf(membership),
  }
}

/** This account's entry in the church directory: who they are as a preacher. */
export async function personIdOf(req: PayloadRequest, userId: unknown, communityId: unknown) {
  const person = (await req.payload.find({ collection: 'people', depth: 0, limit: 1, overrideAccess: true, req,
    where: { and: [{ user: { equals: userId as number } }, { community: { equals: communityId as number } }] } })).docs[0]
  return person ? Number(person.id) : null
}

/** Is this account the preacher of this sermon (a sermons row, or its id)? */
export async function preachesSermon(req: PayloadRequest, context: { userId: unknown; communityId: unknown }, sermon: unknown) {
  const id = sermon && typeof sermon === 'object' ? (sermon as { id?: unknown }).id : sermon
  if (!id) return false
  const record = sermon && typeof sermon === 'object' && 'preacher' in (sermon as object) ? sermon as Record<string, unknown>
    : await req.payload.findByID({ collection: 'sermons', id: id as number, depth: 0, overrideAccess: true, req, disableErrors: true }) as Record<string, unknown> | null
  const preacher = record?.preacher && typeof record.preacher === 'object' ? (record.preacher as { id?: unknown }).id : record?.preacher
  if (!preacher) return false
  return Number(preacher) === await personIdOf(req, context.userId, context.communityId)
}

/** Whole services need "Service slides"; a sermon's slides need "Sermons", or "Own sermons" for its preacher. */
export async function documentAccess(req: PayloadRequest, context: { permissions: Set<Permission>; userId: unknown; communityId: unknown },
  document: { purpose?: unknown; sermon?: unknown } | null | undefined) {
  const sermon = document?.purpose === 'sermon'
  if (sermon ? context.permissions.has('sermons') : context.permissions.has('services')) return
  if (sermon && context.permissions.has('own-sermons') && await preachesSermon(req, context, document?.sermon)) return
  throw new ServiceDocumentEditorError('MANAGER_REQUIRED', sermon ? 'Your access does not include this sermon.' : 'Your access does not include planning services.', 403)
}

/** A signed-in member of the church, whatever their checkboxes: who they are and what they hold. */
export async function memberContext(req: PayloadRequest) {
  const current = req.user || (await req.payload.auth({ headers: req.headers })).user
  const userId = relationId(current)
  const communityId = await getConfiguredCommunityId(req.payload)
  if (!userId || communityId == null) {
    throw new ServiceDocumentEditorError('COMMUNITY_AUTH_REQUIRED', 'Sign in to Heritage Community to plan a service.', 401)
  }
  const membership = await membershipOf(req, userId, Number(communityId))
  if (!membership) throw new ServiceDocumentEditorError('MEMBERSHIP_REQUIRED', 'Your access does not include this.', 403)
  return {
    communityId,
    userId,
    workspaceLanguageSource: 'account' as const,
    workspaceLanguage: workspaceLanguage(current?.preferredLanguage),
    permissions: permissionsOf(membership),
    personId: await personIdOf(req, userId, communityId),
    name: String((current as { displayName?: unknown } | null)?.displayName || '').slice(0, 200),
  }
}

/**
 * One document and what the person asking may do with it. A paired SyncShow, or a planner with the
 * document's checkbox, is an editor as before; anyone else in the church gets the role it was shared
 * with them (by name, through a team, or with the whole church), or nothing.
 */
export async function documentRole(req: PayloadRequest, syncId: string, access: 'read' | 'write' = 'read') {
  if ((req.headers.get('authorization') || '').startsWith('SyncShow ')) {
    const context = await managerContext(req, access)
    const document = await findServiceDocument(req, context.communityId, syncId)
    if (!document) throw new ServiceDocumentEditorError('SERVICE_NOT_FOUND', 'Service not found.', 404)
    await documentAccess(req, context, document)
    return { context: { ...context, personId: null as number | null, name: 'SyncShow' }, document, role: 'editor' as ShareRole, planner: true }
  }
  const context = await memberContext(req)
  const document = await findServiceDocument(req, context.communityId, syncId)
  if (!document) throw new ServiceDocumentEditorError('SERVICE_NOT_FOUND', 'Service not found.', 404)
  const planner = await documentAccess(req, context, document).then(() => true, () => false)
  if (planner) return { context, document, role: 'editor' as ShareRole, planner }
  const settings = await sharingSettings(req, Number(document.id))
  const role = resolveShareRole({ access: settings.access, entries: await entriesFor(req, Number(document.id), context.personId) })
  if (!role) throw new ServiceDocumentEditorError('MANAGER_REQUIRED', 'Your access does not include this service.', 403)
  return { context, document, role, planner }
}

/** The planner's tools (songs, Scripture, pictures) for planners, and for anyone something is shared with to edit. */
export async function plannerOrSharedEditor(req: PayloadRequest, access: 'read' | 'write' = 'read') {
  try {
    return await managerContext(req, access)
  } catch (error) {
    if (!(error instanceof ServiceDocumentEditorError) || error.code !== 'MANAGER_REQUIRED') throw error
    const context = await memberContext(req)
    if (!await editsSomething(req, context.personId)) throw error
    return context
  }
}

function exactKeys(value: RequestDoc, keys: string[]) {
  const actual = Object.keys(value).sort()
  const expected = [...keys].sort()
  return actual.length === expected.length
    && actual.every((key, index) => key === expected[index])
}

function identifier(value: unknown, label: string) {
  const result = String(value || '').trim()
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(result)) {
    throw new ServiceDocumentEditorError('INVALID_SERVICE', `${label} is invalid.`, 400)
  }
  return result
}

export function managerWrite(data: RequestDoc, routeId: string | null = null) {
  const saveKind = data.saveKind
  if (saveKind !== undefined && !['automatic', 'manual', 'restore'].includes(String(saveKind))) throw new ServiceDocumentEditorError('INVALID_SAVE_KIND', 'Choose a valid save type.', 400)
  const coreData = { ...data }; delete coreData.saveKind
  if (!exactKeys(coreData, [
    'schemaVersion',
    'requestId',
    'syncId',
    'baseSyncVersion',
    'baseRevision',
    'documentSource',
    'status',
  ]) || data.schemaVersion !== 1) {
    throw new ServiceDocumentEditorError('INVALID_SERVICE', 'The service edit is incomplete.', 400)
  }
  const syncId = identifier(data.syncId, 'Service identity')
  if (routeId && routeId !== syncId) {
    throw new ServiceDocumentEditorError('IMMUTABLE_SYNC_ID', 'Service identity cannot change.', 409)
  }
  const requestId = identifier(data.requestId, 'Save request')
  const source = String(data.documentSource || '')
  let document
  try {
    document = serviceCore.parseHeritageServiceDocumentSource(source)
  } catch {
    throw new ServiceDocumentEditorError('INVALID_SERVICE', 'The service content is invalid.', 400)
  }
  const canonicalSource = serviceCore.serializeHeritageServiceDocument(document)
  if (canonicalSource !== source || document.id !== syncId) {
    throw new ServiceDocumentEditorError('INVALID_SERVICE', 'The service content is not canonical.', 400)
  }
  const revision = createHash('sha256').update(source, 'utf8').digest('hex')
  const status = String(data.status || '')
  if (!['planning', 'ready', 'archived', 'cancelled'].includes(status)) {
    throw new ServiceDocumentEditorError('INVALID_SERVICE', 'Service status is invalid.', 400)
  }
  const baseSyncVersion = data.baseSyncVersion === null
    ? null
    : Number(data.baseSyncVersion)
  const baseRevision = data.baseRevision === null
    ? null
    : String(data.baseRevision)
  if ((baseSyncVersion === null) !== (baseRevision === null)
    || (baseSyncVersion !== null
      && (!Number.isSafeInteger(baseSyncVersion)
        || baseSyncVersion < 1
        || !/^[a-f0-9]{64}$/.test(baseRevision || '')))) {
    throw new ServiceDocumentEditorError('INVALID_SERVICE_BASE', 'Reload this service before saving.', 412)
  }
  return {
    write: {
      syncId,
      documentSource: source,
      revision,
      status,
      baseSyncVersion,
      baseRevision,
    },
    idempotencyKey: `manager-service-${requestId}`,
  }
}

export function blankServiceDocument(data: RequestDoc) {
  if (!exactKeys(data, ['schemaVersion', 'requestId', 'syncId', 'title', 'serviceDate', ...(data.presentation !== undefined ? ['presentation'] : [])])) {
    throw new ServiceDocumentEditorError('INVALID_SERVICE', 'New service details are incomplete.', 400)
  }
  const syncId = identifier(data.syncId, 'Service identity')
  const title = String(data.title || '').trim()
  const serviceDate = String(data.serviceDate || '')
  const requestId = identifier(data.requestId, 'Save request')
  if (!title || title.length > 200 || !/^\d{4}-\d{2}-\d{2}$/.test(serviceDate)) {
    throw new ServiceDocumentEditorError('INVALID_SERVICE', 'Enter a service title and date.', 400)
  }
  const now = new Date().toISOString()
  const project = {
    schemaVersion: 1,
    kind: 'syncshow-service-project',
    id: syncId,
    title,
    serviceDate,
    ...(data.presentation !== undefined ? {presentation: serviceCore.normalizePresentationScreens(data.presentation)} : {}),
    createdAt: now,
    updatedAt: now,
    revision: 1,
    preferredProfileId: 'main-sanctuary',
    channelIds: ['english', 'russian', 'media'],
    channels: {
      english: { id: 'english', label: 'English', language: 'en' },
      russian: { id: 'russian', label: 'Russian', language: 'ru' },
      media: { id: 'media', label: 'Media', language: 'und' },
    },
    rootItemIds: [],
    items: {},
    resources: {},
    assets: {},
    presetPack: { id: 'main-sanctuary', version: 1, sha256: null },
  }
  const documentSource = serviceCore.serializeHeritageServiceDocument(
    serviceCore.createHeritageServiceDocument(project),
  )
  return managerWrite({
    schemaVersion: 1,
    requestId,
    syncId,
    baseSyncVersion: null,
    baseRevision: null,
    documentSource,
    status: 'planning',
  })
}

const list: Endpoint = {
  path: '/community/service-documents',
  method: 'get',
  handler: async req => {
    try {
      const context = await managerContext(req, 'read', ['services'])
      const { communityId } = context
      // Device approval belongs to one manager. Only their menu language crosses
      // this boundary, after the device scope and current membership are checked.
      const language = context.workspaceLanguageSource === 'device'
        ? workspaceLanguage((await req.payload.findByID({
          collection: 'users',
          id: context.userId,
          depth: 0,
          overrideAccess: true,
          req,
          select: { preferredLanguage: true },
        })).preferredLanguage)
        : context.workspaceLanguage
      const found = await req.payload.find({
        collection: 'service-documents' as never,
        depth: 0,
        limit: 100,
        sort: ['-serviceDate', '-id'],
        overrideAccess: true,
        showHiddenFields: true,
        req,
        where: { and: [{ community: { equals: communityId } }, { purpose: { not_equals: 'sermon' } }] },
      })
      return json(req, {
        schemaVersion: 1,
        workspaceLanguage: language,
        workspaceLanguageSource: context.workspaceLanguageSource,
        workspaceUserId: context.userId,
        workspaceCommunityId: communityId,
        items: found.docs.map(value => serviceDocumentSummary(value as RequestDoc)),
      })
    } catch (error) {
      return editorError(req, error)
    }
  },
}

const create: Endpoint = {
  path: '/community/service-documents',
  method: 'post',
  handler: async req => {
    try {
      const { communityId } = await managerContext(req, 'write', ['services'])
      const mutation = blankServiceDocument(await boundedJson(req))
      const templates = await serviceTemplates(req, communityId)
      let project = serviceCore.parseHeritageServiceDocumentSource(mutation.write.documentSource).project
      for (const template of templates.filter((value:any)=>value.autoStart)) project = insertReusableSlide(project,template.documentSource,project.rootItemIds.at(-1) || null).project
      mutation.write.documentSource = serviceCore.serializeHeritageServiceDocument(serviceCore.createHeritageServiceDocument(project))
      mutation.write.revision = createHash('sha256').update(mutation.write.documentSource).digest('hex')
      const result = await mutateServiceDocument(
        req,
        communityId,
        mutation.write,
        mutation.idempotencyKey,
      )
      return json(req, {
        schemaVersion: 1,
        serviceDocument: serviceDocumentResponse(result.document),
      }, { status: result.created ? 201 : 200 })
    } catch (error) {
      return editorError(req, error)
    }
  },
}

const read: Endpoint = {
  path: '/community/service-documents/:syncId',
  method: 'get',
  handler: async req => {
    try {
      const syncId = identifier(req.routeParams?.syncId, 'Service identity')
      const { document, role, planner } = await documentRole(req, syncId)
      const serviceDocument = serviceDocumentResponse(document)
      // Only editors see the operator's and the team's notes.
      if (role !== 'editor') serviceDocument.documentSource = withoutPrivateNotes(serviceDocument.documentSource)
      return json(req, {
        schemaVersion: 1,
        serviceDocument,
        access: { role, planner, canShare: role === 'editor' },
      })
    } catch (error) {
      return editorError(req, error)
    }
  },
}

const update: Endpoint = {
  path: '/community/service-documents/:syncId',
  method: 'put',
  handler: async req => {
    try {
      const syncId = identifier(req.routeParams?.syncId, 'Service identity')
      // What is being saved decides the checkbox (its purpose never changes); or it was shared to edit.
      let found
      try { found = await documentRole(req, syncId, 'write') } catch (error) {
        if (!(error instanceof ServiceDocumentEditorError) || error.code !== 'SERVICE_NOT_FOUND') throw error
        // Saving one that isn't there yet makes a whole service: that needs "Service slides".
        const context = await managerContext(req, 'write')
        await documentAccess(req, context, null)
        found = { context, document: null, role: 'editor' as ShareRole }
      }
      const { context, document: stored, role } = found
      if (role !== 'editor') throw new ServiceDocumentEditorError('MANAGER_REQUIRED', 'This service was shared with you to look at, not to change.', 403)
      const { communityId } = context
      const input = await boundedJson(req)
      const mutation = managerWrite(input, syncId)
      const actor = req.user || (await req.payload.auth({ headers: req.headers })).user
      const savedBy = (req.headers.get('authorization') || '').startsWith('SyncShow ') ? 'SyncShow' : String(actor?.displayName || 'Church manager').slice(0, 200)
      const result = await mutateServiceDocument(
        req,
        communityId,
        mutation.write,
        mutation.idempotencyKey,
        { editorSave: { saveKind: (input.saveKind || 'manual') as 'automatic' | 'manual' | 'restore', savedBy } },
      )
      // A preacher's slides: services that follow this sermon catch up (now for Save, once they pause otherwise).
      if (stored?.purpose === 'sermon' && syncId.startsWith('slides-')) {
        scheduleLinkedSermonRefresh(req.payload, Number(communityId), syncId.slice('slides-'.length), input.saveKind === 'manual' || !input.saveKind)
      }
      return json(req, {
        schemaVersion: 1,
        serviceDocument: serviceDocumentResponse(result.document),
      })
    } catch (error) {
      return editorError(req, error)
    }
  },
}

const songLibraryList: Endpoint = {
  path: '/community/service-documents/library/songs',
  method: 'get',
  handler: async req => {
    try {
      const { communityId } = await plannerOrSharedEditor(req)
      // Every song: a church's library is longer than one page.
      const found = await req.payload.find({
        collection: 'songs',
        depth: 0,
        pagination: false,
        sort: ['title', 'id'],
        overrideAccess: true,
        showHiddenFields: true,
        req,
        where: {
          and: [
            { community: { equals: communityId } },
            { status: { not_equals: 'archived' } },
          ],
        },
      })
      const items = found.docs
        .map(value => serializeSongForSync(value as unknown as RequestDoc))
        .filter(value => value.syncDocuments.length > 0)
        .map(value => ({
          syncId: value.syncId,
          syncVersion: value.syncVersion,
          title: value.title,
          russianTitle: value.russianTitle,
          defaultSongLanguage: value.defaultSongLanguage,
          rightsStatus: value.rightsStatus,
          visibility: value.visibility,
          documentCount: value.syncDocuments.length,
          previewSections: firstSongSections(legacyFieldsFromSyncDocuments(value.syncDocuments)),
          updatedAt: value.updatedAt,
        }))
      return json(req, { schemaVersion: 1, items })
    } catch (error) {
      return editorError(req, error)
    }
  },
}

const songLibraryRead: Endpoint = {
  path: '/community/service-documents/library/songs/:syncId',
  method: 'get',
  handler: async req => {
    try {
      const { communityId } = await plannerOrSharedEditor(req)
      const syncId = identifier(req.routeParams?.syncId, 'Song identity')
      const song = (await req.payload.find({
        collection: 'songs',
        depth: 0,
        limit: 1,
        overrideAccess: true,
        showHiddenFields: true,
        req,
        where: {
          and: [
            { community: { equals: communityId } },
            { syncId: { equals: syncId } },
            { status: { not_equals: 'archived' } },
          ],
        },
      })).docs[0]
      if (!song) {
        throw new ServiceDocumentEditorError('SONG_NOT_FOUND', 'Song not found.', 404)
      }
      const item = serializeSongForSync(song as unknown as RequestDoc)
      if (!item.syncDocuments.length) {
        throw new ServiceDocumentEditorError(
          'SONG_NOT_READY',
          'This song has no reviewed SyncShow document to pin.',
          409,
        )
      }
      return json(req, {
        schemaVersion: 1,
        item: {
          syncId: item.syncId,
          syncVersion: item.syncVersion,
          title: item.title,
          russianTitle: item.russianTitle,
          defaultSongLanguage: item.defaultSongLanguage,
          sectionPrimaryLanguages: item.sectionPrimaryLanguages,
          projectionStyle: item.projectionStyle,
          rightsStatus: item.rightsStatus,
          visibility: item.visibility,
          syncDocuments: item.syncDocuments,
          updatedAt: item.updatedAt,
        },
      })
    } catch (error) {
      return editorError(req, error)
    }
  },
}

const bibleLibraryRead: Endpoint = {
  path: '/community/service-documents/library/bible-passage',
  method: 'post',
  handler: async req => {
    try {
      const { communityId } = await plannerOrSharedEditor(req)
      const data = await boundedJson(req)
      const lookupKeys = ['schemaVersion', 'bookId', 'chapter', 'startVerse', 'endVerse']
      if (!exactKeys(data, [...lookupKeys, ...(data.translations !== undefined ? ['translations'] : []), ...(data.verseNumbers !== undefined ? ['verseNumbers'] : [])])
        || data.schemaVersion !== 1) {
        throw new ServiceDocumentEditorError(
          'INVALID_BIBLE_RANGE',
          'Bible lookup details are incomplete.',
          400,
        )
      }
      let translations: { english: string; russian: string } | undefined
      if (data.translations !== undefined) {
        const selected = data.translations as RequestDoc
        if (!selected || typeof selected !== 'object' || !exactKeys(selected, ['english', 'russian'])
          || ![selected.english, selected.russian].every(value => typeof value === 'string' && /^[A-Z][A-Z0-9-]{1,31}$/.test(value))) {
          throw new BibleImportError('INVALID_BIBLE_SELECTION', 'Choose an available translation for each screen.')
        }
        translations = selected as { english: string; russian: string }
      }
      const passage = await loadHeritageServiceBiblePassage({
        schemaVersion: 1,
        bookId: data.bookId,
        start: { chapter: data.chapter, verse: data.startVerse },
        end: { chapter: data.chapter, verse: data.endVerse },
      }, { translations, verseNumbers: data.verseNumbers, importedPassage: (id, range) => installedBiblePassage(req, communityId, id, range) })
      return json(req, { schemaVersion: 1, passage })
    } catch (error) {
      return editorError(req, error)
    }
  },
}

const bibleLibraryCatalog: Endpoint = {
  path: '/community/service-documents/library/bible-passage',
  method: 'get',
  handler: async req => {
    try {
      const { communityId } = await plannerOrSharedEditor(req)
      const installed = await installedBibleCatalog(req, communityId)
      return json(req, {
        schemaVersion: 1,
        translations: [...BUILTIN_BIBLES, ...ONLINE_BIBLES.filter(source => !installed.some(edition => edition.id === source.id)), ...installed],
        books: CANONICAL_BIBLE_BOOKS.map(book => ({
          id: book.id,
          name: book.name,
          chapters: book.chapters,
        })),
      })
    } catch (error) {
      return editorError(req, error)
    }
  },
}

const uploadAsset: Endpoint = {
  path: '/community/service-documents/assets/:assetId',
  method: 'put',
  handler: async req => {
    try {
      const { communityId } = await plannerOrSharedEditor(req, 'write')
      const asset = await storeServiceDocumentAsset(
        req,
        communityId,
        req.routeParams?.assetId,
        { requireDeclaredMetadata: false },
      )
      return json(req, { schemaVersion: 1, asset }, {
        status: 201,
        headers: {
          ETag: `"${asset.sha256}"`,
          Location: `/api/community/service-documents/assets/${encodeURIComponent(asset.id)}`,
        },
      })
    } catch (error) {
      return editorError(req, error)
    }
  },
}

const readAsset: Endpoint = {
  path: '/community/service-documents/:syncId/assets/:assetId',
  method: 'get',
  handler: async req => {
    try {
      const syncId = identifier(req.routeParams?.syncId, 'Service identity')
      const identity = serviceDocumentAssetId(req.routeParams?.assetId)
      const { context, document: stored } = await documentRole(req, syncId)
      const { communityId } = context
      let document
      try {
        document = serviceCore.parseHeritageServiceDocumentSource(
          String(stored.documentSource || ''),
        )
      } catch {
        throw new ServiceDocumentEditorError(
          'INVALID_SERVICE_STATE',
          'Stored service content is invalid.',
          500,
        )
      }
      const asset = document.project.assets[identity.id]
      if (!asset || !['image', 'video'].includes(asset.kind)) {
        throw new ServiceDocumentAssetError(
          'SERVICE_ASSET_NOT_FOUND',
          'That media file is not part of this service revision.',
          404,
        )
      }
      const bytes = await readServiceDocumentAsset(communityId, asset)
      return new Response(new Uint8Array(bytes), {
        status: 200,
        headers: responseHeaders(req, {
          'Content-Type': asset.mediaType,
          'Content-Length': String(asset.size),
          ETag: `"${asset.sha256}"`,
        }),
      })
    } catch (error) {
      return editorError(req, error)
    }
  },
}

async function serviceTemplates(req: PayloadRequest, communityId: number): Promise<any[]> {
  const church:any = await req.payload.findByID({collection:'communities',id:communityId,depth:0,overrideAccess:true,showHiddenFields:true,req})
  return Array.isArray(church.presentationSlides) ? church.presentationSlides : []
}
const reusableSlides: Endpoint = {path:'/community/service-documents/library/slides',method:'get',handler:async req=>{
  try { const {communityId}=await plannerOrSharedEditor(req); return json(req,{items:await serviceTemplates(req,communityId)}) } catch(error) {return editorError(req,error)}
}}
const saveReusableSlide: Endpoint = {path:'/community/service-documents/library/slides/:id',method:'put',handler:async req=>{
  try {
    const {communityId}=await managerContext(req,'write'), id=identifier(req.routeParams?.id,'Slide identity'), data=await boundedJson(req)
    const current=await serviceTemplates(req,communityId)
    let next=current.filter(value=>value.id!==id)
    if (data.remove !== true) {
      const title=String(data.title || '').trim()
      if (!title || title.length>200 || next.length>=50) throw new ServiceDocumentEditorError('INVALID_TEMPLATE','Name the reusable slide (up to 50 slides).',422)
      const project=serviceCore.parseHeritageServiceDocumentSource(String(data.documentSource || '')).project
      if(!project.rootItemIds.length || project.rootItemIds.length>MAX_TEMPLATE_SLIDES) throw new ServiceDocumentEditorError('INVALID_TEMPLATE',`Choose between 1 and ${MAX_TEMPLATE_SLIDES} slides.`,422)
      let documentSource:string
      try { documentSource=extractReusableSlides(project,project.rootItemIds) } catch(error) { throw new ServiceDocumentEditorError('INVALID_TEMPLATE',error instanceof Error ? error.message : 'Choose other slides.',422) }
      for(const asset of Object.values(project.assets)) await readServiceDocumentAsset(communityId,asset)
      // A template changed (its slides, its name) keeps its place in Templates; a new one goes last.
      const entry={id,title,autoStart:data.autoStart===true,documentSource}, place=current.findIndex(value=>value.id===id)
      if(place>=0) next.splice(place,0,entry); else next.push(entry)
    }
    await req.payload.update({collection:'communities',id:communityId,data:{presentationSlides:next} as never,overrideAccess:true,req})
    return json(req,{items:next})
  } catch(error) {return editorError(req,error)}
}}
const reusableSlideAsset: Endpoint = {path:'/community/service-documents/library/slides/:id/assets/:assetId',method:'get',handler:async req=>{
  try {
    const {communityId}=await plannerOrSharedEditor(req)
    const template=(await serviceTemplates(req,communityId)).find(value=>value.id===req.routeParams?.id)
    if(!template) throw new ServiceDocumentEditorError('NOT_FOUND','Slide not found.',404)
    const asset=serviceCore.parseHeritageServiceDocumentSource(template.documentSource).project.assets[String(req.routeParams?.assetId)]
    if(!asset) throw new ServiceDocumentEditorError('NOT_FOUND','Media not found.',404)
    const bytes=await readServiceDocumentAsset(communityId,asset)
    return new Response(new Uint8Array(bytes),{headers:responseHeaders(req,{'Content-Type':asset.mediaType})})
  } catch(error) {return editorError(req,error)}
}}

// ── The media library: every picture and video the church's services and sermons have shown ──

// The newest services and sermons it looks through; each is read again only when it changes.
const MEDIA_DOCUMENTS = 300
const mediaDocuments = new Map<string, { revision: number, document: MediaDocument }>()
// Pictures are asked for one by one as the library shows them, so the library itself is kept a little while.
const MEDIA_FRESH_MS = 30_000
const mediaLibraries = new Map<number, { at: number, library: ReturnType<typeof collectMedia>, used: Set<string>, records: Map<string, MediaRecord> }>()
const mediaPreviews = new Map<string, Buffer>()
const MEDIA_PREVIEWS = 400
const MEDIA_KEY = /^(sha256:[a-f0-9]{64}|[a-z0-9_-]{1,40}=sha256:[a-f0-9]{64}(\|[a-z0-9_-]{1,40}=sha256:[a-f0-9]{64}){1,7})$/

async function mediaSettings(req: PayloadRequest, communityId: number): Promise<MediaSetting[]> {
  const church: any = await req.payload.findByID({ collection: 'communities', id: communityId, depth: 0, overrideAccess: true, showHiddenFields: true, req })
  return Array.isArray(church.presentationMedia) ? church.presentationMedia : []
}

async function mediaLibraryOf(req: PayloadRequest, communityId: number, fresh = false) {
  const kept = mediaLibraries.get(communityId)
  if (kept && !fresh && Date.now() - kept.at < MEDIA_FRESH_MS) return kept
  const found = await req.payload.find({
    collection: 'service-documents' as never, depth: 0, limit: MEDIA_DOCUMENTS, sort: ['-serviceDate', '-id'], overrideAccess: true, showHiddenFields: true, req,
    where: { community: { equals: communityId } },
    select: { syncId: true, title: true, serviceDate: true, revision: true, documentSource: true } as never,
  })
  const documents: MediaDocument[] = []
  for (const value of found.docs as RequestDoc[]) {
    const syncId = String(value.syncId || ''), revision = Number(value.revision || 0)
    const cacheKey = `${communityId}|${syncId}`
    let entry = mediaDocuments.get(cacheKey)
    if (!entry || entry.revision !== revision) {
      try {
        const project = serviceCore.parseHeritageServiceDocumentSource(String(value.documentSource || ''), { requireCanonical: false }).project
        entry = { revision, document: { syncId, title: String(value.title || project.title || ''), date: value.serviceDate ? String(value.serviceDate).slice(0, 10) : null, project } }
        mediaDocuments.set(cacheKey, entry)
      } catch { continue }
    }
    documents.push(entry.document)
  }
  const settings = await mediaSettings(req, communityId)
  const library = collectMedia(documents, settings)
  const used = new Set(documents.flatMap(document => mediaUses(document.project).map(use => use.key)))
  const records = new Map<string, MediaRecord>()
  for (const item of [...library.items, ...library.hidden]) for (const record of Object.values(item.assets)) records.set(record.id, record)
  const result = { at: Date.now(), library, used, records }
  mediaLibraries.set(communityId, result)
  return result
}

/** An uploaded file's record, as libre.show describes it after the upload. */
function mediaRecord(value: any): MediaRecord {
  const identity = serviceDocumentAssetId(value?.id)
  const kind = value?.kind === 'video' ? 'video' : value?.kind === 'image' ? 'image' : null
  const mediaType = String(value?.mediaType || '')
  if (!kind || value?.sha256 !== identity.sha256 || !Number.isSafeInteger(value?.size) || value.size < 1
    || !(kind === 'video' ? ['video/mp4', 'video/webm'] : ['image/png', 'image/jpeg', 'image/webp']).includes(mediaType))
    throw new ServiceDocumentEditorError('INVALID_MEDIA', 'Upload the picture or video again.', 422)
  const text = (field: string, limit: number) => typeof value[field] === 'string' ? value[field].slice(0, limit) : ''
  const record: MediaRecord = { id: identity.id, kind, mediaType, size: value.size, sha256: identity.sha256, fileName: text('fileName', 180), storedName: text('storedName', 120),
    createdAt: text('createdAt', 40), altText: text('altText', 180), attribution: text('attribution', 200) }
  for (const field of ['width', 'height', 'orientation']) if (Number.isSafeInteger(value[field]) && value[field] > 0) record[field] = value[field]
  return record
}

const mediaLibrary: Endpoint = {
  path: '/community/service-documents/library/media', method: 'get', handler: async req => {
    try {
      const { communityId } = await managerContext(req, 'read')
      const hidden = new URL(req.url || 'http://localhost').searchParams.get('hidden') === '1'
      const { library } = await mediaLibraryOf(req, communityId, true)
      return json(req, hidden ? { items: library.hidden, hidden: library.hidden.length } : { items: library.items, hidden: library.hidden.length })
    } catch (error) { return editorError(req, error) }
  },
}

const saveMediaLibrary: Endpoint = {
  path: '/community/service-documents/library/media', method: 'put', handler: async req => {
    try {
      const { communityId } = await managerContext(req, 'write')
      const data = await boundedJson(req)
      const key = typeof data.key === 'string' ? data.key : ''
      if (!MEDIA_KEY.test(key)) throw new ServiceDocumentEditorError('INVALID_MEDIA', 'Choose a picture or video in Media.', 422)
      const flag = (name: string) => {
        if (data[name] === undefined) return undefined
        if (typeof data[name] !== 'boolean') throw new ServiceDocumentEditorError('INVALID_MEDIA', 'Choose a picture or video in Media.', 422)
        return data[name] as boolean
      }
      if (data.title !== undefined && (typeof data.title !== 'string' || data.title.length > 200)) throw new ServiceDocumentEditorError('INVALID_MEDIA', 'Name it in up to 200 characters.', 422)
      let asset: MediaRecord | undefined
      if (data.asset !== undefined) {
        asset = mediaRecord(data.asset)
        if (asset.id !== key) throw new ServiceDocumentEditorError('INVALID_MEDIA', 'Upload the picture or video again.', 422)
        // The file itself must already be with the church (uploaded as a service's pictures are).
        await readServiceDocumentAsset(communityId, asset)
      }
      const { used } = await mediaLibraryOf(req, communityId)
      const next = changedMediaSettings(await mediaSettings(req, communityId),
        { key, title: data.title as string | undefined, pinned: flag('pinned'), hidden: flag('hidden'), asset, remove: data.remove === true }, new Date().toISOString(), used.has(key))
      if (next.length > MAX_MEDIA_SETTINGS) throw new ServiceDocumentEditorError('INVALID_MEDIA', 'Media keeps up to 1,000 names, pins and uploads. Unpin or hide some first.', 422)
      await req.payload.update({ collection: 'communities', id: communityId, data: { presentationMedia: next } as never, overrideAccess: true, req })
      const { library } = await mediaLibraryOf(req, communityId, true)
      return json(req, { items: library.items, hidden: library.hidden.length })
    } catch (error) { return editorError(req, error) }
  },
}

const mediaLibraryAsset: Endpoint = {
  path: '/community/service-documents/library/media/assets/:assetId', method: 'get', handler: async req => {
    try {
      const { communityId } = await managerContext(req, 'read')
      const id = String(req.routeParams?.assetId || '')
      let found = await mediaLibraryOf(req, communityId)
      if (!found.records.has(id)) found = await mediaLibraryOf(req, communityId, true)
      const asset = found.records.get(id)
      if (!asset) throw new ServiceDocumentEditorError('NOT_FOUND', 'Media not found.', 404)
      const small = new URL(req.url || 'http://localhost').searchParams.get('size') === 'small'
      if (small && asset.kind !== 'image') throw new ServiceDocumentEditorError('NOT_FOUND', 'Videos have no preview here.', 404)
      if (small) {
        // A small picture for the library's grid: a phone shows dozens without fetching each full one.
        let preview = mediaPreviews.get(asset.sha256)
        if (!preview) {
          preview = await sharp(await readServiceDocumentAsset(communityId, asset), { limitInputPixels: 100_000_000 })
            .rotate().resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true }).webp({ quality: 72 }).toBuffer()
          mediaPreviews.set(asset.sha256, preview)
          if (mediaPreviews.size > MEDIA_PREVIEWS) mediaPreviews.delete(mediaPreviews.keys().next().value as string)
        }
        return new Response(new Uint8Array(preview), { headers: responseHeaders(req, { 'Content-Type': 'image/webp', 'Content-Length': String(preview.length) }) })
      }
      const bytes = await readServiceDocumentAsset(communityId, asset)
      return new Response(new Uint8Array(bytes), { headers: responseHeaders(req, { 'Content-Type': asset.mediaType, 'Content-Length': String(asset.size), ETag: `"${asset.sha256}"` }) })
    } catch (error) { return editorError(req, error) }
  },
}

const saveSongLayout: Endpoint = {
  path:'/community/service-documents/library/songs/:syncId/layout',method:'post',handler:async req=>{
    try {
      const {communityId}=await managerContext(req, 'write')
      const syncId=identifier(req.routeParams?.syncId,'Song identity')
      const data=await boundedJson(req)
      let projectionStyle
      try {projectionStyle=typography.normalizeTextStyle(data)} catch {throw new ServiceDocumentEditorError('INVALID_LAYOUT','Choose a valid song font size and alignment.',400)}
      const song=(await req.payload.find({collection:'songs',req,depth:0,limit:1,overrideAccess:true,where:{and:[{community:{equals:communityId}},{syncId:{equals:syncId}},{status:{not_equals:'archived'}}]}})).docs[0]
      if(!song)throw new ServiceDocumentEditorError('SONG_NOT_FOUND','Song not found.',404)
      await req.payload.update({collection:'songs',id:song.id,req,overrideAccess:true,data:{projectionStyle}})
      return json(req,{saved:true,projectionStyle})
    } catch(error){return editorError(req,error)}
  }
}

export const managerServiceDocumentEndpoints: Endpoint[] = [
  list,
  create,
  reusableSlides, saveReusableSlide, reusableSlideAsset,
  mediaLibrary, saveMediaLibrary, mediaLibraryAsset,
  songLibraryList,
  songLibraryRead, saveSongLayout,
  bibleLibraryCatalog,
  bibleLibraryRead,
  read,
  update,
  uploadAsset,
  readAsset,
]
