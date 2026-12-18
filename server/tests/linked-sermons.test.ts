import assert from 'node:assert/strict'
import test from 'node:test'
import core from '../packages/service-core/index.js'
import { importSermonPresentation } from '../src/components/importSermonPresentation.ts'
import { createTemplateSlide } from '../src/components/plannerTemplates.ts'
import { plannerSlides } from '../src/components/plannerSlides.ts'
import { createSermonRevision } from '../src/lib/syncshow/SermonDocument.ts'
import { linkedSections, linkedSermonOrigin, refreshLinkedSections } from '../src/lib/linkedSermons.ts'

function project(id: string) { return core.createServiceProject({ id, title: 'Sunday', serviceDate: '2026-09-20', preferredProfileId: 'main-sanctuary', presetPack: { id: 'main-sanctuary', version: 1, sha256: null }, channels: [{ id: 'english', label: 'English', language: 'en' }, { id: 'russian', label: 'Russian', language: 'ru' }, { id: 'media', label: 'Singers', language: 'ru' }] }) }
const otherSermon = createSermonRevision({ schemaVersion: 3, kind: 'syncshow-sermon', id: 'sermon-fixed', titles: { en: 'Fixed' }, defaultLanguage: 'en', speaker: { id: null, name: 'Guest' }, serviceDate: '2026-09-20', series: null, outline: [], sources: [], references: [], media: [], body: [], publication: { status: 'draft', visibility: 'private', publishedAt: null, canonicalUrl: null } }).document
const sermon = createSermonRevision({ schemaVersion: 3, kind: 'syncshow-sermon', id: 'sermon-check', titles: { en: 'Walk in love' }, defaultLanguage: 'en', speaker: { id: null, name: 'Test pastor' }, serviceDate: '2026-09-20', series: null, outline: [], sources: [], references: [], media: [], body: [], publication: { status: 'draft', visibility: 'private', publishedAt: null, canonicalUrl: null } }).document
const slide = (base: any, id: string, heading: string, body: string, selectedId: string | null) => createTemplateSlide(base, { id, template: 'point', english: { heading, body }, russian: { heading, body }, selectedId })
const text = (value: any) => JSON.stringify(plannerSlides(value).filter(row => row.cue))

test('a sermon section that follows the preacher is rebuilt in place from their latest slides; nothing else changes', () => {
  // The service: a welcome slide, the sermon, a closing slide, and a fixed copy of another sermon.
  let service = slide(project('service'), 'welcome', 'Welcome', 'Good morning', null)
  let deck = slide(project('deck'), 'one', 'Love', 'Be patient', null)
  const linked = importSermonPresentation(service, deck, sermon, 'welcome', undefined, { origin: linkedSermonOrigin('sermon-check', 'r1') })
  service = slide(linked.project, 'closing', 'Go in peace', 'Benediction', null)
  service = importSermonPresentation(service, slide(project('other'), 'x', 'Guest', 'Fixed words', null), otherSermon, null).project
  assert.deepEqual(linkedSections(service).map(section => [section.sermonSyncId, section.revision]), [['sermon-check', 'r1']])
  const order = (value: any) => value.rootItemIds.map((id: string) => value.items[id].title || value.items[id].kind)

  // The preacher saves new slides: the following section changes, in the same place.
  deck = slide(slide(project('deck'), 'one', 'Love', 'Be kind', null), 'two', 'Hope', 'Hold fast', 'one')
  const next = refreshLinkedSections(service, deck, sermon, 'sermon-check', 'r2', () => crypto.randomUUID())
  assert.ok(next)
  assert.deepEqual(order(next), order(service), 'the section stays where it was')
  const after = text(next)
  assert.ok(after.includes('Be kind') && after.includes('Hold fast'))
  assert.ok(after.includes('Good morning') && after.includes('Benediction'), 'the rest of the service is unchanged')
  assert.ok(!after.includes('Be patient'), 'the old slides are gone')
  assert.ok(after.includes('Fixed words'), 'a fixed copy of another sermon stays as it was')
  assert.deepEqual(linkedSections(next).map(section => section.revision), ['r2'])
  assert.equal(refreshLinkedSections(next, deck, sermon, 'sermon-check', 'r2'), null, 'already current: nothing to do')
  assert.equal(refreshLinkedSections(next, deck, sermon, 'sermon-other', 'r3'), null, 'another sermon: nothing to do')

  // It survives saving and reopening as a service document.
  const reopened = core.parseHeritageServiceDocumentSource(core.serializeHeritageServiceDocument(core.createHeritageServiceDocument({ ...next, revision: 2 }))).project
  assert.deepEqual(linkedSections(reopened).map(section => section.revision), ['r2'])
})

test('adding the same sermon again keeps it following, so both copies stay alike', () => {
  const deck = slide(project('deck'), 'one', 'Love', 'Be patient', null)
  const first = importSermonPresentation(project('service'), deck, sermon, null, undefined, { origin: linkedSermonOrigin('sermon-check', 'r1') })
  const second = importSermonPresentation(first.project, deck, sermon, first.selectedId)
  assert.equal(linkedSections(second.project).length, 2)
  const next = refreshLinkedSections(second.project, slide(project('deck'), 'one', 'Love', 'Be kind', null), sermon, 'sermon-check', 'r2')
  assert.ok(next && !text(next).includes('Be patient') && text(next).includes('Be kind'))
})
