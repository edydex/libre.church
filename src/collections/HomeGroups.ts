import { APIError, type CollectionBeforeChangeHook, type CollectionConfig } from 'payload'
import { createCommunityContent, manageCommunityContent, updateRelationAsSystemAdmin } from '@/access'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { AUDIENCES, WEEKDAYS } from '@/lib/homeGroups'
import { refId } from '@/lib/serving'

const WEEKDAY_LABELS: Record<string, { en: string; ru: string }> = {
  sunday: { en: 'Sunday', ru: 'Воскресенье' }, monday: { en: 'Monday', ru: 'Понедельник' }, tuesday: { en: 'Tuesday', ru: 'Вторник' },
  wednesday: { en: 'Wednesday', ru: 'Среда' }, thursday: { en: 'Thursday', ru: 'Четверг' }, friday: { en: 'Friday', ru: 'Пятница' },
  saturday: { en: 'Saturday', ru: 'Суббота' },
}
const AUDIENCE_LABELS: Record<string, { en: string; ru: string }> = {
  all: { en: 'Everyone', ru: 'Для всех' }, 'young-adults': { en: 'Young adults', ru: 'Молодёжная' }, teens: { en: 'Teens', ru: 'Подростковая' },
}

/** Leaders must come from this church's directory. */
const prepareHomeGroup: CollectionBeforeChangeHook = async ({ data, originalDoc, operation, req }) => {
  const next = { ...data }
  const communityId = operation === 'update' ? refId(originalDoc?.community) : refId(next.community) ?? await getConfiguredCommunityId(req.payload)
  next.community = communityId
  if (typeof next.name === 'string') next.name = next.name.trim()
  if (Array.isArray(next.leaders)) {
    const ids = [...new Set(next.leaders.map(value => refId(value as number)).filter((id): id is number => id != null))]
    const found = ids.length ? await req.payload.count({ collection: 'people', overrideAccess: true, req,
      where: { and: [{ id: { in: ids } }, { community: { equals: communityId } }] } }) : { totalDocs: 0 }
    if (found.totalDocs !== ids.length) throw new APIError('Choose group leaders from this church’s directory.', 400, null, true)
    next.leaders = ids
  }
  return next
}

// A home group (Bible study in a home) that meets weekly at its leaders' discretion.
export const HomeGroups: CollectionConfig = {
  slug: 'home-groups',
  labels: { singular: { en: 'Home group', ru: 'Домашняя группа' }, plural: { en: 'Home groups', ru: 'Домашние группы' } },
  admin: {
    useAsTitle: 'name',
    group: 'People',
    defaultColumns: ['name', 'weekday', 'audience', 'leaders'],
    hideAPIURL: true,
    description: {
      en: 'Each week the leaders say whether the group meets, with an optional note such as “Pavel’s house, 7pm”. Phone numbers and addresses are never shown on the website.',
      ru: 'Каждую неделю руководители отмечают, собирается ли группа, и могут оставить заметку, например «У Павла, 19:00». Телефоны и адреса на сайте не показываются.',
    },
    components: { views: { list: { Component: '@/components/HomeGroupsListRedirect#default' } } },
  },
  defaultSort: ['weekday', 'name'],
  access: { read: manageCommunityContent, create: createCommunityContent, update: manageCommunityContent, delete: manageCommunityContent },
  hooks: { beforeChange: [prepareHomeGroup] },
  fields: [
    {
      name: 'community', type: 'relationship', relationTo: 'communities', required: true, index: true,
      defaultValue: async ({ req }) => getConfiguredCommunityId(req.payload),
      access: { update: updateRelationAsSystemAdmin }, admin: { hidden: true },
    },
    { name: 'name', label: { en: 'Group name or area', ru: 'Название или район' }, type: 'text', required: true, maxLength: 80,
      admin: { placeholder: 'Tacoma', description: { en: 'Shown on the website, for example Tacoma or Federal Way.', ru: 'Показывается на сайте, например Tacoma или Federal Way.' } } },
    {
      type: 'row',
      fields: [
        { name: 'weekday', label: { en: 'Usual day', ru: 'Обычный день' }, type: 'select', required: true, defaultValue: 'tuesday',
          options: WEEKDAYS.map(value => ({ value, label: WEEKDAY_LABELS[value] })), admin: { width: '50%' } },
        { name: 'audience', label: { en: 'For', ru: 'Для кого' }, type: 'select', required: true, defaultValue: 'all',
          options: AUDIENCES.map(value => ({ value, label: AUDIENCE_LABELS[value] })), admin: { width: '50%' } },
      ],
    },
    {
      name: 'leaders', label: { en: 'Leaders', ru: 'Руководители' }, type: 'relationship', relationTo: 'people', hasMany: true, required: true,
      filterOptions: ({ data }) => data?.community ? { community: { equals: typeof data.community === 'object' ? data.community.id : data.community } } : true,
      admin: { description: {
        en: 'Visit requests from the website are emailed to the leaders. Each leader answers “meeting this week?” from their private link.',
        ru: 'Заявки с сайта приходят руководителям по эл. почте. Каждый руководитель отмечает встречи по своей личной ссылке.',
      } },
    },
    { name: 'description', label: { en: 'About the group (shown on the website)', ru: 'О группе (показывается на сайте)' }, type: 'textarea', maxLength: 500 },
    {
      type: 'row',
      fields: [
        { name: 'showOnWebsite', label: { en: 'Show on the website', ru: 'Показывать на сайте' }, type: 'checkbox', defaultValue: true },
        { name: 'active', label: { en: 'Group is meeting these weeks (untick for a break)', ru: 'Группа сейчас собирается (снимите на перерыв)' }, type: 'checkbox', defaultValue: true },
      ],
    },
  ],
}
