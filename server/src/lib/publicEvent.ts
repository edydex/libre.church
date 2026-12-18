// A public event as link previews and the cover picture see it: only events anyone may see.
import { cache } from 'react'
import config from '@payload-config'
import { getPayload } from 'payload'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { loadChurchBrand } from '@/lib/churchBrand'
import { eventIsPublic, eventPlaceText, formatEventShort } from '../../packages/calendar-core/index.js'

export const loadPublicEvent = cache(async function loadPublicEvent(id: string) {
  if (!/^\d+$/.test(id)) return null
  const payload = await getPayload({ config })
  const community = await getConfiguredCommunityId(payload)
  if (community === null) return null
  const doc = (await payload.find({ collection: 'events', depth: 0, limit: 1, overrideAccess: true,
    where: { and: [{ id: { equals: id } }, { community: { equals: community } }] } })).docs[0] as Record<string, any> | undefined
  const brand = await loadChurchBrand()
  if (!doc || !eventIsPublic(doc, brand.defaultVisibility)) return null
  return { payload, doc, brand }
})

/** Up to two short lines for a preview: when (one-time events) and where. */
export function previewLines(doc: Record<string, any>) {
  const repeats = doc.recurrence && doc.recurrence !== 'none'
  return [doc.cancelled ? 'Cancelled' : repeats ? '' : formatEventShort(doc, 'en-US'), eventPlaceText(doc)].filter(Boolean) as string[]
}
