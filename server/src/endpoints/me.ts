// The signed-in member's own profile in the church app: name, initials and photo, and setting or
// removing their photo. Photos are served only through signed links (see lib/peoplePhotos).
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { addDataAndFileToRequest, APIError, headersWithCors, type Endpoint, type PayloadRequest } from 'payload'
import { consumePersistentRateLimit } from '@/lib/authRateLimit'
import { communityRequestAccess } from '@/lib/communityMemberRequest'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { relationId } from '@/lib/peopleProfiles'
import { initials, PEOPLE_PHOTO_MAX_BYTES, PEOPLE_PHOTO_TYPES, PEOPLE_PHOTOS_DIR, photoUrl, validPhotoToken } from '@/lib/peoplePhotos'
import { publicUrl } from '@/lib/publicConfig'
import { ledTeamIds } from '@/lib/servingLeaders'
import { WORKSPACE_PERMISSIONS } from '@/lib/churchPermissions'

class MeError extends Error { constructor(message: string, readonly status = 400) { super(message) } }
type Person = { id: number; fullName?: string | null; firstName?: string | null; preferredName?: string | null; email?: string | null; photo?: unknown }

function json(req: PayloadRequest, body: unknown, status = 200) {
  const headers = headersWithCors({ req, headers: new Headers({ 'Cache-Control': 'private, no-store', Vary: 'Authorization, Cookie', 'X-Content-Type-Options': 'nosniff' }) })
  return Response.json(body, { status, headers })
}
function failure(req: PayloadRequest, error: unknown, what: string) {
  if (error instanceof MeError) return json(req, { error: error.message }, error.status)
  if (error instanceof APIError && error.status < 500) return json(req, { error: error.message }, error.status)
  req.payload.logger.error({ err: error }, what)
  return json(req, { error: 'Something went wrong. Please try again.' }, 500)
}

/** The signed-in member and their entry in the church directory. */
async function member(req: PayloadRequest) {
  const communityId = await getConfiguredCommunityId(req.payload)
  if (!communityId) throw new MeError('Church settings are unavailable.', 503)
  const access = await communityRequestAccess(req.payload, req.headers, communityId)
  if (!access.user) throw new MeError('Sign in first.', 401)
  if (!access.authenticated) throw new MeError('Your account is not part of this church yet.', 403)
  const person = (await req.payload.find({ collection: 'people', depth: 0, limit: 1, overrideAccess: true, req,
    where: { and: [{ community: { equals: communityId } }, { user: { equals: access.user.id } }] } })).docs[0] as unknown as Person | undefined
  return { communityId, access, user: access.user as { id: number; email?: string; displayName?: string }, person: person ?? null }
}

/** What the app shows for a person: their name, initials and (signed) photo link. */
export function personCard(person: Person | null | undefined, fallbackName = '') {
  const name = String(person?.fullName || fallbackName || '').trim()
  return { name, initials: initials(name), photoUrl: photoUrl(`${publicUrl}/api`, relationId(person?.photo as never)) }
}

async function profile(req: PayloadRequest, signedIn: Awaited<ReturnType<typeof member>>) {
  // "Invite people" invites anyone; team leaders invite onto their teams. Workspace checkboxes open the workspace.
  const { access } = signedIn
  const inviteChurch = access.can('invite')
  const leadsTeams = !inviteChurch && (await ledTeamIds(req, signedIn.user.id, signedIn.communityId)).length > 0
  const workspace = access.administrator || access.can(...WORKSPACE_PERMISSIONS)
  return { ...personCard(signedIn.person, signedIn.user.displayName || ''), email: signedIn.user.email || null, inDirectory: Boolean(signedIn.person),
    invite: inviteChurch ? 'church' : leadsTeams ? 'team' : null, workspaceUrl: workspace ? `${publicUrl}/admin` : null,
    permissions: [...access.permissions] }
}

async function limited(req: PayloadRequest, key: string, maximum: number) {
  const result = await consumePersistentRateLimit({ payload: req.payload, key: `me:${key}`, maximum, windowMs: 60 * 60 * 1000 })
  return result.allowed ? null : json(req, { error: 'Too many changes. Please wait a little and try again.' }, 429)
}

