import { createHmac, timingSafeEqual } from 'node:crypto'
import { formatMoney, type RegistrationAnswer } from './eventRegistration'

// Zeffy (zeffy.com) takes the church's card payments inside its own form. We never
// see card details: Zeffy sends a signed notification for each order, and we copy
// who bought which tickets into the event's Sign-ups list.

export const ZEFFY_API_BASE = 'https://api.zeffy.com/api/v1'
export const ZEFFY_API_KEY_PURPOSE = 'zeffy-api-key'
export const ZEFFY_WEBHOOK_SECRET_PURPOSE = 'zeffy-webhook-secret'
const SIGNATURE_TOLERANCE_SECONDS = 5 * 60

/** Checks Zeffy-Signature ("t=…,v1=…") against the exact bytes Zeffy sent. */
export function verifyZeffySignature(rawBody: string, header: string | null | undefined, secret: string, nowSeconds = Date.now() / 1000) {
  if (!header || !secret) return false
  let timestamp = ''
  const signatures: string[] = []
  for (const part of header.split(',')) {
    const [name, value = ''] = part.trim().split('=', 2)
    if (name === 't') timestamp = value
    if (name === 'v1' && /^[0-9a-f]{64}$/i.test(value)) signatures.push(value.toLowerCase())
  }
  const seconds = Number(timestamp)
  if (!/^\d{1,12}$/.test(timestamp) || !Number.isFinite(seconds) || Math.abs(nowSeconds - seconds) > SIGNATURE_TOLERANCE_SECONDS) return false
  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest()
  return signatures.some(signature => timingSafeEqual(expected, Buffer.from(signature, 'hex')))
}

export class ZeffyApiError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

export async function zeffyApi<T>(apiKey: string, path: string, fetchImpl: typeof fetch = fetch): Promise<T> {
  let response: Response
  try {
    response = await fetchImpl(`${ZEFFY_API_BASE}${path}`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000),
    })
  } catch { throw new ZeffyApiError(503, 'Zeffy could not be reached. Try again in a minute.') }
  if (response.status === 401) throw new ZeffyApiError(401, 'Zeffy refused the API key. Create a new key in Zeffy and paste it again.')
  if (response.status === 404) throw new ZeffyApiError(404, 'Zeffy has no such record.')
  if (response.status === 429) throw new ZeffyApiError(429, 'Zeffy asked us to slow down. Try again in a minute.')
  if (!response.ok) throw new ZeffyApiError(503, 'Zeffy is not answering right now. Try again in a minute.')
  return await response.json() as T
}

export type ZeffyAnswer = { question?: string; type?: string; answer?: string | string[] | boolean | null }
export type ZeffyItem = { id?: string; type?: string; amount?: number; rate_id?: string | null; rate_title?: string | null;
  parent_rate_title?: string | null; questions?: ZeffyAnswer[] | null }
export type ZeffyPayment = {
  id: string; object?: string; created?: number; amount?: number; currency?: string; status?: string; type?: string
  refund_status?: string; refunds?: { amount?: number; status?: string }[] | null; description?: string | null
  payment_method?: { type?: string; brand?: string; last4?: string } | null
  buyer?: { email?: string | null; first_name?: string | null; last_name?: string | null; is_corporate?: boolean; company_name?: string | null } | null
  campaign_id?: string | null; buyer_questions?: ZeffyAnswer[] | null; items?: ZeffyItem[] | null; occurrence_id?: string | null
}
export type ZeffyRate = { id: string; title?: string | null; amount?: number; currency?: string; is_add_on?: boolean; parent_rate_id?: string | null }
export type ZeffyCampaign = { id: string; title?: string; url?: string; type?: string; status?: string; is_archived?: boolean
  deleted_at?: number | null; created?: number; currency?: string; rates?: ZeffyRate[]; occurrences?: { id: string; start?: number; start_date?: number }[] }

/** Payment notes we write ourselves; anything else was typed by a church manager and is kept. */
export const ZEFFY_NOTES = {
  card: 'Paid on Zeffy',
  cash: 'Pays another way (cash, check or Zelle)',
  pending: 'Zeffy payment still processing',
  free: 'No payment needed',
  refunded: 'Refunded on Zeffy',
  failed: 'Zeffy payment failed',
  deleted: 'Order deleted on Zeffy',
} as const
export const isZeffyNote = (note: unknown) => !note || Object.values(ZEFFY_NOTES).includes(String(note) as never)

const clean = (value: unknown, max = 500) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''
const answerValue = (answer: ZeffyAnswer['answer']) => Array.isArray(answer) ? answer.map(item => clean(item, 200)).filter(Boolean).join(', ')
  : typeof answer === 'boolean' ? (answer ? 'Yes' : 'No') : clean(answer)
