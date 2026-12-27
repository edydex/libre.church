import assert from 'node:assert/strict'
import test from 'node:test'
import { canManageAccess, inviteProblem, peopleAccess, roleChangeProblem } from '../src/lib/peopleAccess.ts'
import { workspaceAccountLanguageResponse } from '../src/endpoints/workspaceAccount.ts'
import { sendWorkspaceInvitation } from '../src/lib/workspaceInvitation.ts'
import { workspaceInvitationContent, workspaceLanguageURL } from '../src/lib/workspaceLanguage.ts'

test('People shows each person’s access: an invitation never replaces a current role, and stray invitations are listed', () => {
  const people = [
    { id: 1, email: 'OWNER@example.test', user: 1 }, { id: 2, email: 'pending@example.test', user: null },
    { id: 3, email: 'draft@example.test' }, { id: 4, email: 'revoked@example.test' }, { id: 5, email: null }, { id: 6, email: 'me@example.test', user: { id: 9 } },
  ]
  const { access, unmatched } = peopleAccess(people, [{ id: 1, systemRole: 'system-admin' }, { id: 9, systemRole: 'member' }],
    [{ user: 1, role: 'owner' }, { user: { id: 9 }, role: 'admin' }], [
      { id: 11, email: 'owner@example.test', role: 'leader', active: true, emailSentAt: '2026-01-01' },
      { id: 12, email: 'pending@example.test', role: 'admin', active: true, emailSentAt: '2026-01-03' },
      { id: 13, email: 'draft@example.test', role: 'member', active: true },
      { id: 14, email: 'revoked@example.test', role: 'leader', active: false },
      { id: 15, email: 'stranger@example.test', role: 'leader', active: true },
    ], 9)
  assert.deepEqual(access['1'], { state: 'account', role: 'owner', serverAdmin: true, self: false, permissions: null }, 'an invitation never replaces a current role')
  assert.deepEqual(access['2'], { state: 'invited', role: 'admin', sentAt: '2026-01-03', invitationId: 12, permissions: null })
  assert.deepEqual(access['3'], { state: 'invited', role: 'member', sentAt: null, invitationId: 13, permissions: null })
  assert.deepEqual(access['4'], { state: 'none', canInvite: true }, 'a cancelled invitation is gone')
  assert.deepEqual(access['5'], { state: 'none', canInvite: false }, 'no email, nothing to invite')
  assert.deepEqual(access['6'], { state: 'account', role: 'admin', serverAdmin: false, self: true, permissions: null })
  assert.deepEqual(unmatched, [{ id: 15, email: 'stranger@example.test', role: 'leader', sentAt: null }])
})

test('Custom access shows its checkboxes; an older leader without a list has every checkbox', () => {
  const people = [{ id: 1, email: 'a@example.test', user: 1 }, { id: 2, email: 'b@example.test', user: 2 }, { id: 3, email: 'c@example.test' }]
  const { access } = peopleAccess(people, [{ id: 1 }, { id: 2 }], [{ user: 1, role: 'leader', permissions: ['songs', 'invite', 'bogus'] }, { user: 2, role: 'leader' }],
    [{ id: 7, email: 'c@example.test', role: 'leader', active: true, permissions: ['events'] }], null)
  assert.deepEqual((access['1'] as any).permissions, ['invite', 'songs'])
  assert.equal((access['2'] as any).permissions.length, 10)
  assert.deepEqual((access['3'] as any).permissions, ['events'])
})

test('who may change whose access', () => {
  const admin = { userId: 2, systemAdmin: false, role: 'admin' as const }
  assert.equal(roleChangeProblem(admin, { userId: 3, role: 'member' }, 'leader'), null)
  assert.equal(roleChangeProblem(admin, { userId: 3, role: 'leader' }, 'admin'), null, 'administrators can make administrators')
  assert.equal(roleChangeProblem(admin, { userId: 3, role: 'admin' }, 'member'), null)
  assert.match(String(roleChangeProblem(admin, { userId: 2, role: 'admin' }, 'member')), /your own access/)
  assert.match(String(roleChangeProblem(admin, { userId: 1, role: 'owner' }, 'member')), /owner/)
  assert.match(String(roleChangeProblem(admin, { userId: 3, role: 'member' }, 'owner')), /Choose/, 'nobody is made owner here')
  for (const role of ['leader', 'member', null] as const) {
    assert.match(String(roleChangeProblem({ userId: 4, systemAdmin: false, role }, { userId: 3, role: 'member' }, 'leader')), /owner or an administrator/)
    assert.equal(canManageAccess({ userId: 4, systemAdmin: false, role }), false)
  }
  const server = { userId: 1, systemAdmin: true, role: null }
  assert.equal(roleChangeProblem(server, { userId: 5, role: 'owner' }, 'admin'), null, 'the server administrator can')
  assert.equal(roleChangeProblem({ userId: 1, systemAdmin: false, role: 'owner' }, { userId: 3, role: 'admin' }, 'leader'), null)
  assert.match(String(inviteProblem(admin, 'leader', '')), /email/)
  assert.match(String(inviteProblem(admin, 'owner', 'a@example.test')), /Choose/)
  assert.equal(inviteProblem(admin, 'admin', 'a@example.test'), null)
  assert.match(String(inviteProblem({ userId: 4, systemAdmin: false, role: 'leader' }, 'member', 'a@example.test')), /owner or an administrator/)
})

