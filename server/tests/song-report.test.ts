import assert from 'node:assert/strict'
import test from 'node:test'
import serviceCore from '../packages/service-core/node.js'
import { addLibrarySongToProject } from '../src/components/plannerActions.ts'
import { editPlannerSlide, plannerSlides } from '../src/components/plannerSlides.ts'
import {
  buildSongReport, countedByDefault, idList, isCounted, repeatedServices, reportDate, reportRange, songReportCsv, songsInService, titleKey, weeksWithoutSongs,
  type CsvLabels, type ReportService, type ReportSong,
} from '../src/lib/songReport.ts'
import { mayOpenPage } from '../src/lib/workspaceAccess.ts'
import { russianWorkspaceText } from '../src/lib/workspaceText.ts'
import { readFileSync } from 'node:fs'

const song = (id: number, title: string, rest: Partial<ReportSong> = {}): ReportSong => ({ id, syncId: `song-${id}`, title, russianTitle: '', alternateTitles: [],
  authors: [], ccliNumber: '', rightsStatus: 'needs-review', archived: false, ...rest })
let nextId = 1
const service = (date: string, songs: Array<number | string>, rest: Partial<ReportService> = {}): ReportService => ({ id: nextId++, syncId: `service-${date}`, date, title: 'Sunday Service',
  status: 'planning', songs: songs.map(entry => typeof entry === 'number' ? { syncId: `song-${entry}`, title: `Song ${entry}` } : { syncId: null, title: entry }), ...rest })

const emptyProject = { schemaVersion: 1, kind: 'syncshow-service-project', id: 'service-1', title: 'Sunday', serviceDate: '2026-10-04',
  createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z', revision: 1, preferredProfileId: 'main-sanctuary',
  channelIds: ['english', 'russian', 'media'], channels: { english: { id: 'english', label: 'English', language: 'en' },
    russian: { id: 'russian', label: 'Russian', language: 'ru' }, media: { id: 'media', label: 'Media', language: 'und' } },
  rootItemIds: [], items: {}, resources: {}, assets: {}, presetPack: { id: 'main-sanctuary', version: 1, sha256: null } }

