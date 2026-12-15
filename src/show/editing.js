// Editing a service in the Show editor, with the workspace planner's own steps (bundled in
// vendor/show-core), so a service built here is the same as one built in the workspace.
import { churchApi, currentChurch, currentSession } from '../lib/church.js'

export const uuid = () => globalThis.crypto.randomUUID()
const copy = value => JSON.parse(JSON.stringify(value))

/** As the planner does when it opens a service. */
export const prepareLoaded = (core, project) => core.preparePlannerPresentation(project, { paginateItemIds: new Set() }).project

/** As the planner does after adding: new passages are split into slide-sized pages. */
export function prepareAdded(core, before, after) {
  const added = new Set(Object.keys(after.items).filter(id => !before.items[id]))
  return core.preparePlannerPresentation(after, { paginateItemIds: added }).project
}

/** The slide rows the planner shows, for one screen's language. */
export const rowsFor = (core, project, screen) => core.plannerSlides(project, screen)

/** A row's slide for SlideView (it draws from a deck of compiled slides). */
export function deckFor(core, project, syncId) {
  const compiled = core.compileServiceProject(project, { allowEmpty: true })
  const slides = compiled.cueIds.map((id, index) => ({ id, index, cue: compiled.cues[id], kind: compiled.cues[id].kind, title: compiled.cues[id].title || '', group: [] }))
  return { syncId, revision: null, title: project.title, project, slides, screens: project.channelIds.filter(id => id !== 'media') }
}

const ROLE_LABELS = { title: 'Title', body: 'Text', lyrics: 'Words', subtitle: 'Subtitle', credit: 'Credit' }

/**
 * What can be typed on a slide in one language: each field's label, its text, and the change
 * that writes it. A Bible passage's words come from its edition and are not typed here.
 */
export function slideFields(core, project, row, screen) {
  const item = project.items[row.itemId]
  if (!item || !row.cue) return { fields: [], note: '' }
  const blocks = row.cue.channels?.[screen]?.blocks || []
  const shown = role => blocks.find(block => block.type === 'text' && block.role === role)?.text ?? ''
  // Each field keeps its formatting: words typed without it (below the slide, or on a phone) keep
  // the formatting of the words around them.
  const template = (field, label, value, spans = [], options = {}) => ({ key: `${row.itemId}|${screen}|${field}`, label, value, spans: spans || [],
    canFormat: field === 'heading' || field === 'body', multiline: field !== 'heading' && field !== 'credit', ...options,
    apply: (current, text, styled) => core.editTemplateField(current, row.itemId, screen, field, text,
      field === 'credit' || field === 'next' ? [] : styled ?? core.remapTextSpans(value, text, spans || [])) })
  if (item.sermonTemplate === 'title') return { fields: [template('heading', 'Title', item.titlesByChannel?.[screen] ?? shown('title'), item.titleSpansByChannel?.[screen]),
    { key: `${row.itemId}|showText`, label: 'Show the title on the slide', toggle: true, value: item.sermonPresentation?.showText !== false,
      apply: (current, on) => withTitleText(current, row.itemId, on) }], note: '' }
  if (item.sermonTemplate === 'quote') return { fields: [template('body', 'Text', item.textByChannel?.[screen] ?? shown('body'), item.spansByChannel?.[screen]),
    template('credit', 'Source (optional)', item.quoteSourcesByChannel?.[screen] ?? '')], note: '' }
  if (item.sermonTemplate === 'point') {
    const pending = (item.pendingPointChannels || []).includes(screen)
    return { fields: [template('heading', 'Heading (optional)', item.titlesByChannel?.[screen] ?? shown('title'), item.titleSpansByChannel?.[screen]),
      pending ? template('next', 'New point', '', [], { placeholder: 'The point this slide adds to the outline', canFormat: false })
        : template('body', 'Points', item.textByChannel?.[screen] ?? shown('body'), item.spansByChannel?.[screen])], note: '' }
  }
  if (item.sermonTemplate === 'other') return { fields: [], note: '', canvas: true }
  if (item.kind === 'bible') {
    // The words as shown (verse numbers included); a change is kept for this service only.
    const fields = blocks.flatMap((block, index) => {
      if (block.type !== 'bible') return []
      const display = core.scriptureDisplay(block, row.cue.presetId)
      return [{ key: `${row.id}|${screen}|${index}`, label: 'Bible text', value: display.text, spans: display.spans, canFormat: true, multiline: true,
        apply: (current, text, styled) => {
          const fresh = rowsFor(core, current, screen).find(other => other.id === row.id) || row
          return core.editPlannerSlide(current, fresh, screen, index, text, styled ?? core.remapTextSpans(display.text, text, display.spans))
        } }]
    })
    return { fields, note: '' }
  }
  if (item.kind === 'blank' || item.kind === 'picture' || item.kind === 'video') return { fields: [], note: '' }
  const fields = []
  blocks.forEach((block, index) => {
    if (block.type !== 'text' || !core.editablePreviewBlock(project, row, screen, block)) return
    // As in the workspace, sermon and notice words can be formatted; song words cannot.
    const canFormat = item.kind === 'sermon' || item.kind === 'notice'
    fields.push({ key: `${row.id}|${screen}|${index}`, label: ROLE_LABELS[block.role] || 'Text', value: block.text, spans: canFormat ? block.spans || [] : [], canFormat,
      multiline: block.role !== 'title' && block.role !== 'credit',
      apply: (current, text, styled) => {
        // The row's cue must come from the project being changed.
        const fresh = rowsFor(core, current, screen).find(other => other.id === row.id) || row
        return core.editPlannerSlide(current, fresh, screen, index, text, canFormat ? styled ?? core.remapTextSpans(block.text, text, block.spans || []) : undefined)
      } })
  })
  return { fields, note: item.kind === 'song' && !fields.length ? 'These words follow another screen.' : '' }
}

