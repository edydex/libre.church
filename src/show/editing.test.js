import { beforeAll, describe, expect, test } from 'vitest'
import { addPictureSlide, addSlide, canvasObjects, deckFor, documentSourceFor, duplicateSlides, menuSlides, moveSlidesTo, newCanvasObject, passageEdited, prepareLoaded, restorePassage, rowsFor, setTranslationCue, slideFields, translationCue, withCanvas } from './editing.js'

let core
const blank = () => ({ schemaVersion: 1, kind: 'syncshow-service-project', id: 'service-test', title: 'Sunday', serviceDate: '2027-01-03',
  createdAt: '2027-01-01T00:00:00.000Z', updatedAt: '2027-01-01T00:00:00.000Z', revision: 1, preferredProfileId: 'main-sanctuary',
  channelIds: ['english', 'russian', 'media'], channels: { english: { id: 'english', label: 'English', language: 'en' },
    russian: { id: 'russian', label: 'Russian', language: 'ru' }, media: { id: 'media', label: 'Media', language: 'und' } },
  rootItemIds: [], items: {}, resources: {}, assets: {}, presetPack: { id: 'main-sanctuary', version: 1, sha256: null } })

beforeAll(async () => { core = (await import('../../vendor/show-core/show-core.js')).default })

describe('the Show editor builds services with the planner’s own steps', () => {
  test('an empty service opens', () => {
    const project = prepareLoaded(core, blank())
    expect(rowsFor(core, project, 'english')).toEqual([])
    expect(deckFor(core, project, 'service-test').slides).toEqual([])
  })

  test('a sermon title shows its words, in each language', () => {
    let { id, project } = addSlide(core, blank(), 'title', null)
    expect(project.items[id].sermonPresentation.showText).toBe(true)
    const row = () => rowsFor(core, project, 'english').find(item => item.itemId === id)
    const title = slideFields(core, project, row(), 'english').fields.find(field => field.label === 'Title')
    project = title.apply(project, 'Strong in the Lord')
    project = slideFields(core, project, row(), 'russian').fields[0].apply(project, 'Укрепляйтесь Господом')
    expect(project.items[id].titlesByChannel).toMatchObject({ english: 'Strong in the Lord', russian: 'Укрепляйтесь Господом' })
    const hide = slideFields(core, project, row(), 'english').fields.find(field => field.toggle)
    expect(hide.apply(project, false).items[id].sermonPresentation.showText).toBe(false)
  })

  test('a main point asks for the new point, then edits the whole outline', () => {
    let { id, project } = addSlide(core, blank(), 'point', null)
    const row = () => rowsFor(core, project, 'english').find(item => item.itemId === id)
    const next = slideFields(core, project, row(), 'english').fields.find(field => field.label === 'New point')
    project = next.apply(project, 'Trials are certain')
    const points = slideFields(core, project, row(), 'english').fields.find(field => field.label === 'Points')
    expect(points.value).toMatch(/Trials are certain/)
  })

  test('a quote and a blank go after the selected slide, and the result saves canonically', () => {
    let first = addSlide(core, blank(), 'quote', null)
    let project = slideFields(core, first.project, rowsFor(core, first.project, 'english')[0], 'english').fields[0].apply(first.project, 'Be strong.')
    const after = addSlide(core, project, 'blank', first.id)
    expect(rowsFor(core, after.project, 'english').map(row => row.kind)).toEqual(['sermon', 'blank'])
    const source = documentSourceFor(core, after.project, blank())
    const parsed = core.parseHeritageServiceDocumentSource(source).project
    expect(parsed.revision).toBe(2)
    expect(Object.keys(parsed.items)).toHaveLength(2)
  })
})

