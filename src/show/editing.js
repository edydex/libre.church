// Editing a service in the Show editor, with the workspace planner's own steps (bundled in
// vendor/show-core), so a service built here is the same as one built in the workspace.
import { churchApi } from '../lib/church.js'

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
  const template = (field, label, value, options = {}) => ({ key: `${row.itemId}|${screen}|${field}`, label, value, multiline: field !== 'heading' && field !== 'credit', ...options,
    apply: (current, text) => core.editTemplateField(current, row.itemId, screen, field, text) })
  if (item.sermonTemplate === 'title') return { fields: [template('heading', 'Title', item.titlesByChannel?.[screen] ?? shown('title')),
    { key: `${row.itemId}|showText`, label: 'Show the title on the slide', toggle: true, value: item.sermonPresentation?.showText !== false,
      apply: (current, on) => withTitleText(current, row.itemId, on) }], note: '' }
  if (item.sermonTemplate === 'quote') return { fields: [template('body', 'Text', item.textByChannel?.[screen] ?? shown('body')),
    template('credit', 'Source (optional)', item.quoteSourcesByChannel?.[screen] ?? '')], note: '' }
  if (item.sermonTemplate === 'point') {
    const pending = (item.pendingPointChannels || []).includes(screen)
    return { fields: [template('heading', 'Heading (optional)', item.titlesByChannel?.[screen] ?? shown('title')),
      pending ? template('next', 'New point', '', { placeholder: 'The point this slide adds to the outline' })
        : template('body', 'Points', item.textByChannel?.[screen] ?? shown('body'))], note: '' }
  }
  if (item.sermonTemplate === 'other') return { fields: [], note: 'Pictures and shapes on this slide are arranged in the church workspace.' }
  if (item.kind === 'bible') return { fields: [], note: 'The words come from the Bible edition chosen for this passage.' }
  if (item.kind === 'blank' || item.kind === 'picture' || item.kind === 'video') return { fields: [], note: '' }
  const fields = []
  blocks.forEach((block, index) => {
    if (block.type !== 'text' || !core.editablePreviewBlock(project, row, screen, block)) return
    fields.push({ key: `${row.id}|${screen}|${index}`, label: ROLE_LABELS[block.role] || 'Text', value: block.text, multiline: block.role !== 'title' && block.role !== 'credit',
      apply: (current, text) => {
        // The row's cue must come from the project being changed.
        const fresh = rowsFor(core, current, screen).find(other => other.id === row.id) || row
        return core.editPlannerSlide(current, fresh, screen, index, text)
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
