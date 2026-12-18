// Inviting someone from the church app (libre.church). Church owners, administrators and leaders may
// invite anyone; a team leader invites people onto a team they lead. These invitations always give
// Basic access: only owners and administrators give Leader or Administrator access, from People.
import { APIError, headersWithCors, type Endpoint, type PayloadRequest } from 'payload'
import { consumePersistentRateLimit } from '@/lib/authRateLimit'
import { communityRequestAccess } from '@/lib/communityMemberRequest'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { relationId, splitDisplayName } from '@/lib/peopleProfiles'
import { ledTeamIds } from '@/lib/servingLeaders'
import { workspaceLanguage } from '@/lib/workspaceLanguage'

class InviteError extends Error { constructor(message: string, readonly status = 400) { super(message) } }

/** What happened: a new invitation, the same one sent again, someone already in the church, or one waiting with more access. */
export type InviteOutcome = 'invited' | 'resent' | 'member' | 'waiting'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const NAME_LIMIT = 120

function json(req: PayloadRequest, body: unknown, status = 200) {
  const headers = headersWithCors({ req, headers: new Headers({ 'Cache-Control': 'private, no-store', Vary: 'Authorization, Cookie', 'X-Content-Type-Options': 'nosniff' }) })
  return Response.json(body, { status, headers })
}

function failure(req: PayloadRequest, error: unknown) {
  if (error instanceof InviteError) return json(req, { error: error.message }, error.status)
  if (error instanceof APIError && error.status < 500) return json(req, { error: error.message }, error.status)
  if (error instanceof APIError && error.status === 503) return json(req, { error: error.message }, 503)
  req.payload.logger.error({ err: error }, 'Church app invitation failed')
  return json(req, { error: 'Something went wrong. Please try again.' }, 500)
}

async function readBody(req: PayloadRequest) {
  const raw = await req.text?.()
  if (!raw) return {}
  if (raw.length > 4096) throw new InviteError('The request is too large.')
  try { return JSON.parse(raw) as Record<string, unknown> } catch { throw new InviteError('The request could not be read.') }
}

async function limited(req: PayloadRequest, key: string, maximum: number, windowMs: number) {
  const result = await consumePersistentRateLimit({ payload: req.payload, key: `invite:${key}`, maximum, windowMs })
  if (!result.allowed) throw new InviteError('Too many invitations. Please wait a little and try again.', 429)
}

export async function churchInviteResponse(req: PayloadRequest) {
  try {
    const communityId = await getConfiguredCommunityId(req.payload)
    if (!communityId) throw new InviteError('Church settings are unavailable.', 503)
    const access = await communityRequestAccess(req.payload, req.headers, communityId)
    if (!access.user) throw new InviteError('Sign in first.', 401)
    if (!access.authenticated) throw new InviteError('Your account is not part of this church yet.', 403)
    const body = await readBody(req)
    const teamId = body.teamId == null || body.teamId === '' ? null : Number(body.teamId)
    if (teamId !== null && (!Number.isSafeInteger(teamId) || teamId < 1)) throw new InviteError('Choose a team.')
    if (!access.can('invite')) {
      const led = await ledTeamIds(req, access.user.id, communityId)
      if (!led.length) throw new InviteError('Church leaders and team leaders can invite people.', 403)
      if (teamId === null || !led.includes(teamId)) throw new InviteError('Invite people onto a team you lead.', 403)
    }
    const email = String(body.email || '').trim().toLowerCase()
    if (email.length > 254 || !EMAIL.test(email)) throw new InviteError('Enter their email address.')
    const name = String(body.name || '').replace(/\s+/g, ' ').trim().slice(0, NAME_LIMIT)
    await limited(req, `by:${access.user.id}`, 30, 60 * 60 * 1000)
    await limited(req, `to:${email}`, 3, 60 * 60 * 1000)

    const team = teamId === null ? null : (await req.payload.find({ collection: 'teams', depth: 0, limit: 1, overrideAccess: true, req,
      where: { and: [{ id: { equals: teamId } }, { community: { equals: communityId } }] } })).docs[0] as Record<string, any> | undefined
    if (teamId !== null && !team) throw new InviteError('That team is not in this church.', 404)

    // Their entry in the church directory: the one with this email, or a new one.
    let person = (await req.payload.find({ collection: 'people', depth: 0, limit: 1, overrideAccess: true, req, sort: 'id',
      where: { and: [{ community: { equals: communityId } }, { email: { equals: email } }] } })).docs[0] as Record<string, any> | undefined
    if (!person) {
      if (!name) throw new InviteError('Enter their name.')
      const { firstName, lastName } = splitDisplayName(name, email)
      person = await req.payload.create({ collection: 'people', overrideAccess: true, req, depth: 0,
        data: { community: communityId, firstName, lastName, email } as never }) as unknown as Record<string, any>
    }

    // Already in the church, an invitation with more access waiting, or a Basic invitation (new or sent again).
    const account = (await req.payload.find({ collection: 'users', depth: 0, limit: 1, overrideAccess: true, req,
      where: { email: { equals: email } } })).docs[0] as { id: number } | undefined
    const membership = account ? (await req.payload.find({ collection: 'memberships', depth: 0, limit: 1, overrideAccess: true, req,
      where: { and: [{ community: { equals: communityId } }, { user: { equals: account.id } }] } })).docs[0] : undefined
    let outcome: InviteOutcome
    if (membership) outcome = 'member'
    else {
      const existing = (await req.payload.find({ collection: 'community-invites', depth: 0, limit: 1, overrideAccess: true, req,
        where: { and: [{ community: { equals: communityId } }, { email: { equals: email } }] } })).docs[0] as Record<string, any> | undefined
      if (existing?.active && existing.role && existing.role !== 'member') outcome = 'waiting'
      else {
        const data = { role: 'member', active: true, sendEmailNow: true, displayName: person.fullName || name || null,
          preferredLanguage: workspaceLanguage(body.language) }
        // The invitation's own hook sends the email; if sending fails, the invitation is not saved and the reason is shown.
        if (existing) await req.payload.update({ collection: 'community-invites', id: existing.id, overrideAccess: true, req, data: data as never })
        else await req.payload.create({ collection: 'community-invites', overrideAccess: true, req, data: { ...data, community: communityId, email } as never })
        outcome = existing?.active ? 'resent' : 'invited'
      }
    }

    if (team) {
      const members = (Array.isArray(team.members) ? team.members : []).map((member: unknown) => Number(relationId(member as never))).filter(Boolean)
      if (!members.includes(Number(person.id))) await req.payload.update({ collection: 'teams', id: team.id, overrideAccess: true, req, depth: 0,
        data: { members: [...members, Number(person.id)] } as never })
    }
    return json(req, { outcome, person: { id: person.id, name: String(person.fullName || name) }, team: team ? { id: team.id, name: team.name } : null })
  } catch (error) { return failure(req, error) }
}

export const churchInviteEndpoints: Endpoint[] = [
  { path: '/community/invite', method: 'post', handler: req => churchInviteResponse(req) },
]
