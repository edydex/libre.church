import { APIError, headersWithCors, type Endpoint, type PayloadRequest } from 'payload'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { inviteProblem, isAssignableRole, peopleAccess, roleChangeProblem, type AccessActor, type ChurchRole } from '@/lib/peopleAccess'
import { relationId } from '@/lib/peopleProfiles'
import { normalizePermissions, PERMISSIONS } from '@/lib/churchPermissions'
import { workspaceLanguage } from '@/lib/workspaceLanguage'

class AccessError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

function json(req: PayloadRequest, body: unknown, status = 200) {
  const headers = headersWithCors({ req, headers: new Headers({ 'Cache-Control': 'private, no-store', Vary: 'Authorization, Cookie', 'X-Content-Type-Options': 'nosniff' }) })
  return Response.json(body, { status, headers })
}

async function readBody(req: PayloadRequest) {
  const raw = await req.text?.()
  if (!raw) return {}
  if (raw.length > 4096) throw new AccessError(400, 'The request is too large.')
  try { return JSON.parse(raw) as Record<string, unknown> } catch { throw new AccessError(400, 'The request could not be read.') }
}

/** The signed-in person, their church role, and the church. Only real sign-ins count (no API keys). */
async function actorFor(req: PayloadRequest) {
  const communityId = await getConfiguredCommunityId(req.payload)
  if (!communityId) throw new AccessError(503, 'Church settings are unavailable.')
  const { user } = await req.payload.auth({ headers: req.headers })
  // Only a workspace sign-in may change access: not the phone app's session and not an API key.
  if (!user || (user as { _strategy?: string })._strategy !== 'local-jwt') throw new AccessError(401, 'Sign in to the church workspace as an administrator.')
  const membership = (await req.payload.find({ collection: 'memberships', depth: 0, limit: 1, overrideAccess: true, req,
    where: { and: [{ user: { equals: user.id } }, { community: { equals: communityId } }] } })).docs[0] as { role?: string } | undefined
  const actor: AccessActor = { userId: user.id, systemAdmin: user.systemRole === 'system-admin', role: (membership?.role as ChurchRole) || null }
  return { communityId, actor }
}

async function personIn(req: PayloadRequest, communityId: number) {
  const id = Number(req.routeParams?.id)
  const person = Number.isSafeInteger(id) && id > 0
    ? await req.payload.findByID({ collection: 'people', id, depth: 0, overrideAccess: true, req, disableErrors: true }) as Record<string, any> | null
    : null
  if (!person || Number(relationId(person.community)) !== communityId) throw new AccessError(404, 'That person is not in this church’s directory.')
  return person
}

/** The person's access after a change, in the same shape the People page shows. */
async function accessOf(req: PayloadRequest, communityId: number, person: Record<string, any>, actor: AccessActor) {
  const userId = relationId(person.user)
  const email = String(person.email || '').trim().toLowerCase()
  const [accounts, memberships, invitations] = await Promise.all([
    userId ? req.payload.find({ collection: 'users', depth: 0, limit: 1, overrideAccess: true, req, where: { id: { equals: userId } } }).then(result => result.docs) : [],
    userId ? req.payload.find({ collection: 'memberships', depth: 0, limit: 1, overrideAccess: true, req,
      where: { and: [{ community: { equals: communityId } }, { user: { equals: userId } }] } }).then(result => result.docs) : [],
    email ? req.payload.find({ collection: 'community-invites', depth: 0, limit: 1, overrideAccess: true, req,
      where: { and: [{ community: { equals: communityId } }, { email: { equals: email } }] } }).then(result => result.docs) : [],
  ])
  return peopleAccess([person as any], accounts as any, memberships as any, invitations as any, actor.userId).access[String(person.id)]
}

function failure(req: PayloadRequest, error: unknown) {
  if (error instanceof AccessError) return json(req, { error: error.message }, error.status)
  // The invitation hook explains a mail failure in words people can act on.
  if (error instanceof APIError && error.isPublic) return json(req, { error: error.message }, error.status || 500)
  req.payload.logger.error({ err: error }, 'People access change failed')
  return json(req, { error: 'Something went wrong. Please try again.' }, 500)
}

