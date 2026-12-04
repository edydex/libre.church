import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { serviceOrder, songSlugFromNotes } from '../src/lib/servicePlanOrder'
import { initials, photoToken, validPhotoToken } from '../src/lib/peoplePhotos'

process.env.PAYLOAD_SECRET ||= 'unit-test-secret-at-least-thirty-two-characters'

test('the order of service keeps one line per part, links songs, and ignores slides and blanks', () => {
  assert.equal(songSlugFromNotes('From Community song all-hail-the-power v3.'), 'all-hail-the-power')
  assert.equal(songSlugFromNotes('Typed by hand'), null)
  const items = {
    a: { kind: 'media', title: 'Welcome video' },
    b: { kind: 'group', title: 'Psalm 23 · LSB', childIds: ['c'] }, c: { kind: 'bible', title: 'Psalm 23:1–6' },
    d: { kind: 'blank', title: 'Blank' },
    e: { kind: 'group', title: 'Sermon title', childIds: ['f'] }, f: { kind: 'sermon', title: 'The Good Shepherd' },
    g: { kind: 'group', title: 'Group', childIds: ['h'] }, h: { kind: 'group', title: 'Inner', childIds: ['i'] }, i: { kind: 'song', title: 'Deep song', operatorNotes: 'From Community song deep v1.' },
  }
  assert.deepEqual(serviceOrder({ project: { items, rootItemIds: ['a', 'b', 'd', 'e', 'g', 'missing'] } }), [
    { kind: 'other', title: 'Welcome video' },
    { kind: 'scripture', title: 'Psalm 23' },
    { kind: 'sermon', title: 'The Good Shepherd' },
    { kind: 'song', title: 'Deep song', songSlug: 'deep' },
  ])
  assert.deepEqual(serviceOrder('not json'), [])
  assert.deepEqual(serviceOrder(JSON.stringify({ project: { items: {}, rootItemIds: [] } })), [])
})

test('photo links are signed, last at least twelve hours, and stay the same for a few hours', () => {
  const now = 1_800_000_000
  const token = photoToken(7, now)
  assert.equal(validPhotoToken(7, token, now), true)
  assert.equal(validPhotoToken(8, token, now), false, 'another photo')
  assert.equal(validPhotoToken(7, token, now + 13 * 3600 + 6 * 3600), false, 'expired')
  assert.equal(validPhotoToken(7, token.replace(/.$/, c => c === 'A' ? 'B' : 'A'), now), false, 'altered')
  assert.equal(photoToken(7, now + 60), token, 'the same link for a while, so the app can cache the picture')
  assert.deepEqual([initials('Anna Smith'), initials('Ivan Petrovich Sidorov'), initials('Ольга'), initials('  ')], ['AS', 'IS', 'ОЛ', '?'])
})
