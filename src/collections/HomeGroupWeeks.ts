import type { CollectionConfig } from 'payload'
import { manageCommunityContent, updateRelationAsSystemAdmin } from '@/access'
import { MEETING_STATUSES, NOTE_LIMIT } from '@/lib/homeGroups'

// One answer per group per meeting date: meeting or not, and an optional public
// note. Written through the leaders' private links and the workspace.
export const HomeGroupWeeks: CollectionConfig = {
  slug: 'home-group-weeks',
  labels: { singular: { en: 'Home group week', ru: 'Неделя группы' }, plural: { en: 'Home group weeks', ru: 'Недели групп' } },
  admin: { hidden: true, useAsTitle: 'date' },
  indexes: [{ fields: ['group', 'date'], unique: true }],
  access: { read: manageCommunityContent, create: () => false, update: () => false, delete: manageCommunityContent },
  fields: [
    { name: 'community', type: 'relationship', relationTo: 'communities', required: true, index: true, access: { update: updateRelationAsSystemAdmin } },
    { name: 'group', type: 'relationship', relationTo: 'home-groups', required: true, index: true },
    { name: 'date', type: 'text', required: true, index: true },
    { name: 'status', type: 'select', required: true, options: MEETING_STATUSES.map(value => ({ value, label: value })) },
    { name: 'note', type: 'text', maxLength: NOTE_LIMIT },
  ],
}
