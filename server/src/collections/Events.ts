import type { CollectionConfig, PayloadRequest } from 'payload'
import { COVER_PRESETS, COVER_PRESET_LABELS } from '@/lib/coverPresets'
import { prepareCalendarEvent } from '@/lib/calendar'
import { TURN_EVERY_LIMIT } from '@/lib/serving'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { eventTools, normalizeRegistrationSettings, validateRegistrationField } from '@/lib/eventRegistration'
import { canChooseOrganizers, canCreate, canEditEvents, canManage, membershipRows, readChurchEvents, updateRelationAsSystemAdmin } from '@/access'
import { grants } from '@/lib/churchPermissions'
import { normalizeOrganizers } from '@/lib/eventOrganizers'
import { canonicalTimeZone, validTimeOfDay, zeffyForm } from '../../packages/calendar-core/index.js'

/** New events start from the church's calendar defaults. */
async function churchDefault<T>(req: PayloadRequest, pick: (church: Record<string, any>) => T, fallback: T) {
  const id = await getConfiguredCommunityId(req.payload)
  if (!id) return fallback
  try {
    return pick(await req.payload.findByID({ collection: 'communities', id, depth: 0, overrideAccess: true, req }) as Record<string, any>) ?? fallback
  } catch {
    return fallback
  }
}

const timeOfDay = (value: unknown) => value == null || value === '' || validTimeOfDay(value) || 'Enter a time such as 10:30 or 18:00.'