/** A sermon title shows its words or only its picture. */
function withTitleText(project, itemId, on) {
  const next = copy(project)
  next.items[itemId].sermonPresentation = { ...next.items[itemId].sermonPresentation, showText: Boolean(on) }
  next.items[itemId].updatedAt = new Date().toISOString()
  return next
}

// ── Pictures and free-form slides ────────────────────────────────────────────────────────────────

const PICTURE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }

/** Sends a picture to the church server (kept by its SHA-256, as the planner does) and describes it. */
export async function uploadPicture(file) {
  if (!PICTURE_TYPES[file?.type]) throw new Error('Choose a PNG, JPEG or WebP picture.')
  if (file.size < 1 || file.size > 75 * 1024 * 1024) throw new Error('Choose a picture no larger than 75 MB.')
  const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map(value => value.toString(16).padStart(2, '0')).join('')
  const assetId = `sha256:${sha256}`
  const church = currentChurch(), session = currentSession()
  const response = await fetch(`${church.apiBaseUrl}/community/service-documents/assets/${encodeURIComponent(assetId)}`, { method: 'PUT', credentials: 'omit', cache: 'no-store',
    headers: { Accept: 'application/json', 'Content-Type': file.type, Authorization: `Community ${session.token}` }, body: file })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result?.asset) throw new Error(result?.error || `The picture did not upload (${response.status}).`)
  const name = (file.name || '').normalize('NFC').replace(/[\\/\p{Cc}]/gu, '-').trim().slice(0, 180)
  const metadata = result.asset
  return { url: URL.createObjectURL(file), asset: { id: assetId, kind: 'image', mediaType: metadata.mediaType, fileName: name || `picture.${PICTURE_TYPES[file.type]}`,
    storedName: `${sha256}.${PICTURE_TYPES[metadata.mediaType] || PICTURE_TYPES[file.type]}`, size: metadata.size, sha256, createdAt: new Date().toISOString(),
    width: metadata.width, height: metadata.height, orientation: metadata.orientation, altText: name.replace(/\.[^.]+$/u, ''), attribution: '' } }
}