test('a real service document: a library song is found by its link, also after its words are edited in the service', () => {
  const source = '---\nid: evening-hymn\ntitle: Evening Hymn\nlanguage: en\narrangement: verse-1, chorus, chorus\n---\n\n[verse-1]\nFirst test line\n\n[chorus]\nSecond test line\n'
  let counter = 0
  const uuid = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`
  const library = { syncId: 'evening-hymn', syncVersion: 3, title: 'Evening Hymn', russianTitle: '', defaultSongLanguage: 'en',
    syncDocuments: [{ id: 'evening-hymn', source, revision: 'a'.repeat(64) }] }
  const { project, itemId } = addLibrarySongToProject(emptyProject, library, { selectedId: null, uuid })
  const written = (value: any) => serviceCore.serializeHeritageServiceDocument(serviceCore.createHeritageServiceDocument(value))
  assert.deepEqual(songsInService(written(project)), [{ syncId: 'evening-hymn', title: 'Evening Hymn' }])

  const slide = plannerSlides(project).find((row: any) => row.itemId === itemId && row.index === 1)!
  const edited = editPlannerSlide(project, slide, 'english', 0, 'Changed for this service')
  assert.deepEqual(songsInService(written(edited)).map(entry => entry.syncId), ['evening-hymn'])

  // Someone rewrites the operator's note: the copied words still say which library song they are.
  const noteless = JSON.parse(JSON.stringify(project))
  noteless.items[itemId].operatorNotes = 'Slowly'
  assert.deepEqual(songsInService(written(noteless)).map(entry => entry.syncId), ['evening-hymn'])
})

test('a song split into slides or repeated in a service is one song; removed songs, title slides and broken documents are none', () => {
  const part = (title: string, notes: string, arrangement: unknown[] = [{}]) => ({ kind: 'song', title, operatorNotes: notes, arrangement })
  const project = { rootItemIds: ['group', 'again', 'typed', 'title-only', 'missing', 'group'], items: {
    group: { kind: 'group', childIds: ['a', 'b', 'c'] },
    a: part('Hymn', 'From Community song hymn v1.', []), b: part('Hymn', 'From Community song hymn v1.'), c: part('Hymn', 'From Community song hymn v1.'),
    again: part('Hymn', 'From Community song hymn v2.'), typed: part('  Typed   song ', ''), 'title-only': part('Only a title', '', []),
    unused: part('Not in the order', 'From Community song unused v1.') } }
  assert.deepEqual(songsInService({ project }), [{ syncId: 'hymn', title: 'Hymn' }, { syncId: null, title: 'Typed song' }])
  for (const bad of ['', 'not json', null, undefined, '{}', '{"project":null}']) assert.deepEqual(songsInService(bad), [])
})

test('a song counts once a day, most used first, and only numbered songs that are not public domain are reported', () => {
  const library = [song(1, 'Song 1', { ccliNumber: '111' }), song(2, 'Song 2', { ccliNumber: '222' }), song(3, 'Song 3'),
    song(4, 'Song 4', { ccliNumber: '444', rightsStatus: 'public-domain' }), song(5, 'Never sung', { ccliNumber: '555' })]
  const report = buildSongReport([service('2026-10-04', [1, 2, 3, 4]), service('2026-10-04', [1]), service('2026-10-11', [1, 3])], library)
  assert.deepEqual(report.numbered.map(row => [row.ccliNumber, row.dates]), [['111', ['2026-10-04', '2026-10-11']], ['222', ['2026-10-04']]])
  assert.deepEqual(report.unnumbered.map(row => [row.songs[0].id, row.dates.length]), [[3, 2]])
  assert.deepEqual(report.publicDomain.map(row => row.songs[0].id), [4])
  assert.deepEqual(report.unknown, [])
})

test('two library entries with one CCLI number are one row, however the number was typed', () => {
  const library = [song(1, 'Morning Test Song (eng)', { ccliNumber: '1234567' }), song(2, 'Morning Test Song', { ccliNumber: 'CCLI #1234567' })]
  const { numbered } = buildSongReport([service('2026-10-04', [1, 2]), service('2026-10-11', [2])], library)
  assert.equal(numbered.length, 1)
  assert.deepEqual([numbered[0].ccliNumber, numbered[0].dates.length, numbered[0].songs.map(item => item.id)], ['1234567', 2, [2, 1]])
})

test('songs typed into a service count by title when it means one song, and are listed when it does not', () => {
  const library = [song(1, 'Sing, Test Choir', { russianTitle: 'Пой, хор', ccliNumber: '111' }), song(2, 'Same Title', { ccliNumber: '222' }), song(3, 'Same Title', { ccliNumber: '333' }),
    song(4, 'Проверочная песня', { alternateTitles: ['Всё для пробы'] }), song(5, 'Sing Test Choir', { archived: true })]
  const report = buildSongReport([service('2026-08-23', ['SING TEST CHOIR / Пой хор', 'Same Title', 'все для пробы', 'Unheard of']), service('2026-08-30', [1])], library)
  assert.deepEqual(report.numbered.map(row => [row.songs[0].id, row.dates, row.datesByTitle]), [[1, ['2026-08-23', '2026-08-30'], ['2026-08-23']]])
  assert.deepEqual(report.unnumbered.map(row => [row.songs[0].id, row.datesByTitle.length]), [[4, 1]])
  assert.deepEqual(report.unknown.map(row => row.title), ['Same Title', 'Unheard of'])
  assert.equal(titleKey('Ещё раз, «Господь»!'), 'еще раз господь')
})

test('archived and cancelled services start out of the count, and a person can change either way', () => {
  const [planned, archived, cancelled] = [service('2026-10-04', [1]), service('2026-10-04', [1], { status: 'archived' }), service('2026-10-04', [1], { status: 'cancelled' })]
  assert.deepEqual([planned, archived, cancelled].map(countedByDefault), [true, false, false])
  assert.deepEqual([planned, archived, cancelled].map(item => isCounted(item, { on: [archived.id], off: [planned.id] })), [false, true, false])
  assert.deepEqual(idList('28,31,28,-1,x,2.5'), [28, 31])
  assert.deepEqual(idList(['4', '5,6']), [4, 5, 6])
  assert.deepEqual(idList(undefined), [])
})

test('a service saved again under another date is pointed out; the same songs weeks later are not', () => {
  const [sunday, copy, single, singleAgain, later] = [service('2026-12-13', [1, 2, 3]), service('2026-12-14', [3, 2, 1]), service('2026-12-13', [4]), service('2026-12-14', [4]), service('2027-01-10', [1, 2, 3])]
  assert.deepEqual([...repeatedServices([later, copy, sunday, single, singleAgain])], [[copy.id, '2026-12-13']])
})

test('weeks without songs are named by their Sunday', () => {
  const services = [service('2026-08-23', [1]), service('2026-09-06', []), service('2026-09-25', [1])]
  assert.deepEqual(weeksWithoutSongs(services, '2026-08-23', '2026-09-27'), ['2026-08-30', '2026-09-06', '2026-09-13', '2026-09-27'])
  assert.deepEqual(weeksWithoutSongs(services, '2026-08-24', '2026-08-29'), [])
})

test('the dates default to six months and never pass today', () => {
  assert.deepEqual(reportRange(undefined, undefined, '2026-12-23'), { from: '2026-07-01', to: '2026-12-23' })
  assert.deepEqual(reportRange(undefined, undefined, '2027-02-10'), { from: '2026-09-01', to: '2027-02-10' })
  assert.deepEqual(reportRange('2026-10-01', '2027-03-31', '2026-12-23'), { from: '2026-10-01', to: '2026-12-23' })
  assert.deepEqual(reportRange('2026-11-30', '2026-10-01', '2026-12-23'), { from: '2026-10-01', to: '2026-11-30' })
  assert.deepEqual(reportRange('2026-02-31', ['2026-10-01'], '2026-12-23'), { from: '2026-07-01', to: '2026-12-23' })
  assert.deepEqual(reportRange('2027-01-01', '2027-02-01', '2026-12-23'), { from: '2026-12-23', to: '2026-12-23' })
})

test('Russian dates keep their short month and lose only the year mark', () => {
  assert.equal(reportDate('2026-08-30', 'ru', { month: 'short', day: 'numeric' }), '30 авг.')
  assert.equal(reportDate('2026-08-23', 'ru', { month: 'long', day: 'numeric', year: 'numeric' }), '23 августа 2026')
  assert.equal(reportDate('2026-08-23', 'en', { month: 'long', day: 'numeric', year: 'numeric' }), 'August 23, 2026')
})

test('the spreadsheet leaves Print, Record and Translate empty and public domain songs out', () => {
  const labels: CsvLabels = { number: 'Number', title: 'Title', authors: 'Authors', digital: 'Digital', print: 'Print', record: 'Record', translate: 'Translate', dates: 'Dates', note: 'Note',
    noNumber: 'No number', notInLibrary: 'Not in library' }
  const library = [song(1, 'Grace', { russianTitle: 'Благодать', authors: ['A. Writer', 'B. Writer'], ccliNumber: '111' }), song(2, '=Risky'), song(3, 'Old hymn', { rightsStatus: 'public-domain' })]
  const csv = songReportCsv(buildSongReport([service('2026-10-04', [1, 2, 3, 'Typed']), service('2026-10-11', [1])], library), labels)
  assert.deepEqual(csv.replace(/^\uFEFF/, '').trim().split('\r\n'), [
    '"Number","Title","Authors","Digital","Print","Record","Translate","Dates","Note"',
    '"111","Grace / Благодать","A. Writer, B. Writer","2","","","","2026-10-04; 2026-10-11",""',
    '"","\'=Risky","","1","","","","2026-10-04","No number"',
    '"","Typed","","1","","","","2026-10-04","Not in library"',
  ])
})

test('the page is for people who manage songs, and its words are in Russian', () => {
  const may = (role: any, permissions: any[] = []) => mayOpenPage({ role, permissions: new Set(permissions) }, '/admin/song-report')
  assert.deepEqual([may('owner'), may('admin'), may('leader', ['songs']), may('leader', ['services', 'events']), may(null)], [true, true, true, false, false])
  const page = readFileSync(new URL('../src/components/SongReportClient.tsx', import.meta.url), 'utf8')
  const keys = [...page.matchAll(/\bt\('((?:[^'\\]|\\.)+)'/g)].map(match => match[1])
  assert.ok(keys.length > 25)
  assert.deepEqual(keys.filter(key => !russianWorkspaceText[key]), [])
})