const answerId = (prefix: string, label: string) => `${prefix}-${label.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'answer'}`
const ticketTitle = (item: ZeffyItem) => clean(item.parent_rate_title && item.rate_title ? `${item.parent_rate_title} – ${item.rate_title}` : item.rate_title || 'Ticket', 120)

export type ZeffyRegistration = {
  name: string; email: string; phone: string | null; partySize: number; answers: RegistrationAnswer[]; amountDueCents: number | null
  /** Card payment went through and no ticket is paid in cash. */
  paid: boolean
  /** Refunded in full or failed: the sign-up no longer counts. */
  cancelled: boolean
  note: string
}

/**
 * One Zeffy order as one sign-up: the buyer, how many people, which tickets and
 * whose names, and whether it is paid. Tickets of a "pay cash" type stay unpaid
 * until a church manager ticks Paid.
 */
export function registrationFromPayment(payment: ZeffyPayment, options: { cashRateIds?: string[]; addOnRateIds?: string[] } = {}): ZeffyRegistration | null {
  const buyer = payment.buyer || {}
  const email = clean(buyer.email, 254).toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null
  const cash = new Set(options.cashRateIds || [])
  const addOns = new Set(options.addOnRateIds || [])
  const items = Array.isArray(payment.items) ? payment.items : []
  const tickets = items.filter(item => item.type === 'ticket')
  const people = tickets.filter(item => !item.rate_id || !addOns.has(item.rate_id))

  const counts = new Map<string, number>()
  for (const item of tickets) counts.set(ticketTitle(item), (counts.get(ticketTitle(item)) || 0) + 1)
  const attendees = people.map(item => {
    const questions = Array.isArray(item.questions) ? item.questions : []
    const name = questions.filter(question => question.type === 'name').map(question => answerValue(question.answer)).find(Boolean) || ''
    const other = questions.filter(question => question.type !== 'name' && answerValue(question.answer))
      .map(question => `${clean(question.question, 120)}: ${answerValue(question.answer)}`)
    return `${name || '—'} (${ticketTitle(item)})${other.length ? `: ${other.join(', ')}` : ''}`
  })
  const currency = clean(payment.currency, 3).toUpperCase() || 'USD'
  const amount = Number.isFinite(payment.amount) ? Math.max(0, Math.round(Number(payment.amount))) : 0
  const refunded = (payment.refunds || []).filter(refund => refund.status !== 'failed').reduce((sum, refund) => sum + Math.max(0, Number(refund.amount) || 0), 0)
  const method = payment.payment_method
  const methodText = method?.type === 'card' ? `card${method.brand ? ` (${clean(method.brand, 20)}${method.last4 ? ` •••• ${clean(method.last4, 4)}` : ''})` : ''}`
    : clean(method?.type, 40)

  const answers: RegistrationAnswer[] = []
  const add = (id: string, label: string, value: string) => { if (value) answers.push({ id, label, type: 'text', value }) }
  add('zeffy-tickets', 'Tickets', [...counts].map(([title, count]) => `${count} × ${title}`).join(', '))
  if (attendees.some(attendee => !attendee.startsWith('—'))) add('zeffy-attendees', 'Attendees', attendees.join('; '))
  for (const question of Array.isArray(payment.buyer_questions) ? payment.buyer_questions : []) {
    const label = clean(question.question, 200)
    if (label) add(answerId('zeffy-question', label), label, answerValue(question.answer))
  }
  add('zeffy-payment', 'Zeffy payment', [amount ? formatMoney(amount, currency) : 'Free', methodText, refunded ? `refunded ${formatMoney(refunded, currency)}` : '']
    .filter(Boolean).join(' · '))

  const cancelled = payment.status === 'failed' || payment.refund_status === 'full'
  const payingCash = tickets.some(item => item.rate_id && cash.has(item.rate_id))
  const paid = !cancelled && !payingCash && payment.status === 'succeeded' && amount > 0
  const note = payment.status === 'failed' ? ZEFFY_NOTES.failed : cancelled ? ZEFFY_NOTES.refunded : payingCash ? ZEFFY_NOTES.cash : payment.status === 'pending' ? ZEFFY_NOTES.pending
    : amount > 0 ? ZEFFY_NOTES.card : ZEFFY_NOTES.free
  const phone = (payment.buyer_questions || []).filter(question => question.type === 'phone').map(question => answerValue(question.answer)).find(Boolean) || null
  const name = clean(`${clean(buyer.first_name, 60)} ${clean(buyer.last_name, 60)}`, 120) || clean(buyer.company_name, 120) || email
  return { name, email, phone: phone ? phone.slice(0, 40) : null, partySize: Math.min(Math.max(1, people.length), 1000), answers,
    amountDueCents: amount > 0 ? amount : null, paid, cancelled, note }
}
