// A service's sermon section can follow the preacher's sermon: when the preacher saves their slides,
// every upcoming service whose section follows that sermon is rebuilt from the latest slides, in the
// same place, and saved like any other change (its history says whose sermon it was). Only that
// section changes; the rest of the service, and its Ready approval, stay as they were.
//
// The mark is the origin of the section's embedded sermon resource (`provider` below, the sermon's
// syncId as `itemId`, and the slides' revision as `revision`), which SyncShow keeps as it is.
import { createHash, randomUUID } from 'node:crypto'
import { createLocalReq, type Payload } from 'payload'
import serviceCore from '../../packages/service-core/node.js'
import { importSermonPresentation } from '../components/importSermonPresentation'
import { groupSermonSections } from '../components/plannerSermonSections'
import { findServiceDocument, mutateServiceDocument } from '../endpoints/syncShow'
import { findCanonicalSermon } from './syncshow/CanonicalSermonStore'
import { parseSermonDocument } from './syncshow/SermonDocument'

export const LINKED_SERMON_PROVIDER = 'heritage-community-linked-sermon'
/** Wait this long after the preacher's last automatic save before rebuilding services. */
export const LINKED_REFRESH_DELAY_MS = 20_000

type Project = { items: Record<string, any>; rootItemIds: string[]; resources: Record<string, any> }

export function linkedSermonOrigin(sermonSyncId: string, revision: string) {
  return { provider: LINKED_SERMON_PROVIDER, providerId: `slides-${sermonSyncId}`, itemId: sermonSyncId, revision }
}

/** The sections of a service that follow a sermon, and which slides they show. */
export function linkedSections(project: Project) {
  return Object.values(project.items)
    .filter(item => item?.kind === 'group' && item.groupKind === 'sermon' && item.sermonResourceId)
    .map(item => ({ groupId: String(item.id), origin: project.resources[item.sermonResourceId]?.origin }))
    .filter(entry => entry.origin?.provider === LINKED_SERMON_PROVIDER && entry.origin.itemId)
    .map(entry => ({ groupId: entry.groupId, sermonSyncId: String(entry.origin.itemId), revision: String(entry.origin.revision || '') }))
}

function placeOf(project: Project, itemId: string) {
  const root = project.rootItemIds.indexOf(itemId)
  if (root >= 0) return { parentId: null, index: root }
  for (const item of Object.values(project.items)) {
    const index = Array.isArray(item?.childIds) ? item.childIds.indexOf(itemId) : -1
    if (index >= 0) return { parentId: String(item.id), index }
  }
  return null
}

/**
 * Rebuild every section that follows `sermonSyncId` but shows older slides than `revision`.
 * Returns the new project, or null when nothing needed to change.
 */
export function refreshLinkedSections(project: Project, deck: unknown, sermon: unknown, sermonSyncId: string, revision: string, uuid: () => string = randomUUID) {
  // Decide which sections are behind before changing anything: two sections can share one resource.
  const stale = linkedSections(project).filter(section => section.sermonSyncId === sermonSyncId && section.revision !== revision).map(section => section.groupId)
  if (!stale.length) return null
  let next: any = project
  for (const groupId of stale) {
    const place = placeOf(next, groupId)
    if (!place) continue
    const without = serviceCore.removeProjectItemAndDescendants(next, groupId)
    next = importSermonPresentation(without, deck, sermon, null, uuid, { origin: linkedSermonOrigin(sermonSyncId, revision), place }).project
  }
  // The planner tidies sermon sections after every change; the core returns frozen projects, so tidy a copy.
  next = JSON.parse(JSON.stringify(next))
  groupSermonSections(next)
  return next
}

const isConflict = (error: unknown) => (error as { code?: string })?.code === 'VERSION_CONFLICT'

/** Rebuild the upcoming services that follow this sermon. Returns how many were saved. */
export async function refreshServicesFollowing(payload: Payload, communityId: number, sermonSyncId: string) {
  const req = await createLocalReq({}, payload)
  const presentation = await findServiceDocument(req, communityId, `slides-${sermonSyncId}`)
  const record = await findCanonicalSermon(req, communityId, sermonSyncId)
  if (!presentation || !record) return 0
  const deck = serviceCore.parseHeritageServiceDocumentSource(String(presentation.documentSource)).project
  if (!deck.rootItemIds.length) return 0
  const sermon = parseSermonDocument(String(record.syncCurrentDocumentSource))
  const revision = String(presentation.revision)
  // Whose sermon it was, for the service's history.
  const preacherRef = (record as any).preacher
  const preacherId = preacherRef && typeof preacherRef === 'object' ? preacherRef.id : preacherRef
  const preacher = preacherId ? String((await payload.findByID({ collection: 'people', id: preacherId, depth: 0, overrideAccess: true, req, disableErrors: true }) as any)?.fullName || '') || null : null
  const since = new Date(Date.now() - 36 * 3600_000).toISOString().slice(0, 10)
  const services = await payload.find({ collection: 'service-documents' as never, depth: 0, limit: 200, overrideAccess: true, showHiddenFields: true, req,
    where: { and: [{ community: { equals: communityId } }, { purpose: { not_equals: 'sermon' } }, { status: { not_in: ['archived', 'cancelled'] } },
      { serviceDate: { greater_than_equal: since } }] } as never })
  let saved = 0
  for (const service of services.docs as Array<Record<string, any>>) {
    if (!String(service.documentSource || '').includes(sermonSyncId)) continue
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = attempt === 0 ? service : await findServiceDocument(req, communityId, String(service.syncId))
      if (!current) break
      const document = serviceCore.parseHeritageServiceDocumentSource(String(current.documentSource))
      let next
      try { next = refreshLinkedSections(document.project, deck, sermon, sermonSyncId, revision) } catch (error) {
        // Different output channels, or media that clash: leave this service as it is.
        payload.logger.warn({ err: error, service: current.syncId }, 'A service could not follow its sermon')
        break
      }
      if (!next) break
      const documentSource = serviceCore.serializeHeritageServiceDocument(serviceCore.createHeritageServiceDocument(next))
      try {
        await mutateServiceDocument(req, communityId, {
          syncId: String(current.syncId), documentSource, revision: createHash('sha256').update(documentSource, 'utf8').digest('hex'),
          status: String(current.status), baseSyncVersion: Number(current.syncVersion), baseRevision: String(current.revision),
        }, `linked-sermon-${current.syncId}-${revision.slice(0, 32)}`, {
          editorSave: { saveKind: 'automatic', savedBy: preacher ? `${preacher} (sermon)` : 'Preacher’s sermon' }, keepReady: true,
        })
        saved++
        break
      } catch (error) {
        if (!isConflict(error) || attempt === 2) { payload.logger.warn({ err: error, service: current.syncId }, 'A service could not follow its sermon'); break }
      }
    }
  }
  return saved
}

const timers = new Map<string, ReturnType<typeof setTimeout>>()

/** After the preacher saves: rebuild following services now (a manual save) or once they pause. */
export function scheduleLinkedSermonRefresh(payload: Payload, communityId: number, sermonSyncId: string, now = false) {
  const key = `${communityId}:${sermonSyncId}`
  clearTimeout(timers.get(key))
  timers.delete(key)
  const run = () => {
    timers.delete(key)
    void refreshServicesFollowing(payload, communityId, sermonSyncId).catch(error => payload.logger.error({ err: error }, 'Linked sermon refresh failed'))
  }
  if (now) run()
  else timers.set(key, setTimeout(run, LINKED_REFRESH_DELAY_MS))
}
