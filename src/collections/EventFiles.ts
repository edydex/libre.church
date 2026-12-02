import { APIError, type CollectionConfig } from 'payload'
import { createCommunityContent, membershipCommunityIds, updateRelationAsSystemAdmin } from '@/access'
import type { Access, Where } from 'payload'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { EVENT_FILE_MAX_BYTES, EVENT_FILE_TYPES, EVENT_FILES_DIR } from '@/lib/eventFileRules'
import { relationId } from '@/lib/peopleProfiles'
import { validDate } from '../../packages/calendar-core/index.js'

/**
 * Owners and administrators reach every file of their church; leaders every file except other
 * people's private ones. Members and visitors never read this collection directly.
 */
const eventFileAccess: Access = async ({ req }) => {
  if (req.user?.systemRole === 'system-admin') return true
  const admin = await membershipCommunityIds(req, ['owner', 'admin'])
  const leader = (await membershipCommunityIds(req, ['leader'])).filter(id => !admin.map(String).includes(String(id)))
  if (!admin.length && !leader.length) return false
  const reach: Where[] = []
  if (admin.length) reach.push({ community: { in: admin } })
  if (leader.length) reach.push({ and: [{ community: { in: leader } }, { or: [{ visibility: { not_equals: 'private' } }, { uploadedBy: { equals: req.user?.id } }] }] })
  return { or: reach }
}

/**
 * Files attached to an event: a brochure for everyone, lesson material for members, or
 * contracts and receipts for leaders only. Only church managers read this collection
 * directly; everyone else downloads through signed links from the event page.
 */
export const EventFiles: CollectionConfig = {
  slug: 'event-files',
  labels: { singular: { en: 'Event file', ru: 'Файл события' }, plural: { en: 'Event files', ru: 'Файлы событий' } },
  admin: { hidden: true, useAsTitle: 'title' },
  upload: { staticDir: EVENT_FILES_DIR, mimeTypes: EVENT_FILE_TYPES },
  access: { read: eventFileAccess, create: createCommunityContent, update: eventFileAccess, delete: eventFileAccess },
  hooks: {
    beforeValidate: [async ({ data, req, originalDoc, operation, context }) => {
      if (!data) return data
      const size = Number((req.file as { size?: number } | undefined)?.size ?? data.filesize ?? 0)
      if (size > EVENT_FILE_MAX_BYTES) throw new APIError('Files can be up to 50 MB.', 413, undefined, true)
      const next = { ...data }
      if (typeof next.title === 'string') next.title = next.title.trim().slice(0, 200) || null
      if (!next.title && !(operation === 'update' && originalDoc?.title) && req.file?.name) next.title = String(req.file.name).replace(/\.[^.]+$/, '').slice(0, 200)
      // A file belongs to an event in the same church; it never moves to another event (except with
      // its date, when that date of a repeating event is given its own event on the server).
      const moving = operation === 'update' && Boolean(context?.moveEventFile)
      const eventId = relationId(operation === 'update' && !moving ? originalDoc?.event : next.event)
      if (operation === 'update' && !moving && next.event != null && String(relationId(next.event)) !== String(relationId(originalDoc?.event))) {
        throw new APIError('A file stays with the event it was added to.', 400, undefined, true)
      }
      if (eventId) {
        const event = await req.payload.findByID({ collection: 'events', id: eventId, depth: 0, overrideAccess: true, req, disableErrors: true }) as Record<string, any> | null
        if (!event) throw new APIError('Choose an event for this file.', 400, undefined, true)
        next.community = relationId(event.community)
        const date = next.date === undefined ? originalDoc?.date : next.date
        if (date && (!validDate(date) || !event.recurrence || event.recurrence === 'none')) next.date = null
      }
      return next
    }],
  },
  fields: [
    {
      name: 'community', type: 'relationship', relationTo: 'communities', required: true, index: true,
      defaultValue: async ({ req }) => getConfiguredCommunityId(req.payload),
      access: { update: updateRelationAsSystemAdmin }, admin: { hidden: true },
    },
    { name: 'event', type: 'relationship', relationTo: 'events', required: true, index: true, admin: { hidden: true } },
    { name: 'title', label: { en: 'Title', ru: 'Название' }, type: 'text', maxLength: 200 },
    {
      name: 'visibility', label: { en: 'Who can download it?', ru: 'Кто может скачать?' }, type: 'select', required: true, defaultValue: 'event',
      options: [
        { label: { en: 'Everyone who can see the event', ru: 'Все, кто видит событие' }, value: 'event' },
        { label: { en: 'Church members', ru: 'Члены церкви' }, value: 'members' },
        { label: { en: 'Leaders and administrators', ru: 'Руководители и администраторы' }, value: 'leaders' },
        { label: { en: 'Private: me and administrators', ru: 'Личное: я и администраторы' }, value: 'private' },
      ],
    },
    // For a repeating event: this date only (this Sunday's lesson). Empty means every date.
    { name: 'date', label: { en: 'Only on this date', ru: 'Только в этот день' }, type: 'text', maxLength: 10, index: true },
    // Set by the server from the signed-in person; nobody can claim someone else's private file.
    { name: 'uploadedBy', type: 'relationship', relationTo: 'users', admin: { hidden: true, readOnly: true },
      access: { create: () => false, update: () => false },
      hooks: { beforeChange: [({ value, req, operation }) => operation === 'create' ? req.user?.id ?? null : value] } },
  ],
}