export const Events: CollectionConfig = {
  slug: 'events',
  labels: { singular: { en: 'Event', ru: 'Событие' }, plural: { en: 'Events', ru: 'События' } },
  admin: {
    useAsTitle: 'title',
    group: 'Community',
    description: {
      en: 'Click a calendar date to create an event. Set recurring services and choose who can see each event.',
      ru: 'Нажмите на дату в календаре, чтобы создать событие. Настройте регулярные служения и выберите, кто видит каждое событие.',
    },
    components: { beforeList: ['@/components/EventsCalendar#default'] },
    defaultColumns: ['title', 'startsAt', 'recurrence', 'visibility', 'location'],
    listSearchableFields: ['title', 'location', 'address'],
    hideAPIURL: true,
  },
  access: {
    read: readChurchEvents,
    create: canCreate('events'),
    // An event's own organizers change it too; only "Events" deletes (its sign-ups go with it).
    update: canEditEvents,
    delete: canManage('events'),
  },
  hooks: {
    // An event's files go with it, from the disk too (the database alone would leave them behind).
    beforeDelete: [async ({ id, req }) => {
      // Focused configurations (some tests) run without event files.
      if (!req.payload.collections?.['event-files']) return
      await req.payload.delete({ collection: 'event-files', where: { event: { equals: id } }, overrideAccess: true, req })
    }],
    beforeValidate: [prepareCalendarEvent],
    beforeChange: [async ({ data, operation, req }) => {
      // Whoever adds an event organizes it, so they see its sign-ups without "All sign-ups".
      if (operation !== 'create' || !data || !req.user?.id || req.user.systemRole === 'system-admin') return data
      const community = typeof data.community === 'object' && data.community ? data.community.id : data.community
      const row = (await membershipRows(req)).find(item => String(item.community) === String(community))
      if (!row || grants(row, 'signups')) return data
      const person = (await req.payload.find({ collection: 'people', depth: 0, limit: 1, overrideAccess: true, req,
        where: { and: [{ community: { equals: community } }, { user: { equals: req.user.id } }] } })).docs[0]
      if (person) data.organizers = normalizeOrganizers([...(Array.isArray(data.organizers) ? data.organizers : []), { person: person.id, role: 'organizer' }])
      return data
    }, ({ data, originalDoc }) => {
      // An event takes sign-ups one way: with the church's own form on, a Zeffy link is left behind.
      const registration = data && 'registration' in data ? data.registration : originalDoc?.registration
      if (data && (registration as { enabled?: boolean } | null)?.enabled === true && (data.zeffyUrl || (!('zeffyUrl' in data) && originalDoc?.zeffyUrl))) data.zeffyUrl = null
      // Without a Zeffy form there is nothing to match orders to or to pay in cash.
      if (data && 'zeffyUrl' in data && !data.zeffyUrl) Object.assign(data, { zeffyCampaignId: null, zeffyCashRateIds: null })
      return data
    }],
  },
  defaultSort: ['startsAt', 'title', 'id'],
  fields: [
    { name: 'calendarVersion', type: 'text', defaultValue: '1', admin: { hidden: true }, access: { create: () => false, update: () => false } },
    {
      name: 'community',
      label: { en: 'Church', ru: 'Церковь' },
      type: 'relationship',
      relationTo: 'communities',
      required: true,
      index: true,
      defaultValue: async ({ req }) => getConfiguredCommunityId(req.payload),
      access: { update: updateRelationAsSystemAdmin },
      admin: { hidden: true },
    },
    // The event page is long, so it is grouped into tabs. Unnamed tabs only change the layout:
    // every field keeps its place in the saved event.
    {
      type: 'tabs',
      tabs: [
        {
          label: { en: 'Details', ru: 'Основное' },
          fields: [
          { name: 'title', label: { en: 'Title', ru: 'Название' }, type: 'text', required: true },
          { name: 'allDay', label: { en: 'All day', ru: 'Весь день' }, type: 'checkbox', defaultValue: false },
          {
            type: 'row',
            fields: [
              { name: 'startsAt', label: { en: 'Starts', ru: 'Начало' }, type: 'date', required: true, index: true,
                admin: { date: { pickerAppearance: 'dayAndTime' }, components: { Field: '@/components/EventTimeField#default' } } },
              { name: 'endsAt', label: { en: 'Ends', ru: 'Окончание' }, type: 'date',
                admin: { date: { pickerAppearance: 'dayAndTime' }, components: { Field: '@/components/EventTimeField#default' } } },
            ],
          },
          {
            name: 'timeZone', label: { en: 'Time zone', ru: 'Часовой пояс' }, type: 'text', required: true,
            defaultValue: async ({ req }) => churchDefault(req, church => canonicalTimeZone(church.timeZone) || null, 'America/Los_Angeles'),
            admin: { components: { Field: '@/components/TimeZoneField#default' } },
          },
          { name: 'location', label: { en: 'Location', ru: 'Место' }, type: 'text',
            defaultValue: async ({ req }) => churchDefault(req, church => church.calendarDefaultLocation || null, null) },
          { name: 'address', label: { en: 'Address (for maps)', ru: 'Адрес (для карт)' }, type: 'text', maxLength: 300,
            admin: { description: { en: 'Optional. The calendar shows the location name; clicking it shows this address with Copy address and Google or Apple Maps.',
              ru: 'Необязательно. В календаре видно название места; нажатие на него показывает этот адрес с кнопками «Скопировать адрес» и Google или Apple Карты.' } },
            defaultValue: async ({ req }) => churchDefault(req, church => church.calendarDefaultAddress || null, null) },
          { name: 'description', label: { en: 'Description', ru: 'Описание' }, type: 'textarea' },
          { name: 'coverImage', label: { en: 'Cover picture (optional)', ru: 'Обложка (необязательно)' }, type: 'upload', relationTo: 'media',
            admin: { description: { en: 'Shown at the top of the event page and in link previews when the event is shared. A wide photo works best.',
              ru: 'Показывается вверху страницы события и в превью ссылки, когда событием делятся. Лучше всего подходит широкое фото.' } } },
          // The page theme: the whole event page sits on it (a built-in background).
          { name: 'coverPreset', label: { en: 'Page theme', ru: 'Тема страницы' }, type: 'select',
            options: COVER_PRESETS.map(value => ({ value, label: COVER_PRESET_LABELS[value] })),
            admin: { components: { Field: '@/components/CoverPresetField#default' } } },
          // How the event page shows its title with the cover picture.
          { name: 'coverStyle', label: { en: 'Title placement', ru: 'Где название' }, type: 'select', defaultValue: 'overlay',
            options: [{ label: { en: 'On the picture', ru: 'На картинке' }, value: 'overlay' }, { label: { en: 'Below the picture', ru: 'Под картинкой' }, value: 'above' }],
            admin: { condition: data => Boolean(data?.coverImage), components: { Field: '@/components/CoverStyleField#default' } } },
          {
            name: 'visibility', label: { en: 'Who can see it?', ru: 'Кто видит?' }, type: 'select', required: true, defaultValue: 'inherit',
            options: [
              { label: { en: 'Church default', ru: 'Как в настройках церкви' }, value: 'inherit' },
              { label: { en: 'Public — everyone', ru: 'Все' }, value: 'public' },
              { label: { en: 'Members only', ru: 'Только члены церкви' }, value: 'members' },
              { label: { en: 'Leaders only', ru: 'Только руководители' }, value: 'leaders' },
            ],
            admin: { description: {
              en: 'For a recurring event, this applies to the entire series. Leaders only means church owners, administrators and leaders, for example a pastoral council.',
              ru: 'Для повторяющегося события это относится ко всей серии. «Только руководители» — владелец, администраторы и руководители церкви, например для пасторского совета.',
            } },
          },
          { name: 'cancelled', label: { en: 'Event is cancelled', ru: 'Событие отменено' }, type: 'checkbox', defaultValue: false,
            admin: { description: { en: 'For a recurring event this cancels every date. To cancel one date, use Changes to single dates.', ru: 'Для повторяющегося события это отменяет все дни. Чтобы отменить один день, используйте «Изменения в отдельные дни».' } } },
          ],
        },
        {
          label: { en: 'Repeats', ru: 'Повторение' },
          description: { en: 'Leave “Does not repeat” for a one-time event.', ru: 'Для разового события оставьте «Не повторяется».' },
          fields: [
          {
            name: 'recurrence', label: { en: 'Repeats', ru: 'Повторение' }, type: 'select', defaultValue: 'none',
            options: [
              { label: { en: 'Does not repeat', ru: 'Не повторяется' }, value: 'none' },
              { label: { en: 'Weekly', ru: 'Каждую неделю' }, value: 'weekly' },
              { label: { en: 'Monthly', ru: 'Каждый месяц' }, value: 'monthly' },
            ],
          },
          {
            name: 'monthlyPattern',
            label: { en: 'Each month on', ru: 'Каждый месяц' },
            type: 'select',
            defaultValue: 'date',
            options: [
              { label: { en: 'The same date (for example the 4th)', ru: 'В то же число (например, 4-го)' }, value: 'date' },
              { label: { en: 'The same weekday of that week (for example the first Friday)', ru: 'В тот же день недели (например, в первую пятницу)' }, value: 'weekday' },
              { label: { en: 'The last such weekday (for example the last Monday)', ru: 'В последний такой день недели (например, в последний понедельник)' }, value: 'last-weekday' },
            ],
            admin: {
              condition: data => data.recurrence === 'monthly',
              description: { en: 'Named from the first date. Change the first date to choose another day.', ru: 'По первой дате. Чтобы выбрать другой день, измените первую дату.' },
              components: { Field: '@/components/MonthlyPatternField#default' },
            },
          },
          {
            type: 'row',
            admin: { condition: data => data.recurrence && data.recurrence !== 'none' },
            fields: [
              { name: 'repeatInterval', label: { en: 'Repeat every', ru: 'Повторять каждые' }, type: 'number', min: 1, max: 52, defaultValue: 1,
                admin: { components: { Field: '@/components/RepeatIntervalField#default' } } },
              { name: 'repeatUntil', label: { en: 'Repeat until (optional)', ru: 'Повторять до (необязательно)' }, type: 'text',
                admin: { components: { Field: '@/components/DateOnlyField#default' } } },
            ],
          },
          {
            name: 'repeatPreview', type: 'ui',
            admin: { condition: data => data.recurrence && data.recurrence !== 'none', components: { Field: '@/components/RepeatPreviewField#default' } },
          },
          {
            name: 'showWithEvents', type: 'checkbox', defaultValue: false,
            label: { en: 'Show with one-time events', ru: 'Показывать вместе с разовыми событиями' },
            admin: {
              condition: data => data.recurrence && data.recurrence !== 'none',
              description: { en: 'The calendar shows it in the one-time events’ colour and under their filter. It still repeats.',
                ru: 'Календарь показывает его цветом разовых событий и в их фильтре. Событие всё равно повторяется.' },
            },
          },
          {
            name: 'exceptions',
            label: { en: 'Changes to single dates', ru: 'Изменения в отдельные дни' },
            labels: { singular: { en: 'Date change', ru: 'Изменение' }, plural: { en: 'Date changes', ru: 'Изменения' } },
            type: 'array',
            maxRows: 200,
            admin: {
              condition: data => data.recurrence && data.recurrence !== 'none',
              initCollapsed: true,
              description: {
                en: 'Cancel one date, or give one date a different time, title or place. Every other date stays the same.',
                ru: 'Отмените один день или измените для него время, название или место. Остальные дни не меняются.',
              },
              components: { RowLabel: '@/components/EventExceptionRowLabel#default' },
            },
            fields: [
              {
                type: 'row',
                fields: [
                  { name: 'date', label: { en: 'Date', ru: 'Дата' }, type: 'text', required: true,
                    admin: { width: '40%', components: { Field: '@/components/DateOnlyField#default' } } },
                  { name: 'cancelled', label: { en: 'Cancelled on this date', ru: 'В этот день отменено' }, type: 'checkbox', defaultValue: false,
                    admin: { width: '60%', style: { alignSelf: 'end' } } },
                ],
              },
              {
                type: 'row',
                admin: { condition: (_data, siblingData) => !siblingData?.cancelled },
                fields: [
                  { name: 'startTime', label: { en: 'New start time', ru: 'Новое время начала' }, type: 'text', validate: timeOfDay,
                    admin: { width: '50%', components: { Field: '@/components/TimeOfDayField#default' } } },
                  { name: 'endTime', label: { en: 'New end time', ru: 'Новое время окончания' }, type: 'text', validate: timeOfDay,
                    admin: { width: '50%', components: { Field: '@/components/TimeOfDayField#default' } } },
                ],
              },
              {
                type: 'row',
                admin: { condition: (_data, siblingData) => !siblingData?.cancelled },
                fields: [
                  { name: 'title', label: { en: 'Different title', ru: 'Другое название' }, type: 'text', admin: { width: '50%' } },
                  { name: 'location', label: { en: 'Different place', ru: 'Другое место' }, type: 'text', admin: { width: '50%' } },
                ],
              },
              { name: 'note', label: { en: 'Note for this date', ru: 'Пояснение для этого дня' }, type: 'text', maxLength: 300,
                admin: { placeholder: 'Christmas Eve service' } },
              // This date has its own one-time event (its own page, sign-ups and files); the series skips it.
              // Deleting that event clears this (the database sets it to null) and the date comes back.
              { name: 'separateEvent', type: 'relationship', relationTo: 'events', admin: { hidden: true } },
            ],
          },
          ],
        },
        {
          label: { en: 'Serving', ru: 'Служение' },
          description: {
            en: 'The teams that serve at this event. Put several teams in one row to take turns, for example two worship teams on alternate Sundays. To change a single date, use Serving.',
            ru: 'Команды, которые служат на этом событии. Укажите несколько команд в одной строке, чтобы они служили по очереди, например две группы прославления через воскресенье. Отдельную дату можно изменить в разделе «Служение».',
          },
          fields: [
          {
            name: 'servingTeams',
            label: { en: 'Serving teams', ru: 'Команды служения' },
            labels: { singular: { en: 'Team or rotation', ru: 'Команда или очередь' }, plural: { en: 'Teams', ru: 'Команды' } },
            type: 'array',
            maxRows: 20,
            admin: { initCollapsed: false },
            fields: [
              {
                name: 'teams', label: { en: 'Team (choose several to take turns)', ru: 'Команда (выберите несколько, чтобы служить по очереди)' },
                type: 'relationship', relationTo: 'teams', hasMany: true, required: true,
                filterOptions: ({ data }) => data?.community ? { community: { equals: typeof data.community === 'object' ? data.community.id : data.community } } : true,
              },
              {
                type: 'row',
                fields: [
                  { name: 'turnEvery', label: { en: 'Each team serves this many dates in a row', ru: 'Сколько дат подряд служит каждая команда' },
                    type: 'number', min: 1, max: TURN_EVERY_LIMIT, defaultValue: 1,
                    admin: { width: '50%', condition: (_data, sibling) => (sibling?.teams?.length ?? 0) > 1 } },
                  { name: 'turnsFrom', label: { en: 'The first team serves on', ru: 'Первая команда служит' }, type: 'text',
                    validate: (value: unknown) => !value || /^\d{4}-\d{2}-\d{2}$/.test(String(value)) || 'Enter the date as YYYY-MM-DD.',
                    admin: { width: '50%', condition: (_data, sibling) => (sibling?.teams?.length ?? 0) > 1,
                      description: { en: 'Blank: the event’s first date.', ru: 'Пусто — с первой даты события.' },
                      components: { Field: '@/components/DateOnlyField#default' } } },
                ],
              },
            ],
          },
          { name: 'servingPreview', type: 'ui', admin: { components: { Field: '@/components/ServingTeamsPreviewField#default' } } },
          ],
        },
        {
          label: { en: 'Sign-ups', ru: 'Регистрация' },
          fields: [
          { name: 'registrationsPanel', type: 'ui', admin: { components: { Field: '@/components/EventRegistrationsPanel#default' } } },
          {
            name: 'registration',
            label: { en: 'Sign-up form', ru: 'Форма регистрации' },
            type: 'json',
            validate: (value: unknown, { data }: { data?: { recurrence?: unknown } }) => validateRegistrationField(value, data?.recurrence),
            // A page opened before Teams, Check-in and Messages could be turned on says nothing about them: they stay as they are.
            hooks: { beforeChange: [({ value, previousValue }) => value == null ? null
              : normalizeRegistrationSettings(value.tools === undefined ? { ...value, tools: eventTools({ registration: previousValue }) } : value)] },
            admin: { components: { Field: '@/components/RegistrationSettingsField#default' } },
          },
          {
            name: 'zeffyUrl',
            label: { en: 'Zeffy sign-up and payment form', ru: 'Форма регистрации и оплаты Zeffy' },
            type: 'text',
            maxLength: 500,
            validate: (value: unknown) => !value || Boolean(zeffyForm(value)) || 'Paste a link to a Zeffy form (https://www.zeffy.com/…) or its embed code.',
            // Payload runs this before validate: tidy a good link, but leave a bad one for validate to refuse.
            hooks: { beforeChange: [({ value }) => zeffyForm(value)?.url ?? (value ? value : null)] },
            // Shown inside the sign-up settings when "A Zeffy form" is chosen.
            admin: { hidden: true },
          },
          // Which Zeffy campaign the form belongs to, so its orders land on this event.
          { name: 'zeffyCampaignId', type: 'text', index: true, maxLength: 100, admin: { hidden: true } },
          // Zeffy ticket types paid another way (cash, check, Zelle); those orders wait for a manager to tick Paid.
          {
            name: 'zeffyCashRateIds', type: 'json', admin: { hidden: true },
            validate: (value: unknown) => value == null || (Array.isArray(value) && value.length <= 100 && value.every(item => typeof item === 'string' && item.length <= 100)) || 'Invalid cash ticket types.',
          },
          ],
        },
        {
          label: { en: 'Organizers', ru: 'Организаторы' },
          description: {
            en: 'People who run this event. Organizers change it and see its sign-ups; “Sign-ups only” see and manage the sign-ups. Administrators and people with “All sign-ups” see every event’s sign-ups.',
            ru: 'Кто проводит это событие. Организаторы меняют его и видят регистрации; «Только регистрации» — видят и ведут регистрации. Администраторы и те, у кого есть «Все регистрации», видят регистрации всех событий.',
          },
          fields: [
          {
            name: 'organizers',
            label: { en: 'Organizers', ru: 'Организаторы' },
            labels: { singular: { en: 'Organizer', ru: 'Организатор' }, plural: { en: 'Organizers', ru: 'Организаторы' } },
            type: 'array',
            maxRows: 30,
            access: { update: canChooseOrganizers },
            admin: { initCollapsed: false },
            fields: [{
              type: 'row',
              fields: [
                {
                  name: 'person', label: { en: 'Person', ru: 'Человек' }, type: 'relationship', relationTo: 'people', required: true,
                  filterOptions: ({ data }) => data?.community ? { community: { equals: typeof data.community === 'object' ? data.community.id : data.community } } : true,
                  admin: { width: '60%' },
                },
                {
                  name: 'role', label: { en: 'Can', ru: 'Может' }, type: 'select', required: true, defaultValue: 'organizer',
                  options: [
                    { label: { en: 'Change the event and see sign-ups', ru: 'Менять событие и видеть регистрации' }, value: 'organizer' },
                    { label: { en: 'Sign-ups only', ru: 'Только регистрации' }, value: 'signups' },
                  ],
                  admin: { width: '40%' },
                },
              ],
            }],
          },
          ],
        },
        {
          label: { en: 'Files', ru: 'Файлы' },
          description: { en: 'Brochures, lesson material or private paperwork. Choose who can download each file.', ru: 'Буклеты, материалы занятий или личные документы. Выберите, кто может скачать каждый файл.' },
          fields: [
            { name: 'filesPanel', type: 'ui', admin: { components: { Field: '@/components/EventFilesPanel#default' } } },
          ],
        },
        {
          label: { en: 'Reminders & more', ru: 'Напоминания и другое' },
          fields: [
          {
            name: 'defaultReminderMinutes',
            label: { en: 'Reminder in members’ calendars', ru: 'Напоминание в календаре' },
            type: 'number', min: 0, max: 40320,
            defaultValue: async ({ req }) => churchDefault(req, church => church.calendarDefaultReminderMinutes ?? null, null),
            admin: { components: { Field: '@/components/ReminderField#default' } },
          },
          { name: 'url', label: { en: 'Registration or event website (optional)', ru: 'Сайт события или регистрации (необязательно)' }, type: 'text',
            admin: { description: { en: 'An external website for registration or more information. Use a complete https:// address, or leave blank. The church event details page is created automatically.', ru: 'Внешний сайт для регистрации или подробностей. Укажите полный адрес https:// или оставьте пустым. Страница события создаётся автоматически.' } } },
          { name: 'rsvpEnabled', label: { en: 'Let members RSVP', ru: 'Члены церкви могут ответить, придут ли' }, type: 'checkbox', defaultValue: true },
          ],
        },
      ],
    },
  ],
}
