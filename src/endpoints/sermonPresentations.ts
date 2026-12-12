import type { Endpoint } from 'payload'
import { createHash, randomUUID } from 'node:crypto'
import serviceCore from '../../packages/service-core/node.js'
import { createSermonRevision, parseSermonDocument } from '@/lib/syncshow/SermonDocument'
import { createCanonicalSermon, findCanonicalSermon } from '@/lib/syncshow/CanonicalSermonStore'
import { SyncShowProtocolError } from '@/lib/syncShowProtocol'
import { managerContext as sermonManager, assertLiveManager, assignPreacher, boundedJson, endpointError, ownPreacherId, SermonPreparationEndpointError } from './sermonPreparations'
import { managerContext, blankServiceDocument, editorError, json, personIdOf, preachesSermon } from './serviceDocuments'
import { findServiceDocument, mutateServiceDocument, serviceDocumentResponse, updateSermonWithCas } from './syncShow'

export const sermonPresentationEndpoints: Endpoint[] = [
  { path: '/community/sermon-drafts', method: 'post', handler: async req => {
    try {
      const { communityId, userId, permissions } = await sermonManager(req)
      const input = await boundedJson(req)
      // "Sermons" may name any preacher (or none); "Own sermons" prepares their own.
      const keys = Object.keys(input).filter(key => key !== 'preacherId').sort().join(',')
      const chosen = input.preacherId === undefined || input.preacherId === null ? null : Number(input.preacherId)
      if (chosen !== null && (!Number.isSafeInteger(chosen) || chosen < 1)) throw new SyncShowProtocolError('INVALID_DRAFT', 'Choose a preacher from the directory.', 400)
      const preacher = permissions.has('sermons') ? chosen : await ownPreacherId(req, userId, communityId)
      if (keys !== 'language,requestId,serviceDate,speaker,title' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(String(input.requestId))) throw new SyncShowProtocolError('INVALID_DRAFT', 'Invalid sermon details or retry identity.', 400)
      if (typeof input.title !== 'string' || input.title.trim().length > 200) throw new SyncShowProtocolError('INVALID_DRAFT', 'Enter a title of at most 200 characters.', 400)
      let revision
      try {
        revision = createSermonRevision({ schemaVersion: 3, kind: 'syncshow-sermon', id: `sermon-${input.requestId}`, titles: { [String(input.language)]: input.title.trim() }, defaultLanguage: input.language,
          speaker: { id: null, name: input.speaker }, serviceDate: input.serviceDate, series: null, outline: [], sources: [], references: [], media: [], body: [],
          publication: { status: 'draft', visibility: 'private', publishedAt: null, canonicalUrl: null } })
      } catch (error) { throw new SyncShowProtocolError('INVALID_DRAFT', (error as Error).message, 400) }
      const result = await createCanonicalSermon(req, communityId, { syncId: revision.document.id, revision: revision.sha256, documentSource: revision.source }, `manager-draft-${input.requestId}`, { authorize: database => assertLiveManager(database, userId, communityId) })
      if (result.created && preacher !== null) await assignPreacher(req, communityId, Number(result.sermon.id), preacher)
      return json(req, { syncId: revision.document.id, recordId: result.sermon.id }, { status: result.created ? 201 : 200 })
    } catch (error) { return endpointError(req, error) }
  } },
  { path: '/community/sermon-presentations', method: 'get', handler: async req => {
    try {
      // Service planners pick from these sermons ("Add whole sermon"); "Sermons" prepares them all; a preacher sees their own.
      const context = await managerContext(req, 'read', ['services', 'sermons', 'own-sermons'])
      const { communityId, permissions } = context
      const everything = permissions.has('services') || permissions.has('sermons')
      const me = await personIdOf(req, context.userId, communityId)
      const meName = me ? String((await req.payload.findByID({ collection: 'people', id: me, depth: 0, overrideAccess: true, req, disableErrors: true }) as Record<string, unknown> | null)?.fullName || '') : ''
      if (!everything && !me) return json(req, { items: [], me: null, meName: '', mayChoosePreacher: false, people: [] })
      // Hidden fields too: each item says which revision it lists, so a change can be checked against it.
      const found = await req.payload.find({ collection: 'sermons', req, depth: 1, limit: 1000, sort: ['-createdAt', '-id'], overrideAccess: true, showHiddenFields: true,
        where: { and: [{ community: { equals: communityId } }, { syncId: { exists: true } }, { syncPublicationStatus: { not_equals: 'archived' } },
          ...(everything ? [] : [{ preacher: { equals: me } }])] } })
      const people = permissions.has('sermons') ? (await req.payload.find({ collection: 'people', req, depth: 0, limit: 2000, pagination: false, overrideAccess: true,
        sort: 'fullName', where: { and: [{ community: { equals: communityId } }, { status: { not_equals: 'inactive' } }] } })).docs.map(person => ({ id: person.id, name: person.fullName })) : []
      const preacherOf = (doc: Record<string, any>) => doc.preacher && typeof doc.preacher === 'object' ? { id: doc.preacher.id, name: doc.preacher.fullName } : null
      return json(req, { items: found.docs.map(doc => ({ syncId: doc.syncId, recordId: doc.id, title: doc.title, speaker: doc.speaker, preacher: preacherOf(doc as Record<string, any>),
        serviceDate: String(doc.preachedAt || '').slice(0, 10), createdAt: doc.createdAt, revision: String((doc as unknown as Record<string, unknown>).syncCurrentRevision || ''),
        published: (doc as unknown as Record<string, unknown>).syncPublicationStatus === 'published' })),
        me, meName, mayChoosePreacher: permissions.has('sermons'), people })
    } catch (error) { return editorError(req, error) }
  } },
  ...(['get', 'post'] as const).map(method => ({ path: '/community/sermon-presentations/:syncId', method, handler: async (req: Parameters<NonNullable<Endpoint['handler']>>[0]) => {
    try {
      const context = await managerContext(req, method === 'post' ? 'write' : 'read', method === 'post' ? ['sermons', 'own-sermons'] : ['services', 'sermons', 'own-sermons'])
      const { communityId, permissions } = context
      const syncId = String(req.routeParams?.syncId || '')
      const sermon = await findCanonicalSermon(req, communityId, syncId)
      if (!sermon) throw new SyncShowProtocolError('SERMON_NOT_FOUND', 'Sermon not found.', 404)
      // Service planners read any sermon to add it; preparing needs "Sermons", or "Own sermons" for its preacher.
      const mayAll = permissions.has('sermons') || (method === 'get' && permissions.has('services'))
      if (!mayAll && !await preachesSermon(req, context, sermon)) throw new SyncShowProtocolError('SERMON_NOT_FOUND', 'Sermon not found.', 404)
      const document = parseSermonDocument(String(sermon.syncCurrentDocumentSource))
      if (document.publication.status === 'archived') throw new SyncShowProtocolError('SERMON_ARCHIVED', 'This sermon is archived.', 409)
      const presentationId = `slides-${syncId}`
      let presentation = await findServiceDocument(req, communityId, presentationId)
      if (!presentation && method === 'post') {
        const write = blankServiceDocument({ schemaVersion: 1, requestId: randomUUID(), syncId: presentationId, title: document.titles[document.defaultLanguage].slice(0, 200), serviceDate: document.serviceDate })
        try { presentation = (await mutateServiceDocument(req, communityId, write.write, `presentation-${syncId}`, { sermonPresentationId: Number(sermon.id) })).document }
        catch (error) {
          if (!(error instanceof SyncShowProtocolError) || error.code !== 'SERVICE_DOCUMENT_EXISTS') throw error
          presentation = await findServiceDocument(req, communityId, presentationId)
        }
      }
      if (presentation && (presentation.purpose !== 'sermon' || Number(typeof presentation.sermon === 'object' ? (presentation.sermon as any)?.id : presentation.sermon) !== Number(sermon.id))) throw new SyncShowProtocolError('PRESENTATION_CONFLICT', 'This presentation identity is already in use.', 409)
      return json(req, { serviceDocument: presentation ? serviceDocumentResponse(presentation) : null, sermonDocument: document, sermonRevision: sermon.syncCurrentRevision })
    } catch (error) { return editorError(req, error) }
  } })),
  // A sermon's title, speaker and date, changed after it was made: "Sermons" for any sermon, "Own
  // sermons" for the preacher's own. The change is checked against the revision the person saw and
  // saved as SyncShow saves a sermon (a new version, in the change feed); the sermon's slides then
  // take the new title and date, so the slide editor shows them too.
  { path: '/community/sermon-presentations/:syncId', method: 'patch', handler: async req => {
    try {
      const context = await managerContext(req, 'write', ['sermons', 'own-sermons'])
      const { communityId, permissions } = context
      const syncId = String(req.routeParams?.syncId || '')
      const sermon = await findCanonicalSermon(req, communityId, syncId)
      if (!sermon) throw new SyncShowProtocolError('SERMON_NOT_FOUND', 'Sermon not found.', 404)
      if (!permissions.has('sermons') && !await preachesSermon(req, context, sermon)) throw new SyncShowProtocolError('SERMON_NOT_FOUND', 'Sermon not found.', 404)
      const input = await boundedJson(req)
      if (Object.keys(input).sort().join(',') !== 'baseRevision,serviceDate,speaker,title') {
        throw new SyncShowProtocolError('INVALID_SERMON_DETAILS', 'Send the title, speaker, date and the revision being changed.', 400)
      }
      const title = typeof input.title === 'string' ? input.title.trim() : ''
      const speaker = typeof input.speaker === 'string' ? input.speaker.trim() : ''
      const serviceDate = typeof input.serviceDate === 'string' ? input.serviceDate : ''
      if (!title || title.length > 200) throw new SyncShowProtocolError('INVALID_SERMON_DETAILS', 'Enter a title of at most 200 characters.', 400)
      if (!speaker || speaker.length > 200) throw new SyncShowProtocolError('INVALID_SERMON_DETAILS', 'Enter the speaker’s name (at most 200 characters).', 400)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(serviceDate)) throw new SyncShowProtocolError('INVALID_SERMON_DETAILS', 'Choose the date.', 400)
      if (String(input.baseRevision) !== String(sermon.syncCurrentRevision)) {
        throw new SyncShowProtocolError('VERSION_CONFLICT', 'This sermon changed since you opened it. Open it again, then make your change.', 412)
      }
      const document = parseSermonDocument(String(sermon.syncCurrentDocumentSource))
      if (document.publication.status === 'archived') throw new SyncShowProtocolError('SERMON_ARCHIVED', 'This sermon is archived.', 409)
      if (document.publication.status === 'published') throw new SyncShowProtocolError('SERMON_PUBLISHED', 'This sermon is on the church website. Take it off the website first (Publish sermons, in the church workspace), then change it.', 409)
      let revision
      try {
        revision = createSermonRevision({ ...document, titles: { ...document.titles, [document.defaultLanguage]: title }, speaker: { ...document.speaker, name: speaker }, serviceDate })
      } catch (error) { throw new SyncShowProtocolError('INVALID_SERMON_DETAILS', (error as Error).message, 400) }
      const updated = revision.sha256 === String(sermon.syncCurrentRevision) ? sermon
        : await updateSermonWithCas(req, communityId, sermon, Number(sermon.syncVersion), { syncId, revision: revision.sha256, documentSource: revision.source })
      if (!updated) throw new SyncShowProtocolError('VERSION_CONFLICT', 'This sermon changed since you opened it. Open it again, then make your change.', 412)
      await renameSermonSlides(req, communityId, syncId, title, serviceDate)
      return json(req, { syncId, title, speaker, serviceDate, revision: String(updated.syncCurrentRevision) })
    } catch (error) { return editorError(req, error) }
  } },
  // Archive: the sermon leaves the lists for good, and paired SyncShow computers see it archived too.
  // Services that already include it keep their copy of its slides. "Own sermons" archives their own.
  { path: '/community/sermon-presentations/:syncId/archive', method: 'post', handler: async req => {
    try {
      const context = await managerContext(req, 'write', ['sermons', 'own-sermons'])
      const { communityId, permissions } = context
      const syncId = String(req.routeParams?.syncId || '')
      const sermon = await findCanonicalSermon(req, communityId, syncId)
      if (!sermon) throw new SyncShowProtocolError('SERMON_NOT_FOUND', 'Sermon not found.', 404)
      if (!permissions.has('sermons') && !await preachesSermon(req, context, sermon)) throw new SyncShowProtocolError('SERMON_NOT_FOUND', 'Sermon not found.', 404)
      const input = await boundedJson(req)
      if (Object.keys(input).join(',') !== 'baseRevision') throw new SyncShowProtocolError('INVALID_SERMON_ARCHIVE', 'Send the revision being archived.', 400)
      if (sermon.syncArchived === true) return json(req, { syncId, archived: true })
      if (String(input.baseRevision) !== String(sermon.syncCurrentRevision)) {
        throw new SyncShowProtocolError('VERSION_CONFLICT', 'This sermon changed since you opened it. Open the list again, then archive it.', 412)
      }
      // An archived sermon can't be taken off the website any more, so that comes first.
      if (sermon.syncPublicationStatus === 'published') {
        throw new SyncShowProtocolError('SERMON_PUBLISHED', 'This sermon is on the church website. Take it off the website first (Publish sermons, in the church workspace), then archive it.', 409)
      }
      const document = parseSermonDocument(String(sermon.syncCurrentDocumentSource))
      const revision = createSermonRevision({ ...document, publication: { status: 'archived', visibility: 'private', publishedAt: null, canonicalUrl: null } })
      const updated = await updateSermonWithCas(req, communityId, sermon, Number(sermon.syncVersion), { syncId, revision: revision.sha256, documentSource: revision.source })
      if (!updated) throw new SyncShowProtocolError('VERSION_CONFLICT', 'This sermon changed since you opened it. Open the list again, then archive it.', 412)
      return json(req, { syncId, archived: true })
    } catch (error) { return editorError(req, error) }
  } },
  // "Sermons": choose or change a sermon's preacher (someone in the directory, or nobody).
  { path: '/community/sermon-presentations/:syncId/preacher', method: 'post', handler: async req => {
    try {
      const { communityId } = await managerContext(req, 'write', ['sermons'])
      const sermon = await findCanonicalSermon(req, communityId, String(req.routeParams?.syncId || ''))
      if (!sermon) throw new SyncShowProtocolError('SERMON_NOT_FOUND', 'Sermon not found.', 404)
      const input = await boundedJson(req)
      const personId = input.personId === null ? null : Number(input.personId)
      if (personId !== null && (!Number.isSafeInteger(personId) || personId < 1)) throw new SyncShowProtocolError('INVALID_PREACHER', 'Choose someone from the directory.', 400)
      const updated = await assignPreacher(req, communityId, Number(sermon.id), personId) as Record<string, any>
      return json(req, { preacher: updated.preacher && typeof updated.preacher === 'object' ? { id: updated.preacher.id, name: updated.preacher.fullName } : null })
    } catch (error) { return error instanceof SermonPreparationEndpointError ? endpointError(req, error) : editorError(req, error) }
  } },
]