/** A picture from a libre.show file, sent to the church server under the same SHA-256 name. */
export async function uploadPictureBytes(asset, bytes) {
  const church = currentChurch(), session = currentSession()
  const response = await fetch(`${church.apiBaseUrl}/community/service-documents/assets/${encodeURIComponent(asset.id)}`, { method: 'PUT', credentials: 'omit', cache: 'no-store',
    headers: { Accept: 'application/json', 'Content-Type': asset.mediaType, Authorization: `Community ${session.token}` }, body: new Blob([bytes], { type: asset.mediaType }) })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result?.asset) throw new Error(result?.error || `A picture (${asset.fileName || asset.id}) did not upload (${response.status}).`)
  return result.asset
}

/** A whole-screen picture slide after the selected one. */
export function addPictureSlide(core, project, asset, selectedId) {
  const id = `picture-${uuid()}`
  const now = new Date().toISOString()
  const next = copy(project)
  next.assets[asset.id] = asset
  const { parentId, index } = core.insertionPoint(project, selectedId)
  next.items[id] = { id, kind: 'picture', title: asset.altText || 'Picture', operatorNotes: '', createdAt: now, updatedAt: now,
    assetIdsByChannel: Object.fromEntries(next.channelIds.map(channelId => [channelId, asset.id])), fit: 'fit', focalPoint: { x: 0.5, y: 0.5 },
    altText: asset.altText || '', attribution: '', presetId: 'picture-fullscreen' }
  if (parentId) next.items[parentId].childIds.splice(index, 0, id)
  else next.rootItemIds.splice(index, 0, id)
  return { id, project: next }
}

/** A new object for a free-form slide, as the workspace makes them. */
export function newCanvasObject(type, extra = {}) {
  return { id: `object-${uuid()}`, type, frame: { x: 0.15, y: 0.2, width: type === 'brace' ? 0.1 : type === 'circle' ? 0.225 : 0.4, height: type === 'text' ? 0.24 : 0.4, rotation: 0 },
    ...(type === 'text' ? { text: 'Text', spans: [], fontSize: 64, align: 'left', color: '#ffffff' } : type === 'image' ? {} : { color: '#ffc000', lineWidth: 4, filled: false }), ...extra }
}

/** A free-form slide's objects for one screen. */
const NO_OBJECTS = Object.freeze([])
export const canvasObjects = (project, itemId, screen) => project.items[itemId]?.objectsByChannel?.[screen] || NO_OBJECTS

/** Writes a free-form slide's objects (and any new picture) for one screen. */
export function withCanvas(core, project, itemId, screen, objects, asset = null) {
  const next = asset ? { ...copy(project), assets: { ...project.assets, [asset.id]: asset } } : project
  return core.editCanvasObjects(next, itemId, screen, objects)
}

/** A new slide after the selected one: a sermon title, main point, quote, or a blank. */
export function addSlide(core, project, kind, selectedId) {
  if (kind === 'blank') {
    const id = `blank-${uuid()}`
    return { id, project: core.addProjectItem(project, { id, kind: 'blank', title: 'Blank', channelIds: [...project.channelIds], presetId: 'blank-black', operatorNotes: '' },
      { ...core.insertionPoint(project, selectedId), now: new Date().toISOString() }) }
  }
  const id = `sermon-${uuid()}`
  const made = core.createTemplateDraft(project, { id, template: kind, selectedId })
  // Pictures are added in the workspace for now, so a title made here shows its words.
  return { id, project: kind === 'title' ? withTitleText(made, id, true) : made }
}

/** A song from the church's library, with every reviewed language. */
export async function addSong(core, project, syncId, selectedId) {
  const { item } = await churchApi(`community/service-documents/library/songs/${encodeURIComponent(syncId)}`)
  const added = core.addLibrarySongToProject(project, item, { selectedId, uuid })
  return { id: added.itemId, project: added.project, unaligned: added.unaligned }
}

