import type { CollectionConfig } from 'payload'
import { updateRelationAsSystemAdmin } from '@/access'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { checkServingDateTeamsDelete, prepareServingDateTeams } from '@/lib/servingHooks'
import { churchOfManagersOrLeaders, createByManagerOrLeader } from '@/lib/servingLeaders'

// The teams serving at one date of an event when they differ from the event's usual teams: a
// swapped worship team, an extra team for Christmas, or no teams at all that week.
// Changed from the Serving screen; going back to the usual teams removes the row.
export const ServingDateTeams: CollectionConfig = {
  slug: 'serving-date-teams',
  labels: { singular: { en: 'Teams for a date', ru: 'Команды на дату' }, plural: { en: 'Teams for single dates', ru: 'Команды на отдельные даты' } },
  admin: { hidden: true, useAsTitle: 'date' },
  indexes: [{ fields: ['event', 'date'], unique: true }],
  access: { read: churchOfManagersOrLeaders, create: createByManagerOrLeader, update: churchOfManagersOrLeaders, delete: churchOfManagersOrLeaders },
  hooks: { beforeChange: [prepareServingDateTeams], beforeDelete: [checkServingDateTeamsDelete] },
  fields: [
    {
      name: 'community', type: 'relationship', relationTo: 'communities', required: true, index: true,
      defaultValue: async ({ req }) => getConfiguredCommunityId(req.payload),
      access: { update: updateRelationAsSystemAdmin },
      admin: { hidden: true },
    },
    { name: 'event', type: 'relationship', relationTo: 'events', required: true, index: true },
    { name: 'date', type: 'text', required: true, index: true,
      validate: (value: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) || 'Enter the date as YYYY-MM-DD.' },
    { name: 'teams', type: 'relationship', relationTo: 'teams', hasMany: true },
  ],
}
