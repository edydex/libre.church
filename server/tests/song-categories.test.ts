import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { normalizeSongTags, prepareSongTags, validateSongTags } from '../src/lib/songTags'

test('song categories keep the church’s own names, tidied, each once', () => {
  assert.deepEqual(normalizeSongTags(['choir', ' youth ', 'Youth', 'Worship  team', 'COMMUNAL', '', 7]), ['Choir', 'Youth', 'Worship team', 'Communal'])
  assert.deepEqual(normalizeSongTags(['Men’s quartet', 'men’s QUARTET']), ['Men’s quartet'])
  assert.deepEqual(normalizeSongTags(undefined), [])
})

test('song categories are limited in number and length', () => {
  assert.equal(validateSongTags(['Choir', 'Youth']), true)
  assert.equal(validateSongTags(null), true)
  assert.match(String(validateSongTags(['x'.repeat(41)])), /40 characters/)
  assert.match(String(validateSongTags(Array.from({ length: 9 }, (_, index) => `Group ${index}`))), /at most 8/)
  assert.notEqual(validateSongTags([3]), true)
})

test('songs sort by their categories without regard to case', () => {
  const result = prepareSongTags({ data: { tags: ['Youth', 'choir'] }, originalDoc: undefined } as never) as Record<string, unknown>
  assert.deepEqual(result.tags, ['Youth', 'Choir'])
  assert.equal(result.tagSortKey, 'youth,choir')
  assert.equal((prepareSongTags({ data: { tags: [] } } as never) as Record<string, unknown>).tagSortKey, '~')
})
