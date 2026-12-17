import test from 'node:test'
import assert from 'node:assert/strict'
import { changedMediaSettings, collectMedia, mediaKey, mediaName, mediaUses, type MediaSetting } from '../src/lib/syncshow/ServiceMediaLibrary'

const file = (letter: string, altText: string, kind: 'image' | 'video' = 'image') => ({
  id: `sha256:${letter.repeat(64)}`, kind, mediaType: kind === 'video' ? 'video/mp4' : 'image/jpeg', size: 1000, sha256: letter.repeat(64),
  fileName: `${altText}.${kind === 'video' ? 'mp4' : 'jpg'}`, altText,
})
const id = (letter: string) => `sha256:${letter.repeat(64)}`
// A service as the church's look keeps it: English and Russian screens, and the singers' copy ("media") following Russian.
const service = (items: any[], assets: any[]) => ({
  channelIds: ['english', 'russian', 'media'],
  items: Object.fromEntries(items.map(item => [item.id, item])),
  assets: Object.fromEntries(assets.map(asset => [asset.id, asset])),
})
const welcome = service([{ id: 'welcome', kind: 'picture', title: 'welcome-en', assetIdsByChannel: { english: id('a'), russian: id('b'), media: id('b') } }],
  [file('a', 'welcome-en'), file('b', 'welcome-ru')])

test('a picture each language has its own is one item, keyed by screen and named for what its files share', () => {
  const uses = mediaUses(welcome)
  assert.equal(uses.length, 1)
  assert.equal(uses[0].key, `english=${id('a')}|russian=${id('b')}`)
  assert.equal(mediaName(uses[0].name, [file('a', 'welcome-en'), file('b', 'welcome-ru')]), 'welcome')
  // The same file on every screen is keyed by the file alone.
  assert.equal(mediaKey({ english: id('c'), russian: id('c'), media: id('c') }, ['english', 'russian']), id('c'))
})

test('pictures behind sermon titles, on free-form slides, and videos are found too', () => {
  const project = service([
    { id: 'title', kind: 'sermon', sermonTemplate: 'title', title: 'Будьте сильны', titlesByChannel: { english: 'Strong in the Lord', russian: 'Будьте сильны' }, backgroundAssetIdsByChannel: { english: id('c'), russian: id('d'), media: id('d') } },
    { id: 'closing', kind: 'sermon', sermonTemplate: 'other', title: 'Other', objectsByChannel: {
      english: [{ id: 'art', type: 'image', assetId: id('e'), altText: 'WOTBC closing' }, { id: 'words', type: 'text', text: 'Bye' }],
      russian: [{ id: 'art', type: 'image', assetId: id('f'), altText: 'WOTBC closing' }], media: [{ id: 'art', type: 'image', assetId: id('f'), altText: 'WOTBC closing' }] } },
    { id: 'clip', kind: 'video', title: 'Christmas program', assetId: id('g') },
  ], [file('c', 'Sermon-Eng-12.13.2026'), file('d', 'Sermon-Rus-12.13.2026'), file('e', 'closing-en'), file('f', 'closing-ru'), file('g', 'trailer', 'video')])
  const { items } = collectMedia([{ syncId: 'service-1', title: 'Sunday', date: '2026-12-13', project }])
  assert.deepEqual(items.map(item => [item.title, item.kind]), [['Strong in the Lord', 'image'], ['WOTBC closing', 'image'], ['Christmas program', 'video']])
  assert.deepEqual(Object.keys(items[0].assets), ['english', 'russian', 'media'])
})

test('used in several services: counted once each, shown under the newest', () => {
  const older = { syncId: 'service-1', title: 'First Sunday', date: '2026-12-06', project: welcome }
  const newer = { syncId: 'service-2', title: 'Second Sunday', date: '2026-12-13', project: welcome }
  const twice = service([...Object.values(welcome.items), { id: 'again', kind: 'picture', title: 'welcome-en', assetIdsByChannel: { english: id('a'), russian: id('b'), media: id('b') } }], Object.values(welcome.assets))
  const { items } = collectMedia([older, { ...newer, project: twice }])
  assert.equal(items.length, 1)
  assert.equal(items[0].uses, 2)
  assert.equal(items[0].lastUsed, '2026-12-13')
  assert.deepEqual(items[0].service, { syncId: 'service-2', title: 'Second Sunday', date: '2026-12-13' })
})

test('planners pin, rename and hide; uploads not used yet come after the pinned ones', () => {
  const closing = service([{ id: 'closing', kind: 'picture', title: 'closing', assetIdsByChannel: { english: id('c'), russian: id('c'), media: id('c') } }], [file('c', 'closing')])
  const documents = [{ syncId: 's1', title: 'One', date: '2026-12-06', project: welcome }, { syncId: 's2', title: 'Two', date: '2026-12-13', project: closing }]
  const welcomeKey = `english=${id('a')}|russian=${id('b')}`
  let settings: MediaSetting[] = []
  settings = changedMediaSettings(settings, { key: welcomeKey, pinned: true, title: 'Welcome' }, '2026-12-16T00:00:00.000Z', true)
  settings = changedMediaSettings(settings, { key: id('z'), asset: file('z', 'retreat') as any }, '2026-12-16T00:00:00.000Z', false)
  let { items, hidden } = collectMedia(documents, settings)
  assert.deepEqual(items.map(item => [item.title, item.pinned, item.uploaded]), [['Welcome', true, false], ['retreat', false, true], ['closing', false, false]])
  assert.equal(hidden.length, 0)
  // Hidden: out of the list (its services keep it), and back again.
  settings = changedMediaSettings(settings, { key: id('c'), hidden: true }, '2026-12-16T00:00:00.000Z', true)
  ;({ items, hidden } = collectMedia(documents, settings))
  assert.deepEqual(items.map(item => item.title), ['Welcome', 'retreat'])
  assert.deepEqual(hidden.map(item => item.title), ['closing'])
  settings = changedMediaSettings(settings, { key: id('c'), hidden: false }, '2026-12-16T00:00:00.000Z', true)
  assert.equal(settings.some(setting => setting.key === id('c')), false, 'nothing is left to keep for it')
  // An upload nobody used yet, hidden, is let go; a name cleared goes back to the file's own.
  settings = changedMediaSettings(settings, { key: id('z'), hidden: true }, '2026-12-16T00:00:00.000Z', false)
  assert.equal(settings.some(setting => setting.key === id('z')), false)
  settings = changedMediaSettings(settings, { key: welcomeKey, title: '' }, '2026-12-16T00:00:00.000Z', true)
  assert.deepEqual(settings, [{ key: welcomeKey, pinned: true }])
  settings = changedMediaSettings(settings, { key: welcomeKey, remove: true }, '2026-12-16T00:00:00.000Z', true)
  assert.deepEqual(settings, [])
})

test('kept at the top in the order they were pinned', () => {
  let settings: MediaSetting[] = []
  for (const key of [id('a'), id('b'), id('c')]) settings = changedMediaSettings(settings, { key, pinned: true }, '2026-12-16T00:00:00.000Z', true)
  settings = changedMediaSettings(settings, { key: id('a'), pinned: false }, '2026-12-16T00:00:00.000Z', true)
  settings = changedMediaSettings(settings, { key: id('a'), pinned: true }, '2026-12-16T00:00:00.000Z', true)
  assert.deepEqual(settings.map(setting => setting.key), [id('b'), id('c'), id('a')])
})