/** "John 3:16-18" → the passage in the chosen English and Russian editions. */
export async function addPassage(core, project, { reference, catalog, english, russian, sermon, selectedId }) {
  const choice = core.passageReferenceChoices(reference).find(option => !option.invalidReason)
  const problem = core.passageReferenceChoices(reference).find(option => option.invalidReason)?.invalidReason
  if (!choice) throw new Error(problem || 'Type a passage such as John 3:16-18.')
  if (choice.endChapter !== choice.startChapter) throw new Error('Choose verses from one chapter. Add the next chapter as another passage.')
  const book = catalog.books.find(entry => entry.name === choice.book)
  if (!book) throw new Error(`${choice.book} is not in this church’s Bible list.`)
  const { passage } = await churchApi('community/service-documents/library/bible-passage', { method: 'POST', body: {
    schemaVersion: 1, bookId: book.id, chapter: choice.startChapter, startVerse: choice.startVerse, endVerse: choice.endVerse, translations: { english, russian } } })
  const name = id => catalog.translations.find(edition => edition.id === id)?.name || id
  const added = core.addPassageToProject(project, passage, { selectedId, uuid, sermonPassage: sermon, translationNames: { english: name(english), russian: name(russian) } })
  return { id: added.selectId, project: added.project }
}

/** The document the church server keeps, from the edited project. */
export function documentSourceFor(core, project, base) {
  const next = copy(project)
  next.revision = (base?.revision ?? project.revision) + 1
  next.updatedAt = new Date().toISOString()
  return core.serializeHeritageServiceDocument(core.createHeritageServiceDocument(next))
}

// ── Typing on the slide itself ───────────────────────────────────────────────────────────────────

/** Every place on a drawn slide that can hold words someone typed. */
export const REGION_SELECTOR = '.native-scene-title, .native-scene-body, .native-song-primary, .native-song-secondary, .native-song-title-text, .native-song-title-subtitle, .native-song-title-credit, .native-scene-credit'
const bare = text => String(text || '').replace(/[\s\u2060\u00a0]+/g, '')

/**
 * Which place on the drawn slide shows each field's words. Matched by the words themselves, so it
 * holds whatever layout the slide uses (a sermon title is drawn as the slide's body, a two-language
 * song as two parts). Fields with no words yet, or drawn differently, are typed below the slide.
 */
export function matchRegions(surface, fields) {
  const places = [...surface.querySelectorAll(REGION_SELECTOR)].filter(place => !place.querySelector('.native-song-primary'))
  const used = new Set(), matched = new Map()
  for (const field of fields) {
    if (field.toggle || field.key.endsWith('|next') || !bare(field.value)) continue
    const place = places.find(candidate => !used.has(candidate) && bare(candidate.textContent) === bare(field.value))
    if (place) { used.add(place); matched.set(field, place) }
  }
  return matched
}

// ── The slide menu (right-click on a slide, as in the workspace) ─────────────────────────────────

/** The slides a menu acts on: a song's or a section's first slide stands for all of it, as in the workspace. */
export const menuSlides = (core, rows, row) => core.plannerClickSelection(rows, row)

/** Copies right after the slides; the result names the copy to select. */
export const duplicateSlides = (core, project, ids) => core.changePlannerSelection(project, ids, 'duplicate')

/** The slides moved to start at slide `number`. */
export const moveSlidesTo = (core, project, ids, number) => core.changePlannerSelection(project, ids, 'move', number)

/** Whether a slide starts or stops translation now, and which cue it would get. */
export const translationCue = (core, rows, row) => ({ current: row.cue?.translationAction || null, next: core.translationActionForSlide(rows, row) })

/** Starts translation at a slide (with its settings), stops it there, or takes the cue off. */
export const setTranslationCue = (core, project, row, action, settings) => core.setSlideTranslationCue(project, row, action, settings)

/** A Bible passage whose words were changed for this service, on this screen. */
export const passageEdited = (project, row, screen) => row.kind === 'bible' && project.items[row.itemId]?.passagesByChannel?.[screen]?.displayText !== undefined

/** The edition's own words again (the Russian screen's change was the stage screen's too). */
export function restorePassage(core, project, row, screen) {
  const next = copy(project), item = next.items[row.itemId]
  for (const output of screen === 'russian' && item.passagesByChannel.media ? ['russian', 'media'] : [screen]) {
    delete item.passagesByChannel[output].displayText
    delete item.passagesByChannel[output].displaySpans
  }
  return core.normalizeServiceProject(next)
}
