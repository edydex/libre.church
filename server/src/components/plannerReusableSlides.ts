import core from '../../packages/service-core/index.js'
import { insertionPoint } from './plannerTemplates'

/** The kinds a reusable slide (a template) can hold: text, pictures, videos, blank and sermon slides,
 * and the verses shown inside a sermon. Songs and readings come from their libraries instead. */
const SAVED_KINDS = ['picture', 'video', 'blank', 'notice', 'sermon']
const SERMON_VERSES = ['wotbc-sermon-scripture', 'wotbc-sermon-verse']
export const MAX_TEMPLATE_SLIDES = 40
export const isReusableItem = (item: any): boolean => SAVED_KINDS.includes(item?.kind)
  || item?.kind === 'bible' && SERMON_VERSES.includes(item.presetId)

export function extractReusableSlide(raw: any, itemId: string) {
  return extractReusableSlides(raw, [itemId])
}

/** One slide or several, in the order given, as a document of their own. */
export function extractReusableSlides(raw: any, itemIds: string[]) {
  let project = JSON.parse(JSON.stringify(core.normalizeServiceProject(raw)))
  if (!itemIds.length || itemIds.length > MAX_TEMPLATE_SLIDES || new Set(itemIds).size !== itemIds.length)
    throw new Error(`Choose between 1 and ${MAX_TEMPLATE_SLIDES} slides to save in Media.`)
  if (itemIds.some(id => !isReusableItem(project.items[id])))
    throw new Error('Select a picture, video, text, verse or Other slide to save in Media.')
  project.revision = Math.max(1, project.revision)
  delete project.planning
  project.items = Object.fromEntries(itemIds.map(id => [id, project.items[id]]))
  project.rootItemIds = [...itemIds]
  project = core.pruneUnreachableProjectRecords(project, {
    assetIds: Object.keys(project.assets),
    resourceIds: Object.keys(project.resources),
  })
  return core.serializeHeritageServiceDocument(
    core.createHeritageServiceDocument(project),
  )
}

/** Two records of one picture or video: the same bytes, whatever each was named or when it was uploaded. */
const sameFile = (a: any, b: any) => ['kind', 'mediaType', 'sha256', 'size'].every(key => a?.[key] === b?.[key])

/** A reusable slide's slides, copied after the selected slide. The first copy takes `id`; any
 * others take `id-2`, `id-3`… in order. */
export function insertReusableSlide(
  raw: any,
  source: string,
  selectedId: string | null,
  id = `media-${globalThis.crypto.randomUUID()}`,
) {
  const project = JSON.parse(JSON.stringify(core.normalizeServiceProject(raw)))
  const template = core.parseHeritageServiceDocumentSource(source).project
  if (!template.rootItemIds.length || template.rootItemIds.length > MAX_TEMPLATE_SLIDES)
    throw new Error(`A reusable slide must contain between 1 and ${MAX_TEMPLATE_SLIDES} slides.`)
  const originals = template.rootItemIds.map((itemId: string) => template.items[itemId])
  if (originals.some((item: any) => !isReusableItem(item)))
    throw new Error('Unsupported reusable slide.')
  if (
    JSON.stringify(project.channelIds) !== JSON.stringify(template.channelIds)
  )
    throw new Error('This slide uses different output channels.')
  const place = insertionPoint(project, selectedId, true)
  for (const table of ['assets', 'resources'])
    for (const [key, value] of Object.entries(template[table])) {
      const existing = project[table][key]
      if (existing && JSON.stringify(existing) !== JSON.stringify(value)) {
        // The same file uploaded again (another name, another day) is the same picture: the service keeps its record.
        if (table === 'assets' && sameFile(existing, value)) continue
        throw new Error('Media identity conflicts with this service.')
      }
      project[table][key] = value
    }
  const itemIds = originals.map((_: any, index: number) => index ? `${id}-${index + 1}` : id)
  if (itemIds.some((itemId: string) => project.items[itemId]))
    throw new Error('This service already has a slide with that identity.')
  originals.forEach((original: any, index: number) => {
    // Parsed templates are deeply frozen; defaults must only modify the service copy.
    const copy = { ...JSON.parse(JSON.stringify(original)), id: itemIds[index] }
    for (const objects of Object.values(copy.objectsByChannel || {}) as any[])
      for (const object of objects) if (object.id === 'welcome-topic') object.align = 'left'
    project.items[itemIds[index]] = copy
  })
  const siblings = place.parentId
    ? project.items[place.parentId].childIds
    : project.rootItemIds
  siblings.splice(place.index, 0, ...itemIds)
  return { project: core.normalizeServiceProject(project), selectedId: itemIds[0], itemIds }
}