async function photoFile(req: PayloadRequest) {
  const id = Number(req.routeParams?.id)
  const token = new URL(req.url || '/', 'http://localhost').searchParams.get('t')
  const notFound = () => new Response('Not found.', { status: 404, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
  if (!Number.isSafeInteger(id) || id < 1 || !validPhotoToken(id, token)) return notFound()
  const photo = await req.payload.findByID({ collection: 'people-photos', id, depth: 0, overrideAccess: true, req, disableErrors: true }) as Record<string, any> | null
  const church = await getConfiguredCommunityId(req.payload)
  if (!photo || Number(relationId(photo.community)) !== Number(church)) return notFound()
  const small = photo.sizes?.avatar?.filename ? photo.sizes.avatar : photo
  if (!small?.filename) return notFound()
  const folder = String((req.payload.collections['people-photos']?.config.upload as { staticDir?: string } | undefined)?.staticDir || PEOPLE_PHOTOS_DIR)
  const location = path.resolve(folder, path.basename(String(small.filename)))
  const info = await stat(location).catch(() => null)
  if (!info?.isFile()) return notFound()
  return new Response(Readable.toWeb(createReadStream(location)) as unknown as ReadableStream, { headers: {
    'Content-Type': String(small.mimeType || photo.mimeType || 'image/jpeg'), 'Content-Length': String(info.size),
    // The link itself is the permission and changes every few hours, so the phone may keep the picture meanwhile.
    'Cache-Control': 'private, max-age=21600', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox",
    'Cross-Origin-Resource-Policy': 'cross-origin',
  } })
}

export const meEndpoints: Endpoint[] = [
  { path: '/community/me', method: 'post', handler: async req => {
    try { return json(req, await profile(req, await member(req))) } catch (error) { return failure(req, error, 'Profile failed') }
  } },

  // Set (replace) your own photo: one picture, sent as multipart form data in the field "file".
  { path: '/community/me/photo', method: 'post', handler: async req => {
    try {
      const signedIn = await member(req)
      if (!signedIn.person) throw new MeError('Your account is not in the church directory yet. Ask your church administrator.', 404)
      const blocked = await limited(req, `photo:${signedIn.user.id}`, 20)
      if (blocked) return blocked
      await addDataAndFileToRequest(req)
      const file = req.file
      if (!file?.data?.length) throw new MeError('Choose a photo.')
      if (file.size > PEOPLE_PHOTO_MAX_BYTES) throw new MeError('Photos can be up to 10 MB.', 413)
      if (!PEOPLE_PHOTO_TYPES.includes(String(file.mimetype))) throw new MeError('Choose a JPEG, PNG or WebP picture.', 415)
      const created = await req.payload.create({ collection: 'people-photos', overrideAccess: true, req, depth: 0,
        data: { community: signedIn.communityId } as never, file: { ...file, name: `person-${signedIn.person.id}${path.extname(file.name || '') || '.jpg'}` } })
      // The directory entry's own hook deletes the photo it replaces.
      const person = await req.payload.update({ collection: 'people', id: signedIn.person.id, overrideAccess: true, req, depth: 0,
        data: { photo: created.id } as never }) as unknown as Person
      return json(req, await profile(req, { ...signedIn, person }))
    } catch (error) { return failure(req, error, 'Photo upload failed') }
  } },

  { path: '/community/me/photo/remove', method: 'post', handler: async req => {
    try {
      const signedIn = await member(req)
      if (!signedIn.person) throw new MeError('Your account is not in the church directory yet.', 404)
      const person = await req.payload.update({ collection: 'people', id: signedIn.person.id, overrideAccess: true, req, depth: 0,
        data: { photo: null } as never }) as unknown as Person
      return json(req, await profile(req, { ...signedIn, person }))
    } catch (error) { return failure(req, error, 'Photo removal failed') }
  } },

  { path: '/community/people-photos/:id', method: 'get', handler: req => photoFile(req) },
]
