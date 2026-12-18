import { APIError, type CollectionConfig } from 'payload'
import { createChurchPeople, manageChurchPeople, updateRelationAsSystemAdmin } from '@/access'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { PEOPLE_PHOTO_MAX_BYTES, PEOPLE_PHOTO_TYPES, PEOPLE_PHOTOS_DIR } from '@/lib/peoplePhotos'

// Profile photos. Owners and administrators upload them from People (as they edit anyone's
// details); members set their own from the church app through its own endpoint. Nobody reads
// the files directly: the app gets short-lived signed links to a small square version.
export const PeoplePhotos: CollectionConfig = {
  slug: 'people-photos',
  labels: { singular: { en: 'Photo', ru: 'Фото' }, plural: { en: 'People photos', ru: 'Фото людей' } },
  admin: { hidden: true },
  upload: {
    staticDir: PEOPLE_PHOTOS_DIR,
    mimeTypes: PEOPLE_PHOTO_TYPES,
    imageSizes: [{ name: 'avatar', width: 256, height: 256, position: 'centre' }],
    adminThumbnail: 'avatar',
  },
  access: { read: manageChurchPeople, create: createChurchPeople, update: manageChurchPeople, delete: manageChurchPeople },
  hooks: {
    beforeValidate: [async ({ data, req }) => {
      if (!data) return data
      const size = Number((req.file as { size?: number } | undefined)?.size ?? data.filesize ?? 0)
      if (size > PEOPLE_PHOTO_MAX_BYTES) throw new APIError('Photos can be up to 10 MB.', 413, undefined, true)
      return { ...data, community: data.community ?? await getConfiguredCommunityId(req.payload) }
    }],
  },
  fields: [
    {
      name: 'community', type: 'relationship', relationTo: 'communities', required: true, index: true,
      defaultValue: async ({ req }) => getConfiguredCommunityId(req.payload),
      access: { update: updateRelationAsSystemAdmin },
      admin: { hidden: true },
    },
  ],
}