/** The sermon's slides document follows its title and date (a few tries if it is being saved too). */
async function renameSermonSlides(req: Parameters<NonNullable<Endpoint['handler']>>[0], communityId: number, syncId: string, title: string, serviceDate: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await findServiceDocument(req, communityId, `slides-${syncId}`)
    if (!current) return
    const project = serviceCore.parseHeritageServiceDocumentSource(String(current.documentSource)).project
    if (project.title === title.slice(0, 200) && project.serviceDate === serviceDate) return
    const documentSource = serviceCore.serializeHeritageServiceDocument(serviceCore.createHeritageServiceDocument({
      ...project, title: title.slice(0, 200), serviceDate, revision: Number(project.revision || 0) + 1, updatedAt: new Date().toISOString() }))
    try {
      await mutateServiceDocument(req, communityId, {
        syncId: String(current.syncId), documentSource, revision: createHash('sha256').update(documentSource, 'utf8').digest('hex'),
        status: String(current.status), baseSyncVersion: Number(current.syncVersion), baseRevision: String(current.revision),
      }, `sermon-details-${syncId}-${randomUUID()}`, { editorSave: { saveKind: 'automatic', savedBy: 'Sermon details' } })
      return
    } catch (error) {
      // Someone saved the slides at the same moment: read them again and retry.
      if ((error as { code?: string })?.code !== 'VERSION_CONFLICT' || attempt === 2) throw error
    }
  }
}
