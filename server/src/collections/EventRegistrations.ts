import type { CollectionConfig } from 'payload'
import { canSeeSignups, updateRelationAsSystemAdmin } from '@/access'
import { REGISTRATION_STATUSES } from '@/lib/eventRegistration'

// Sign-ups from public event pages. Visitors never use this collection's API:
// they submit through /api/community/calendar/events/:id/registration, which
// validates against the event's form and enforces capacity. People who see an
// event's sign-ups can read, mark paid, change status or delete them.
export const EventRegistrations: CollectionConfig = {
  slug: 'event-registrations',
  labels: { singular: { en: 'Event sign-up', ru: 'Регистрация' }, plural: { en: 'Event sign-ups', ru: 'Регистрации' } },
  admin: {
    useAsTitle: 'name',
    group: 'Community',
    description: 'People who signed up on an event page. Mark payments here or from the event’s Sign-ups panel.',
    defaultColumns: ['name', 'event', 'status', 'partySize', 'paid', 'createdAt'],
    listSearchableFields: ['name', 'email', 'phone'],
    hideAPIURL: true,
  },
  access: {
    // "All sign-ups", or the event's own organizers (either role).
    read: canSeeSignups,
    create: () => false,
    update: canSeeSignups,
    delete: canSeeSignups,
  },
  defaultSort: ['-createdAt'],
  fields: [
    {
      name: 'community',
      type: 'relationship',
      relationTo: 'communities',
      required: true,
      index: true,
      access: { update: updateRelationAsSystemAdmin },
    },
    {
      name: 'event',
      type: 'relationship',
      relationTo: 'events',
      required: true,
      index: true,
      access: { update: updateRelationAsSystemAdmin },
    },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'confirmed',
      index: true,
      options: REGISTRATION_STATUSES.map(value => ({
        value,
        label: { confirmed: { en: 'Confirmed', ru: 'Подтверждена' }, waitlisted: { en: 'Waitlist', ru: 'Лист ожидания' }, cancelled: { en: 'Cancelled', ru: 'Отменена' } }[value],
      })),
    },
    { name: 'name', type: 'text', required: true },
    // Everyone who signs up gives an email; only someone an organizer adds by hand may have none.
    { name: 'email', type: 'email', index: true },
    { name: 'phone', type: 'text' },
    { name: 'partySize', label: { en: 'People', ru: 'Человек' }, type: 'number', required: true, min: 1, defaultValue: 1 },
    { name: 'answers', type: 'json', admin: { readOnly: true } },
    // Answers to the questions asked for each person, one entry per person in order.
    { name: 'people', type: 'json', admin: { readOnly: true } },
    { name: 'amountDueCents', label: { en: 'Amount due (cents)', ru: 'К оплате (центы)' }, type: 'number', min: 0, admin: { readOnly: true } },
    { name: 'paid', type: 'checkbox', defaultValue: false },
    { name: 'paidNote', label: { en: 'Payment note', ru: 'Заметка об оплате' }, type: 'text', admin: { description: 'For example: Zelle on Nov 20, or cash at the door.' } },
    // Set for sign-ups that came from a Zeffy order; Zeffy updates find the row again by it.
    { name: 'zeffyPaymentId', label: { en: 'Zeffy order', ru: 'Заказ Zeffy' }, type: 'text', unique: true, index: true,
      admin: { readOnly: true, position: 'sidebar' }, access: { create: () => false, update: () => false } },
    // Paid online through Stripe Checkout (the session, then the payment it made).
    { name: 'stripeCheckoutId', type: 'text', index: true, admin: { hidden: true }, access: { create: () => false, update: () => false } },
    { name: 'stripePaymentIntentId', label: { en: 'Stripe payment', ru: 'Платёж Stripe' }, type: 'text', unique: true, index: true,
      admin: { readOnly: true, position: 'sidebar', condition: data => Boolean(data?.stripePaymentIntentId) }, access: { create: () => false, update: () => false } },
    { name: 'user', label: { en: 'Signed-in member', ru: 'Участник' }, type: 'relationship', relationTo: 'users', index: true, admin: { readOnly: true } },
    { name: 'language', type: 'text', admin: { readOnly: true } },
    { name: 'manageTokenHash', type: 'text', index: true, unique: true, hidden: true },
    { name: 'confirmationSentAt', type: 'date', admin: { readOnly: true } },
    { name: 'cancelledAt', type: 'date', admin: { readOnly: true } },
  ],
}
