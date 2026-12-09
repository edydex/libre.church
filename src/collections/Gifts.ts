import type { Access, CollectionConfig, Where } from 'payload'
import { manageAsAdministrator, updateRelationAsSystemAdmin } from '@/access'
import { centsText } from '@/lib/stripe'

// Real gifts are financial records (Stripe keeps the originals); only test-mode gifts can be deleted.
const deleteTestGifts: Access = async args => {
  const allowed = await manageAsAdministrator(args)
  if (allowed === false) return false
  const testOnly: Where = { mode: { equals: 'test' } }
  return allowed === true ? testOnly : { and: [allowed, testOnly] }
}

// Gifts made online through Stripe: one row per payment (a monthly gift adds a row each month).
// Written only by the server from Stripe's signed webhooks; only owners and administrators read them.
export const Gifts: CollectionConfig = {
  slug: 'gifts',
  labels: { singular: { en: 'Gift', ru: 'Пожертвование' }, plural: { en: 'Gifts', ru: 'Пожертвования' } },
  admin: {
    useAsTitle: 'donorName',
    group: 'Giving',
    defaultColumns: ['paidAt', 'donorName', 'amount', 'frequency', 'fund', 'status', 'mode'],
    description: { en: 'Online gifts through Stripe. Refunds and failed bank payments update here automatically. Test-mode gifts can be deleted.',
      ru: 'Пожертвования онлайн через Stripe. Возвраты и неудавшиеся банковские платежи обновляются автоматически. Тестовые пожертвования можно удалить.' },
    hideAPIURL: true,
  },
  access: { read: manageAsAdministrator, create: () => false, update: () => false, delete: deleteTestGifts },
  fields: [
    { name: 'community', type: 'relationship', relationTo: 'communities', index: true, access: { update: updateRelationAsSystemAdmin }, admin: { hidden: true } },
    { name: 'donorName', label: { en: 'Name', ru: 'Имя' }, type: 'text' },
    { name: 'email', label: { en: 'Email', ru: 'Эл. почта' }, type: 'email', index: true },
    { name: 'amount', label: { en: 'Amount', ru: 'Сумма' }, type: 'text', virtual: true, admin: { readOnly: true },
      hooks: { afterRead: [({ siblingData }) => centsText(Number(siblingData?.amountCents) || 0, siblingData?.currency || 'USD')] } },
    { name: 'amountCents', label: { en: 'Amount (cents)', ru: 'Сумма (центы)' }, type: 'number', required: true, min: 0, admin: { hidden: true } },
    { name: 'currency', type: 'text', defaultValue: 'USD' },
    { name: 'frequency', label: { en: 'How often', ru: 'Как часто' }, type: 'select', required: true, defaultValue: 'one-time',
      options: [{ label: { en: 'One time', ru: 'Однократно' }, value: 'one-time' }, { label: { en: 'Monthly', ru: 'Ежемесячно' }, value: 'monthly' }] },
    { name: 'fund', label: { en: 'Fund', ru: 'Фонд' }, type: 'text' },
    { name: 'status', label: { en: 'Status', ru: 'Статус' }, type: 'select', required: true, defaultValue: 'pending', index: true,
      options: [{ label: { en: 'Waiting for the bank', ru: 'Ожидает банк' }, value: 'pending' }, { label: { en: 'Paid', ru: 'Оплачено' }, value: 'paid' },
        { label: { en: 'Failed', ru: 'Не прошло' }, value: 'failed' }, { label: { en: 'Refunded', ru: 'Возвращено' }, value: 'refunded' }] },
    { name: 'mode', label: { en: 'Stripe mode', ru: 'Режим Stripe' }, type: 'text', admin: { description: 'test or live' } },
    { name: 'paidAt', label: { en: 'Paid', ru: 'Оплачено' }, type: 'date', index: true },
    { name: 'stripeCheckoutId', type: 'text', unique: true, index: true, admin: { hidden: true } },
    { name: 'stripePaymentIntentId', type: 'text', index: true, admin: { hidden: true } },
    { name: 'stripeInvoiceId', type: 'text', unique: true, index: true, admin: { hidden: true } },
    { name: 'stripeSubscriptionId', type: 'text', index: true, admin: { hidden: true } },
    { name: 'stripeCustomerId', type: 'text', admin: { hidden: true } },
  ],
}
