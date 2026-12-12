import { beforeAll, describe, expect, test } from 'vitest'
import { addSlide, deckFor, documentSourceFor, prepareLoaded, rowsFor, slideFields } from './editing.js'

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