describe('formatting and Bible words', () => {
  const reading = project => {
    const now = '2027-01-01T00:00:00.000Z'
    const passage = { type: 'bible', reference: 'John 3:16-17', translationId: 'BSB', attribution: '(BSB)', spans: [],
      verses: [{ number: 16, text: 'For God so loved the world' }, { number: 17, text: 'For God did not send His Son' }] }
    project.items['bible-1'] = { id: 'bible-1', kind: 'bible', title: 'John 3:16-17', presetId: 'wotbc-sermon-scripture', createdAt: now, updatedAt: now, operatorNotes: '',
      range: { bookId: 'John', start: { chapter: 3, verse: 16 }, end: { chapter: 3, verse: 17 } },
      passagesByChannel: { english: { ...passage }, russian: { ...passage }, media: { ...passage } } }
    project.rootItemIds.push('bible-1')
    return prepareLoaded(core, project)
  }

  test('Bible words can be changed and formatted, for this service only', () => {
    let project = reading(blank())
    const row = rowsFor(core, project, 'english').find(item => item.itemId === 'bible-1' && item.cue)
    const [field] = slideFields(core, project, row, 'english').fields
    expect(field).toMatchObject({ label: 'Bible text', canFormat: true })
    expect(field.value).toContain('¹⁶\u2060For God so loved the world')
    const start = field.value.indexOf('loved'), end = start + 'loved'.length
    const spans = core.applyTextStyle(field.value, field.spans, start, end, { weight: '700', foreground: '#ef4444' })
    project = field.apply(project, field.value.replace('the world', 'the whole world'), core.remapTextSpans(field.value, field.value.replace('the world', 'the whole world'), spans))
    const english = project.items['bible-1'].passagesByChannel.english
    expect(english.displayText).toContain('the whole world')
    expect(english.displaySpans).toContainEqual(expect.objectContaining({ start, end, weight: '700', foreground: '#ef4444' }))
    expect(project.items['bible-1'].passagesByChannel.russian.displayText).toBeUndefined()
    expect(deckFor(core, project, 'service-test').slides.length).toBeGreaterThan(0)
    expect(passageEdited(project, row, 'english')).toBe(true)
    expect(passageEdited(project, row, 'russian')).toBe(false)
    const restored = restorePassage(core, project, row, 'english')
    expect(restored.items['bible-1'].passagesByChannel.english.displayText).toBeUndefined()
  })

  test('typing without formatting keeps the formatting around it', () => {
    let { id, project } = addSlide(core, blank(), 'title', null)
    const row = () => rowsFor(core, project, 'english').find(item => item.itemId === id)
    const title = () => slideFields(core, project, row(), 'english').fields.find(field => field.label === 'Title')
    project = title().apply(project, 'Strong in the Lord', [{ start: 0, end: 6, weight: '700' }])
    expect(title()).toMatchObject({ canFormat: true, spans: [{ start: 0, end: 6, weight: '700' }] })
    project = title().apply(project, 'Strong in the Lord today')
    expect(project.items[id].titleSpansByChannel.english).toEqual([{ start: 0, end: 6, weight: '700' }])
  })

  test('song words cannot be formatted; sermon words can', () => {
    const { id, project } = addSlide(core, blank(), 'quote', null)
    const row = rowsFor(core, project, 'english').find(item => item.itemId === id)
    const fields = slideFields(core, project, row, 'english').fields
    expect(fields.find(field => field.label === 'Text').canFormat).toBe(true)
    expect(fields.find(field => field.label === 'Source (optional)').canFormat).toBe(false)
  })
})

describe('free-form slides and pictures', () => {
  const picture = { id: `sha256:${'a'.repeat(64)}`, kind: 'image', mediaType: 'image/png', fileName: 'cross.png', storedName: `${'a'.repeat(64)}.png`, size: 140,
    sha256: 'a'.repeat(64), createdAt: '2027-01-01T00:00:00.000Z', width: 64, height: 36, orientation: 1, altText: 'cross', attribution: '' }

  test('a free-form slide is edited on the slide, each language on its own', () => {
    let { id, project } = addSlide(core, blank(), 'other', null)
    const row = rowsFor(core, project, 'english').find(item => item.itemId === id)
    expect(slideFields(core, project, row, 'english')).toMatchObject({ fields: [], canvas: true })
    const text = newCanvasObject('text', { text: 'Be strong' })
    project = withCanvas(core, project, id, 'english', [text, newCanvasObject('circle', { filled: true })])
    expect(canvasObjects(project, id, 'english').map(object => object.type)).toEqual(['text', 'circle'])
    expect(canvasObjects(project, id, 'russian')).toEqual([])
    expect(canvasObjects(project, 'gone', 'english')).toBe(canvasObjects(project, 'gone', 'russian'))
    const moved = { ...text, frame: { ...text.frame, x: 0.5, rotation: 30 } }
    project = withCanvas(core, project, id, 'english', [moved])
    expect(canvasObjects(project, id, 'english')).toMatchObject([{ text: 'Be strong', frame: { x: 0.5, rotation: 30 } }])
    expect(deckFor(core, project, 'service-test').slides.length).toBeGreaterThan(0)
  })

  test('a picture is added to the service with its object, or as its own slide', () => {
    let { id, project } = addSlide(core, blank(), 'other', null)
    project = withCanvas(core, project, id, 'english', [newCanvasObject('image', { assetId: picture.id, altText: 'cross' })], picture)
    expect(project.assets[picture.id]).toMatchObject({ kind: 'image', width: 64 })
    expect(canvasObjects(project, id, 'english')[0]).toMatchObject({ type: 'image', assetId: picture.id })
    const slide = addPictureSlide(core, project, picture, id)
    expect(slide.project.items[slide.id]).toMatchObject({ kind: 'picture', assetIdsByChannel: { english: picture.id, russian: picture.id } })
    expect(slide.project.rootItemIds).toEqual([id, slide.id])
    expect(() => documentSourceFor(core, slide.project)).not.toThrow()
  })
})

