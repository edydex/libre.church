import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import serviceCore from '../packages/service-core/node.js'
import { isLinkToken, newLinkToken, resolveShareRole, roleAtLeast, strongerRole, withoutPrivateNotes } from '../src/lib/serviceSharing'

test('a member’s role is the strongest of their own, their teams’ and the church-wide access', () => {
  assert.equal(resolveShareRole({ access: 'restricted', entries: [] }), null)
  assert.equal(resolveShareRole({ access: 'members', entries: [] }), 'viewer')
  assert.equal(resolveShareRole({ access: 'link', entries: [] }), 'viewer')
  assert.equal(resolveShareRole({ access: 'restricted', entries: [{ role: 'commenter' }] }), 'commenter')
  assert.equal(resolveShareRole({ access: 'members', entries: [{ role: 'viewer' }, { role: 'editor' }, { role: 'commenter' }] }), 'editor')
  assert.equal(strongerRole(null, 'viewer'), 'viewer')
  assert.equal(strongerRole('editor', 'viewer'), 'editor')
  assert.ok(roleAtLeast('commenter', 'commenter'))
  assert.ok(!roleAtLeast('viewer', 'commenter'))
  assert.ok(!roleAtLeast(null, 'viewer'))
})

test('a view-only link is long and random', () => {
  const token = newLinkToken()
  assert.ok(isLinkToken(token))
  assert.notEqual(token, newLinkToken())
  assert.ok(!isLinkToken('short'))
  assert.ok(!isLinkToken(`${token}/../x`))
})

test('people who aren’t editors don’t see the operator’s or the team’s notes', () => {
  const now = '2027-01-01T00:00:00.000Z'
  const project = serviceCore.normalizeServiceProject({ schemaVersion: 1, kind: 'syncshow-service-project', id: 'service-notes', title: 'Notes', serviceDate: '2027-01-03',
    createdAt: now, updatedAt: now, revision: 1, preferredProfileId: 'main-sanctuary', channelIds: ['english', 'russian', 'media'],
    channels: { english: { id: 'english', label: 'English', language: 'en' }, russian: { id: 'russian', label: 'Russian', language: 'ru' }, media: { id: 'media', label: 'Media', language: 'und' } },
    rootItemIds: [], items: {}, resources: {}, assets: {}, presetPack: { id: 'main-sanctuary', version: 1, sha256: null } })
  const withSlide = serviceCore.addGroupItem(project, { id: 'welcome', title: 'Welcome — Добро пожаловать', operatorNotes: 'PRIVATE: start after the bell', now })
  const source = serviceCore.serializeHeritageServiceDocument(serviceCore.createHeritageServiceDocument(withSlide))
  assert.match(source, /PRIVATE: start after the bell/)
  const shown = withoutPrivateNotes(source)
  assert.doesNotMatch(shown, /PRIVATE/)
  assert.match(shown, /Welcome — Добро пожаловать/)
})
