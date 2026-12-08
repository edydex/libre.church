import {canReadBook,bookProjection} from '../../../../../packages/book-readalong/index.js'
import { memberSongContent, publishedSongContent } from '@/lib/songPublication'
import config from '@payload-config'
import { getPayload } from 'payload'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { communityRequestAccess } from '@/lib/communityMemberRequest'
import { relationshipId } from '@/lib/communityRelationships'
import { memberSongContentProjection } from '@/lib/memberSongProjection'
import { communityPublicConfig, privateAuthorizationJson, publicJson } from '@/lib/publicConfig'
import {
  PUBLIC_SERMON_DETAIL_MEDIA_TYPE,
  publicSermonSourceResponse,
  unavailablePublicSermonResponse,
} from '@/lib/syncshow/PublicSermonPublication'
import { loadActivePublicSermonPublication } from '@/lib/syncshow/SermonPublicationStore'

const typeToCollection = {
  readingPlans: 'reading-plans',
  songs: 'songs',
  sermons: 'sermons',
  books: 'books',
  commentaries: 'commentaries',
} as const

export async function GET(request: Request, context: { params: Promise<{ type: string; id: string }> }) {
  const { type, id } = await context.params
  const collection = typeToCollection[type as keyof typeof typeToCollection]
  if (!collection) return publicJson({ error: 'Unknown content type.' }, { status: 404 })
  const contentJson = ['songs','books'].includes(type) ? privateAuthorizationJson : publicJson

  const payload = await getPayload({ config })
  const communityId = await getConfiguredCommunityId(payload)
  if (communityId == null) return contentJson({ error: 'Not found.' }, { status: 404 })
  if (type === 'sermons' && /^sermon-[a-f0-9]{64}$/.test(id)) {
    try {
      const publication = await loadActivePublicSermonPublication(
        payload as never,
        communityId,
        id,
      )
      if (!publication) return unavailablePublicSermonResponse()
      return publicSermonSourceResponse(
        publication.detailSource,
        PUBLIC_SERMON_DETAIL_MEDIA_TYPE,
        publication.detailChecksum,
      )
    } catch {
      // A strict public ID can never fall through to the legacy numeric route.
      return unavailablePublicSermonResponse()
    }
  }
  try {
    const doc = await payload.findByID({
      collection,
      id,
      depth: 2,
      overrideAccess: true,
      showHiddenFields: type === 'songs' || type === 'books',
    })
    if (relationshipId(doc.community) !== String(communityId)) {
      return contentJson({ error: 'Not found.' }, { status: 404 })
    }
    if(type==='books') {
      const access=await communityRequestAccess(payload,request.headers,communityId)
      if(!canReadBook(doc,access))return contentJson({error:'Not found.'},{status:404})
      return contentJson(bookProjection(doc))
    }
    if (type === 'songs') {
      const published = publishedSongContent(doc as unknown as Record<string, unknown>)
      if (published) return contentJson({ ...published, id: String(doc.id), publicPageUrl: `${communityPublicConfig.publicUrl}/songs/${encodeURIComponent(doc.slug)}` })
      const access = await communityRequestAccess(payload, request.headers, communityId)
      // A Members song: its shared words, for signed-in members of this church only (managers see everything below).
      const forMembers = access.authenticated && !access.can('songs', 'services') ? memberSongContent(doc as unknown as Record<string, unknown>) : null
      if (forMembers) return contentJson({ ...forMembers, id: String(doc.id), publicPageUrl: `${communityPublicConfig.publicUrl}/songs/${encodeURIComponent(doc.slug)}` })
      if (!access.authenticated
        || doc.status === 'archived'
        || !access.can('songs', 'services')) {
        return contentJson({ error: 'Not found.' }, { status: 404 })
      }
    } else if (doc.status !== 'published') {
      return contentJson({ error: 'Not found.' }, { status: 404 })
    }
    if (type === 'readingPlans' && 'planData' in doc) return contentJson(doc.planData)
    const projectedContent = type === 'songs'
      ? memberSongContentProjection(
          doc as unknown as Record<string, unknown>,
        )
      : doc
    // Managers see the full song; when it may be shared (anything but Private), they get its page link too.
    const sharedPage = type === 'songs' && memberSongContent(doc as unknown as Record<string, unknown>)
      ? { publicPageUrl: `${communityPublicConfig.publicUrl}/songs/${encodeURIComponent(String((doc as { slug?: unknown }).slug || ''))}` }
      : {}
    return contentJson(
      {
        schemaVersion: 1,
        contentType: type,
        ...projectedContent,
        ...sharedPage,
        communityRightsContact: type === 'songs'
          ? {
              communityName: communityPublicConfig.name,
              communityUrl: communityPublicConfig.publicUrl,
              ccliLicenseNumber: communityPublicConfig.ccliLicenseNumber,
              email: communityPublicConfig.copyrightContactEmail,
            }
          : undefined,
      },
    )
  } catch {
    return contentJson({ error: 'Not found.' }, { status: 404 })
  }
}

export function OPTIONS() {
  return publicJson(null, { status: 204 })
}
