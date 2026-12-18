import type { CollectionConfig } from 'payload'
import { isSystemAdmin, readCommunityMembership } from '@/access'
import { createProfileForNewMember } from '@/lib/peopleAccounts'
import { normalizePermissions } from '@/lib/churchPermissions'

export const Memberships: CollectionConfig = {
  slug: 'memberships',
  labels: { singular: 'Membership', plural: 'Memberships' },
  admin: {
    useAsTitle: 'id',
    group: 'People',
    description: 'The role an existing account has in this church. New people should normally be added through Member invitations.',
    defaultColumns: ['user', 'role', 'joinedAt'],
    hideAPIURL: true,
    components: { views: { list: { Component: '@/components/PeopleListRedirect' } } },
  },
  indexes: [{ fields: ['community', 'user'], unique: true }],
  // Each new member gets a church directory profile in the same transaction.
  hooks: { afterChange: [createProfileForNewMember] },
  access: {
    read: readCommunityMembership,
    create: isSystemAdmin,
    update: isSystemAdmin,
    delete: isSystemAdmin,
  },
  fields: [
    { name: 'community', label: 'Church', type: 'relationship', relationTo: 'communities', required: true, index: true },
    { name: 'user', label: 'Person', type: 'relationship', relationTo: 'users', required: true, index: true },
    {
      name: 'role',
      label: 'Church role',
      type: 'select',
      required: true,
      defaultValue: 'member',
      options: [
        { label: 'Owner', value: 'owner' },
        { label: 'Church administrator', value: 'admin' },
        { label: 'Custom (checkboxes)', value: 'leader' },
        { label: 'Member', value: 'member' },
      ],
    },
    // Custom access: the checkboxes this person has (see lib/churchPermissions). Empty means every checkbox.
    { name: 'permissions', type: 'json', admin: { readOnly: true, description: 'Changed from People → Access.' },
      hooks: { beforeChange: [({ value }) => normalizePermissions(value)] } },
    { name: 'joinedAt', type: 'date', required: true, defaultValue: () => new Date().toISOString() },
  ],
}