describe('typing on the slide finds each field’s words where the slide draws them', () => {
  test('by the words themselves, whatever the layout and line breaks', async () => {
    const { matchRegions } = await import('./editing.js')
    const surface = document.createElement('div')
    surface.innerHTML = `<div class="native-scene-title">Strong in the Lord</div>
      <div class="native-scene-body"><div class="native-song-primary">Славен Господь\nнаш</div><div class="native-song-secondary">Glory to God</div></div>
      <div class="native-scene-credit">— Paul</div>`
    const field = (key, value, extra = {}) => ({ key, value, label: key, ...extra })
    const fields = [field('heading', 'Strong in the Lord'), field('ru', 'Славен Господь наш'), field('en', 'Glory\nto God'), field('credit', '— Paul'),
      field('empty', ''), field('x|next', 'New point'), field('show', true, { toggle: true }), field('missing', 'Not on this slide')]
    const matched = matchRegions(surface, fields)
    const where = Object.fromEntries([...matched].map(([item, place]) => [item.key, place.className]))
    expect(where).toEqual({ heading: 'native-scene-title', ru: 'native-song-primary', en: 'native-song-secondary', credit: 'native-scene-credit' })
  })
})

describe('the slide menu, with the workspace’s own steps', () => {
  const three = () => {
    let made = addSlide(core, blank(), 'quote', null)
    made = addSlide(core, made.project, 'point', made.id)
    return addSlide(core, made.project, 'blank', made.id).project
  }

  test('slides are the same in every language, so the menu acts on the right ones', () => {
    const project = three()
    expect(rowsFor(core, project, 'russian').map(row => row.id)).toEqual(core.plannerSlides(project).map(row => row.id))
  })

  test('duplicate puts a copy right after, and move puts a slide at a number', () => {
    const project = three()
    const rows = rowsFor(core, project, 'english')
    const copied = duplicateSlides(core, project, menuSlides(core, rows, rows[0]))
    const after = rowsFor(core, copied.project, 'english')
    expect(after.map(row => row.kind)).toEqual(['sermon', 'sermon', 'sermon', 'blank'])
    expect(after[1].id).toBe(copied.activeId)
    const moved = moveSlidesTo(core, project, [rows[2].id], 1)
    expect(rowsFor(core, moved.project, 'english').map(row => row.kind)).toEqual(['blank', 'sermon', 'sermon'])
  })

  test('translation starts at one slide and stops at a later one', () => {
    let project = three()
    let rows = rowsFor(core, project, 'english')
    expect(translationCue(core, rows, rows[0])).toEqual({ current: null, next: 'start' })
    project = setTranslationCue(core, project, rows[0], 'start', core.normalizeTranslationCueSettings({ captionStyle: 'ticker', captionChannel: 'english' }))
    rows = rowsFor(core, project, 'english')
    expect(translationCue(core, rows, rows[0]).current).toBe('start')
    expect(rows[0].cue.translationSettings.captionStyle).toBe('ticker')
    expect(translationCue(core, rows, rows[2]).next).toBe('stop')
    project = setTranslationCue(core, project, rows[2], 'stop')
    rows = rowsFor(core, project, 'english')
    expect(rows.map(row => row.cue?.translationAction || '')).toEqual(['start', '', 'stop'])
    expect(core.translationCueReservation(rows[0].cue.translationSettings, 'english')).toBeCloseTo(0.12)
    project = setTranslationCue(core, project, rows[0], null)
    expect(rowsFor(core, project, 'english')[0].cue.translationAction).toBeUndefined()
  })
})