test('language endpoint changes only the signed-in workspace account language', async () => {
  const updates: any[] = []
  const req: any = { user: { id: 4, _strategy: 'local-jwt' },
    headers: new Headers({ origin: 'https://church.example.test' }),
    json: async () => ({ language: 'ru' }),
    payload: { config: { serverURL: 'https://church.example.test' }, update: async (options: any) => { updates.push(options) } } }
  const response = await workspaceAccountLanguageResponse(req)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { language: 'ru' })
  assert.equal(updates[0].id, 4)
  assert.equal(updates[0].overrideAccess, true)
  assert.deepEqual(updates[0].data, { preferredLanguage: 'ru' })
  assert.equal(response.headers.get('cache-control'), 'no-store')
  for (const user of [null, { id: 4, _strategy: 'community-session' }, { id: 4, _strategy: 'api-key' }]) {
    assert.equal((await workspaceAccountLanguageResponse({ ...req, user })).status, 401)
  }
  for (const origin of [null, 'https://other.example.test']) {
    assert.equal((await workspaceAccountLanguageResponse({ ...req, headers: new Headers(origin ? { origin } : {}) })).status, 403)
  }
  for (const data of [{ language: 'de' }, { language: 'ru', id: 99 }, { language: 'ru', systemRole: 'system-admin' }, []]) {
    assert.equal((await workspaceAccountLanguageResponse({ ...req, json: async () => data })).status, 400)
  }
  assert.equal(updates.length, 1)
})

test('localized invitation email preserves password token and escapes church names', () => {
  const setupURL = workspaceLanguageURL('https://church.example.test/admin/reset/opaque-token', 'ru')
  assert.equal(new URL(setupURL).pathname, '/admin/reset/opaque-token')
  assert.equal(new URL(setupURL).searchParams.get('language'), 'ru')
  const email = workspaceInvitationContent({ name: 'Church <script>alert(1)</script>', role: 'admin', setupURL,
    loginURL: 'https://church.example.test/admin/login?language=ru', days: 7, appURL: 'https://app.example.test', language: 'ru' })
  assert.match(email.subject, /Приглашение/)
  assert.match(email.text, /Создать пароль/)
  assert.match(email.text, /7 дней/)
  assert.match(email.text, /приложении церкви: https:\/\/app.example.test/)
  assert.doesNotMatch(email.html, /<script>/)
  assert.match(email.html, /&lt;script&gt;/)
})

test('a Russian workspace invitation creates a member account with Russian menus', async () => {
  const writes: any[] = []
  const messages: any[] = []
  const payload: any = { find: async () => ({ docs: [] }),
    create: async (options: any) => { writes.push(options); return { id: 1, ...options.data } },
    forgotPassword: async () => 'valid-reset-token', sendEmail: async (email: any) => messages.push(email) }
  await sendWorkspaceInvitation({ payload } as any, { email: 'Pastor@example.test', role: 'admin', preferredLanguage: 'ru' })
  assert.equal(writes[0].data.systemRole, 'member')
  assert.equal(writes[0].data.preferredLanguage, 'ru')
  assert.equal(messages[0].to, 'pastor@example.test')
  assert.match(messages[0].subject, /Приглашение/)
  assert.match(messages[0].text, /language=ru/)
})

test('inviting an existing account preserves its language and permissions', async () => {
  const payload: any = { find: async () => ({ docs: [{ id: 1, preferredLanguage: 'en', systemRole: 'system-admin' }] }),
    create: async () => { throw new Error('unexpected account write') },
    update: async () => { throw new Error('unexpected account write') },
    forgotPassword: async () => 'valid-reset-token', sendEmail: async () => {} }
  await sendWorkspaceInvitation({ payload } as any, { email: 'pastor@example.test', role: 'leader', preferredLanguage: 'ru' })
})