/** Change what someone with an account may do: Basic, Custom (with its checkboxes) or Administrator. */
export async function changeRoleResponse(req: PayloadRequest) {
  try {
    const { communityId, actor } = await actorFor(req)
    const person = await personIn(req, communityId)
    const { role, permissions: requested } = await readBody(req)
    const userId = relationId(person.user)
    if (!userId) throw new AccessError(409, 'This person has no account yet. Invite them instead.')
    const membership = (await req.payload.find({ collection: 'memberships', depth: 0, limit: 1, overrideAccess: true, req,
      where: { and: [{ community: { equals: communityId } }, { user: { equals: userId } }] } })).docs[0] as Record<string, any> | undefined
    const problem = roleChangeProblem(actor, { userId, role: (membership?.role as ChurchRole) || null }, role)
    if (problem) throw new AccessError(canManage(actor) ? 400 : 403, problem)
    // Custom access saves its checkboxes; becoming Custom without a list starts with every checkbox.
    const permissions = role === 'leader' ? (normalizePermissions(requested) ?? [...PERMISSIONS]) : undefined
    const data = { role, ...(permissions ? { permissions } : {}) }
    if (membership) await req.payload.update({ collection: 'memberships', id: membership.id, overrideAccess: true, req, data: data as any })
    // An account on this server that is not in the church yet joins it with that role.
    else await req.payload.create({ collection: 'memberships', overrideAccess: true, req, data: { community: communityId, user: userId, ...data } as any })
    return json(req, { access: await accessOf(req, communityId, person, actor) })
  } catch (error) { return failure(req, error) }
}

const canManage = (actor: AccessActor) => actor.systemAdmin || actor.role === 'owner' || actor.role === 'admin'

/** Invite someone in the directory by their email, with the access they will have. Sending again resends. */
export async function inviteResponse(req: PayloadRequest) {
  try {
    const { communityId, actor } = await actorFor(req)
    const person = await personIn(req, communityId)
    const body = await readBody(req)
    const email = String(person.email || '').trim().toLowerCase()
    const problem = inviteProblem(actor, body.role, email)
    if (problem) throw new AccessError(canManage(actor) ? 400 : 403, problem)
    if (relationId(person.user)) throw new AccessError(409, 'This person already has an account. Change their access instead.')
    const existing = (await req.payload.find({ collection: 'community-invites', depth: 0, limit: 1, overrideAccess: true, req,
      where: { and: [{ community: { equals: communityId } }, { email: { equals: email } }] } })).docs[0] as Record<string, any> | undefined
    const data = { role: body.role, active: true, sendEmailNow: true, displayName: person.fullName || null,
      preferredLanguage: workspaceLanguage(body.language),
      // Custom access: the checkboxes they get when they accept.
      permissions: body.role === 'leader' ? (normalizePermissions(body.permissions) ?? [...PERMISSIONS]) : null }
    // The invitation's own hook sends the email; if sending fails, nothing is saved and the reason is shown.
    if (existing) await req.payload.update({ collection: 'community-invites', id: existing.id, overrideAccess: true, req, data: data as any })
    else await req.payload.create({ collection: 'community-invites', overrideAccess: true, req, data: { ...data, community: communityId, email } as any })
    return json(req, { access: await accessOf(req, communityId, person, actor) })
  } catch (error) { return failure(req, error) }
}

/** Cancel an invitation that has not been used yet. */
export async function cancelInviteResponse(req: PayloadRequest) {
  try {
    const { communityId, actor } = await actorFor(req)
    if (!canManage(actor)) throw new AccessError(403, 'Only the church owner or an administrator can cancel invitations.')
    const id = Number(req.routeParams?.id)
    const invitation = Number.isSafeInteger(id) && id > 0
      ? await req.payload.findByID({ collection: 'community-invites', id, depth: 0, overrideAccess: true, req, disableErrors: true }) as Record<string, any> | null
      : null
    if (!invitation || Number(relationId(invitation.community)) !== communityId) throw new AccessError(404, 'That invitation was not found.')
    if (!isAssignableRole(invitation.role) && invitation.role) throw new AccessError(400, 'That invitation cannot be changed here.')
    await req.payload.update({ collection: 'community-invites', id, overrideAccess: true, req, context: { skipInvitationEmail: true },
      data: { active: false, sendEmailNow: false } as any })
    return json(req, { ok: true })
  } catch (error) { return failure(req, error) }
}

export const peopleAccessEndpoints: Endpoint[] = [
  { path: '/community/people/:id/access', method: 'put', handler: req => changeRoleResponse(req) },
  { path: '/community/people/:id/invite', method: 'post', handler: req => inviteResponse(req) },
  { path: '/community/invitations/:id/cancel', method: 'post', handler: req => cancelInviteResponse(req) },
]
