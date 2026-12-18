import assert from 'node:assert/strict'
import test from 'node:test'
import { attachmentHeader, downloadToken, EVENT_FILE_TYPES, filesFor, readableSize, validDownloadToken, visibilitiesFor } from '../src/lib/eventFiles.ts'

test('each viewer gets the files for their level, and private files only for their uploader and administrators', () => {
  const rows = [
    { id: 1, visibility: 'event' }, { id: 2, visibility: 'members' }, { id: 3, visibility: 'leaders' },
    { id: 4, visibility: 'private', uploadedBy: 7 }, { id: 5, visibility: 'private', uploadedBy: { id: 8 } },
    { id: 6, visibility: 'event', date: '2026-12-06' }, { id: 7, visibility: 'event', date: '2026-12-13' },
  ]
  const ids = (viewer: Parameters<typeof filesFor>[1], date: string | null = '2026-12-06') => filesFor(rows, viewer, date).map(row => row.id)
  assert.deepEqual(ids({ authenticated: false, manager: false }), [1, 6])
  assert.deepEqual(ids({ authenticated: true, manager: false, userId: 7 }), [1, 2, 6], 'members never see private files, even their own id')
  assert.deepEqual(ids({ authenticated: true, manager: true, userId: 9 }), [1, 2, 3, 6], 'leaders see leader files, not private ones')
  assert.deepEqual(ids({ authenticated: true, manager: true, userId: 7 }), [1, 2, 3, 4, 6], 'whoever uploaded a private file sees it')
  assert.deepEqual(ids({ authenticated: true, manager: true, admin: true, userId: 1 }), [1, 2, 3, 4, 5, 6], 'administrators see everything')
  assert.deepEqual(ids({ authenticated: false, manager: false }, '2026-12-13'), [1, 7], 'files for one date show on that date only')
  assert.deepEqual(ids({ authenticated: false, manager: false }, null), [1], 'no date: only files for every date')
  assert.deepEqual(visibilitiesFor({ authenticated: true, manager: false }), ['event', 'members'])
})

test('download links are signed, expire, and only open the file they were made for', () => {
  const previous = process.env.PAYLOAD_SECRET
  process.env.PAYLOAD_SECRET = 'disposable-ci-payload-secret-at-least-thirty-two-characters'
  try {
    const now = 1_800_000_000
    const token = downloadToken(42, now)
    assert.equal(validDownloadToken(42, token, now), true)
    assert.equal(validDownloadToken(42, token, now + 12 * 3600 - 1), true)
    assert.equal(validDownloadToken(42, token, now + 12 * 3600 + 1), false, 'expired')
    assert.equal(validDownloadToken(43, token, now), false, 'another file')
    const [expires, signature] = token.split('.')
    assert.equal(validDownloadToken(42, `${Number(expires) + 3600}.${signature}`, now), false, 'stretched expiry')
    assert.equal(validDownloadToken(42, `${expires}.${signature.slice(0, -1)}${signature.endsWith('A') ? 'B' : 'A'}`, now), false, 'tampered')
    for (const bad of [null, '', 'abc', `${expires}`, `${expires}.short`]) assert.equal(validDownloadToken(42, bad, now), false, String(bad))
    process.env.PAYLOAD_SECRET = 'a-different-payload-secret-that-is-long-enough'
    assert.equal(validDownloadToken(42, token, now), false, 'a new server secret ends old links')
  } finally { process.env.PAYLOAD_SECRET = previous }
})

test('file names, sizes and kinds are safe to show and send', () => {
  assert.equal(attachmentHeader('Урок 4.pdf'), `attachment; filename="____ 4.pdf"; filename*=UTF-8''%D0%A3%D1%80%D0%BE%D0%BA%204.pdf`)
  assert.doesNotMatch(attachmentHeader('a"\r\nSet-Cookie: x=1.pdf'), /[\r\n]|"a"/)
  assert.equal(readableSize(1536), '2 KB')
  assert.equal(readableSize(5 * 1024 * 1024), '5.0 MB')
  for (const unsafe of ['text/html', 'image/svg+xml', 'application/javascript', 'application/xhtml+xml']) assert.equal(EVENT_FILE_TYPES.includes(unsafe), false, unsafe)
})
