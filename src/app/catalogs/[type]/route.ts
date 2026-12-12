import {canReadBook} from '../../../../packages/book-readalong/index.js'
import {communityRequestAccess} from '@/lib/communityMemberRequest'
import { memberSongContent, publishedSongContent, songbookVisibility } from '@/lib/songPublication'
import { normalizeSongTags } from '@/lib/songTags'
import config from '@payload-config'
import { getPayload } from 'payload'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { privateAuthorizationJson, publicJson } from '@/lib/publicConfig'

const typeToCollection = {
  readingPlans: 'reading-plans',
  songs: 'songs',
  sermons: 'sermons',
  books: 'books',
  commentaries: 'commentaries',
} as const

const mediaTypes = {
  readingPlans: 'application/vnd.heritage.reading-plan+json',
  songs: 'application/vnd.heritage.song+json',
  sermons: 'application/vnd.heritage.sermon+json',
  books: 'application/vnd.heritage.book+json',
  commentaries: 'application/vnd.heritage.commentary+json',
} as const

export async function GET(request: Request, context: { params: Promise<{ type: string }> }) {
  const { type } = await context.params
  const collection = typeToCollection[type as keyof typeof typeToCollection]
  if (!collection) return publicJson({ error: 'Unknown catalog.' }, { status: 404 })
  const catalogJson = ['songs','books'].includes(type) ? privateAuthorizationJson : publicJson

  const payload = await getPayload({ config })
  const communityId = await getConfiguredCommunityId(payload)
  if (communityId == null) {
    return catalogJson({ error: 'The configured community does not exist.' }, { status: 503 })
  }
  // Signed-in members of the church also get the songs shared with members; everyone gets published songs.
  const songAccess = type === 'songs' ? await communityRequestAccess(payload, request.headers, communityId) : null
  const songLevels = songAccess?.authenticated ? ['published', 'members'] : ['published']
  const records: Record<string, any>[] = []
  let page = 1
  for (;;) {
    const result = await payload.find({
      collection, depth: 0, limit: type === 'songs' ? 200 : 1000, page,
      overrideAccess: true, showHiddenFields: type === 'songs', sort: 'id',
      where: { and: [
        { community: { equals: communityId } },
        type === 'songs' ? { status: { not_equals: 'archived' } } : { status: { equals: 'published' } },
        ...(type === 'songs' ? [{ songbookVisibility: { in: songLevels } }] : []),
      ] },
    })
    records.push(...result.docs)
    if (type !== 'songs' || !result.hasNextPage) break
    page++
  }
  const bookAccess = type==='books' ? await communityRequestAccess(payload,request.headers,communityId) : {authenticated:false,manager:false}
  const docs = type === 'songs' ? records.flatMap<Record<string, any>>(doc => {
    const raw = doc as unknown as Record<string, unknown>
    const content = songAccess?.authenticated ? memberSongContent(raw) : publishedSongContent(raw)
    // The song's categories come from the song itself, so the apps' filters follow a change at once.
    if (songLevels.includes(songbookVisibility(raw)) && content) return [{ ...content, id: doc.id, categories: normalizeSongTags(raw.tags) }]
    return []
  }) : type==='books' ? records.filter(doc=>canReadBook(doc,bookAccess)) : records

  return catalogJson(
    {
      schemaVersion: 2,
      contentType: type,
      ...(type === 'songs' ? { songbookPolicy: 'published-only-v1' } : {}),
      updatedAt: new Date().toISOString(),
      items: docs.map(doc => ({
        id: String(doc.id),
        title: doc.title,
        ...(type==='books' ? {visibility:doc.visibility} : {}),
        description: doc.description || '',
        author: 'author' in doc ? doc.author : undefined,
        authors: 'authors' in doc ? doc.authors : undefined,
        alternateTitle: 'russianTitle' in doc ? doc.russianTitle : undefined,
        russianTitle: 'russianTitle' in doc ? doc.russianTitle : undefined,
        ...(type === 'songs' ? { categories: Array.isArray(doc.categories) ? doc.categories : [] } : {}),
        rightsStatus:
          type !== 'songs' && 'rightsStatus' in doc
            ? doc.rightsStatus
            : undefined,
        content: {
          url: `/content/${type}/${doc.id}`,
          mediaType: mediaTypes[type as keyof typeof mediaTypes],
        },
      })),
    },
  )
}

export function OPTIONS() {
  return publicJson(null, { status: 204 })
}
