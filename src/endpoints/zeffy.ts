import { headersWithCors, type Endpoint, type PayloadRequest } from 'payload'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { communityRequestAccess } from '@/lib/communityMemberRequest'
import { publicUrl } from '@/lib/publicConfig'
import { openSecret, sealSecret, secretHint } from '@/lib/secretBox'
import {
  isZeffyNote, registrationFromPayment, verifyZeffySignature, zeffyApi, ZeffyApiError, ZEFFY_API_KEY_PURPOSE, ZEFFY_NOTES,
  ZEFFY_WEBHOOK_SECRET_PURPOSE, type ZeffyCampaign, type ZeffyPayment,
} from '@/lib/zeffy'
import { suggestedCashRateIds } from '@/lib/zeffyRates'
import { zeffyForm } from '../../packages/calendar-core/index.js'

type Options = { fetch?: typeof fetch; now?: () => number }
const MAX_WEBHOOK_BODY = 1024 * 1024
const WEBHOOK_PATH = '/api/community/zeffy/webhook'

function json(req: PayloadRequest, body: unknown, status = 200) {
  const headers = headersWithCors({ req, headers: new Headers({ 'Cache-Control': 'private, no-store', Vary: 'Authorization, Cookie',
    'X-Content-Type-Options': 'nosniff' }) })
  return Response.json(body, { status, headers })
}

async function church(req: PayloadRequest) {
  const id = await getConfiguredCommunityId(req.payload)
  if (!id) throw new ZeffyApiError(503, 'Church settings are unavailable.')
  const doc = await req.payload.findByID({ collection: 'communities', id, depth: 0, overrideAccess: true, showHiddenFields: true, req }) as Record<string, any>
  return { id, doc }
}

/** Church owners and admins (and the server's system admin) manage the Zeffy connection; leaders only pick forms. */
async function allowed(req: PayloadRequest, communityId: number, level: 'admin' | 'manager') {
  const access = await communityRequestAccess(req.payload, req.headers, communityId)
  if (!access.user) return json(req, { error: 'Sign in as a church manager.' }, 401)
  if (access.user.systemRole === 'system-admin') return null
  if (!access.can('events')) return json(req, { error: 'Only people who manage events can do this.' }, 403)
  if (level === 'manager') return null
  const membership = (await req.payload.find({ collection: 'memberships', depth: 0, limit: 1, overrideAccess: true, req,
    where: { and: [{ user: { equals: access.user.id } }, { community: { equals: communityId } }] } })).docs[0] as Record<string, any> | undefined
  return ['owner', 'admin'].includes(String(membership?.role)) ? null : json(req, { error: 'Only the church owner or an admin can connect Zeffy.' }, 403)
}

function failure(req: PayloadRequest, error: unknown, what: string) {
  // A key Zeffy refuses is the church's to fix (400); Zeffy being slow or down is temporary (503).
  if (error instanceof ZeffyApiError) return json(req, { error: error.message }, error.status === 401 ? 400 : [400, 404, 409].includes(error.status) ? error.status : 503)
  req.payload.logger.error({ err: error }, what)
  return json(req, { error: 'Something went wrong. Please try again.' }, 500)
}

function connection(doc: Record<string, any>) {
  const apiKey = openSecret(doc.zeffyApiKey, ZEFFY_API_KEY_PURPOSE)
  const webhookSecret = openSecret(doc.zeffyWebhookSecret, ZEFFY_WEBHOOK_SECRET_PURPOSE)
  return {
    apiKey, webhookSecret,
    body: {
      webhookUrl: `${publicUrl}${WEBHOOK_PATH}`,
      apiKey: secretHint(apiKey), webhookSecret: secretHint(webhookSecret),
      // A stored value that no longer opens (PAYLOAD_SECRET changed) has to be pasted again.
      needsApiKeyAgain: Boolean(doc.zeffyApiKey && !apiKey), needsWebhookSecretAgain: Boolean(doc.zeffyWebhookSecret && !webhookSecret),
      lastEventAt: doc.zeffyLastEventAt || null, lastError: doc.zeffyLastError || null,
    },
  }
}

async function readJson(req: PayloadRequest, limit = 16 * 1024) {
  const raw = await req.text?.()
  if (!raw || raw.length > limit) throw new ZeffyApiError(400, 'The request is empty or too large.')
  try { return JSON.parse(raw) as Record<string, unknown> } catch { throw new ZeffyApiError(400, 'The request could not be read.') }
}

const campaignSummary = (campaign: ZeffyCampaign) => ({
  id: campaign.id, title: String(campaign.title || 'Untitled Zeffy form').slice(0, 200), url: zeffyForm(campaign.url)?.url ?? null,
  type: campaign.type ?? null, archived: Boolean(campaign.is_archived || campaign.deleted_at),
})

export async function zeffyConnectionResponse(req: PayloadRequest, options: Options = {}) {
  try {
    const { id, doc } = await church(req)
    const denied = await allowed(req, id, 'admin')
    if (denied) return denied
    if (req.method === 'GET') return json(req, connection(doc).body)
    if (req.method === 'DELETE') {
      await req.payload.update({ collection: 'communities', id, overrideAccess: true, req,
        data: { zeffyApiKey: null, zeffyWebhookSecret: null, zeffyLastError: null } as any })
      return json(req, connection({}).body)
    }
    const body = await readJson(req)
    const data: Record<string, unknown> = {}
    if ('apiKey' in body) {
      const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : ''
      if (apiKey && !/^\S{16,1000}$/.test(apiKey)) throw new ZeffyApiError(400, 'That does not look like a Zeffy API key.')
      // Check the key before keeping it, so a typo shows up here and not on the next order.
      if (apiKey) {
        try { await zeffyApi(apiKey, '/campaigns?limit=1', options.fetch) } catch (error) {
          if (error instanceof ZeffyApiError && error.status === 401) throw new ZeffyApiError(400, 'Zeffy refused this API key. Copy it again from Zeffy → Settings → Integrations.')
          throw error
        }
      }
      data.zeffyApiKey = apiKey ? sealSecret(apiKey, ZEFFY_API_KEY_PURPOSE) : null
    }
    if ('webhookSecret' in body) {
      const secret = typeof body.webhookSecret === 'string' ? body.webhookSecret.trim() : ''
      if (secret && !/^whsec_\S{8,500}$/.test(secret)) throw new ZeffyApiError(400, 'The signing secret starts with whsec_. Copy it from Zeffy → Settings → Integrations → Webhook.')
      data.zeffyWebhookSecret = secret ? sealSecret(secret, ZEFFY_WEBHOOK_SECRET_PURPOSE) : null
    }
    if (!Object.keys(data).length) throw new ZeffyApiError(400, 'Paste the API key or the signing secret.')
    data.zeffyLastError = null
    const updated = await req.payload.update({ collection: 'communities', id, overrideAccess: true, showHiddenFields: true, req, data: data as any }) as Record<string, any>
    return json(req, connection(updated).body)
  } catch (error) { return failure(req, error, 'Zeffy connection failed') }
}

async function apiKeyFor(req: PayloadRequest) {
  const { id, doc } = await church(req)
  const denied = await allowed(req, id, 'manager')
  const apiKey = openSecret(doc.zeffyApiKey, ZEFFY_API_KEY_PURPOSE)
  return { denied, apiKey }
}

type ZeffyList<T> = { data?: T[]; has_more?: boolean; next_cursor?: string | null }

/** Every page of a Zeffy list, up to a limit, following Zeffy's cursor. */
async function zeffyListAll<T extends { id: string }>(apiKey: string, path: string, maxPages: number, fetchImpl?: typeof fetch) {
  const items: T[] = []
  let after = ''
  for (let page = 0; page < maxPages; page++) {
    const join = path.includes('?') ? '&' : '?'
    const result = await zeffyApi<ZeffyList<T>>(apiKey, `${path}${join}limit=100${after ? `&starting_after=${encodeURIComponent(after)}` : ''}`, fetchImpl)
    const batch = Array.isArray(result.data) ? result.data : []
    items.push(...batch)
    if (!result.has_more || !batch.length) return { items, complete: true }
    after = result.next_cursor || batch.at(-1)!.id
  }
  return { items, complete: false }
}

/** The church's Zeffy forms, newest first, for choosing one on an event. */
export async function zeffyCampaignsResponse(req: PayloadRequest, options: Options = {}) {
  try {
    const { denied, apiKey } = await apiKeyFor(req)
    if (denied) return denied
    if (!apiKey) return json(req, { connected: false, campaigns: [] })
    const { items: campaigns } = await zeffyListAll<ZeffyCampaign>(apiKey, '/campaigns', 5, options.fetch)
    return json(req, { connected: true, campaigns: campaigns.sort((a, b) => Number(b.created || 0) - Number(a.created || 0)).map(campaignSummary) })
  } catch (error) { return failure(req, error, 'Zeffy campaigns failed') }
}

/** One form's ticket types, to choose which ones are paid outside Zeffy (cash, check, Zelle). */
export async function zeffyCampaignResponse(req: PayloadRequest, options: Options = {}) {
  try {
    const { denied, apiKey } = await apiKeyFor(req)
    if (denied) return denied
    if (!apiKey) return json(req, { error: 'Connect Zeffy in Church settings first.' }, 409)
    const campaignId = String(req.routeParams?.id || '')
    if (!/^[A-Za-z0-9-]{1,100}$/.test(campaignId)) return json(req, { error: 'Choose a valid Zeffy form.' }, 404)
    const campaign = await zeffyApi<ZeffyCampaign>(apiKey, `/campaigns/${encodeURIComponent(campaignId)}`, options.fetch)
    return json(req, { ...campaignSummary(campaign), rates: (campaign.rates || []).map(rate => ({
      id: rate.id, title: String(rate.title || 'Ticket').slice(0, 200), amount: Number(rate.amount) || 0,
      currency: String(rate.currency || campaign.currency || 'usd').toUpperCase(), addOn: Boolean(rate.is_add_on) })) })
  } catch (error) { return failure(req, error, 'Zeffy campaign failed') }
}

async function noteError(req: PayloadRequest, communityId: number, message: string | null) {
  await req.payload.update({ collection: 'communities', id: communityId, overrideAccess: true, req,
    data: { zeffyLastError: message, ...(message ? {} : { zeffyLastEventAt: new Date().toISOString() }) } as any })
}

/** The event this Zeffy form belongs to. A pasted link is matched once, then remembered by campaign id. */
async function eventForCampaign(req: PayloadRequest, communityId: number, campaignId: string, campaign: ZeffyCampaign | null) {
  const found = await req.payload.find({ collection: 'events', depth: 0, limit: 1, overrideAccess: true, req,
    where: { and: [{ community: { equals: communityId } }, { zeffyCampaignId: { equals: campaignId } }] } })
  if (found.docs[0]) return found.docs[0] as Record<string, any>
  const slug = zeffyForm(campaign?.url)?.slug
  if (!slug) return null
  const candidates = await req.payload.find({ collection: 'events', depth: 0, limit: 20, overrideAccess: true, req,
    where: { and: [{ community: { equals: communityId } }, { zeffyUrl: { contains: slug } }] } })
  const event = candidates.docs.find(doc => zeffyForm((doc as any).zeffyUrl)?.slug === slug && !(doc as any).zeffyCampaignId) as Record<string, any> | undefined
  if (!event) return null
  await req.payload.update({ collection: 'events', id: event.id, overrideAccess: true, req, data: { zeffyCampaignId: campaignId } as any })
  return { ...event, zeffyCampaignId: campaignId }
}

async function cancelOrder(req: PayloadRequest, paymentId: string) {
  const row = (await req.payload.find({ collection: 'event-registrations', depth: 0, limit: 1, overrideAccess: true, req,
    where: { zeffyPaymentId: { equals: paymentId } } })).docs[0] as Record<string, any> | undefined
  if (!row) return
  await req.payload.update({ collection: 'event-registrations', id: row.id, overrideAccess: true, req,
    data: { status: 'cancelled', cancelledAt: row.cancelledAt || new Date().toISOString(), ...(isZeffyNote(row.paidNote) ? { paidNote: ZEFFY_NOTES.deleted } : {}) } as any })
}

async function saveOrder(req: PayloadRequest, communityId: number, payment: ZeffyPayment, event: Record<string, any>, campaign: ZeffyCampaign | null) {
  const mapped = registrationFromPayment(payment, {
    // Until someone saves a choice for the event, free "cash / check / Zelle" types count as paid another way.
    cashRateIds: Array.isArray(event.zeffyCashRateIds) ? event.zeffyCashRateIds : suggestedCashRateIds(campaign?.rates),
    addOnRateIds: (campaign?.rates || []).filter(rate => rate.is_add_on).map(rate => rate.id),
  })
  if (!mapped) return 'skipped'
  const find = async () => (await req.payload.find({ collection: 'event-registrations', depth: 0, limit: 1, overrideAccess: true, req,
    where: { zeffyPaymentId: { equals: payment.id } } })).docs[0] as Record<string, any> | undefined
  const fields = { name: mapped.name, email: mapped.email, phone: mapped.phone, partySize: mapped.partySize, answers: mapped.answers,
    amountDueCents: mapped.amountDueCents }
  const update = async (row: Record<string, any>) => {
    // Zeffy never takes back a payment a manager marked (only a full refund or failed charge does),
    // and never overwrites a note they typed.
    await req.payload.update({ collection: 'event-registrations', id: row.id, overrideAccess: true, req, data: {
      ...fields, paid: mapped.cancelled ? false : Boolean(row.paid) || mapped.paid,
      ...(mapped.cancelled ? { status: 'cancelled', cancelledAt: row.cancelledAt || new Date().toISOString() } : {}),
      ...(isZeffyNote(row.paidNote) && !(row.paid && !mapped.paid && !mapped.cancelled) ? { paidNote: mapped.note } : {}),
    } as any })
    return 'updated'
  }
  const existing = await find()
  if (existing) return update(existing)
  if (mapped.cancelled) return 'skipped'
  try {
    await req.payload.create({ collection: 'event-registrations', overrideAccess: true, req, data: {
      ...fields, community: communityId, event: event.id, status: 'confirmed', paid: mapped.paid, paidNote: mapped.note,
      zeffyPaymentId: payment.id, language: null,
    } as any })
    return 'created'
  } catch (error) {
    // Zeffy can send "created" and "completed" for one order at the same moment; the second one updates.
    const row = await find()
    if (row) return update(row)
    throw error
  }
}

/**
 * Zeffy calls this for each payment event. Every delivery is signed with the church's
 * signing secret; the current state is then read back from the Zeffy API, so retries
 * and out-of-order deliveries all end in the same result.
 */
export async function zeffyWebhookResponse(req: PayloadRequest, options: Options = {}) {
  let communityId: number | null = null
  try {
    const { id, doc } = await church(req)
    communityId = id
    const raw = await req.text?.() ?? ''
    if (!raw || raw.length > MAX_WEBHOOK_BODY) return json(req, { error: 'Empty or oversized notification.' }, 400)
    const { apiKey, webhookSecret } = connection(doc)
    if (!webhookSecret) return json(req, { error: 'Zeffy is not connected on this server yet.' }, 503)
    if (!verifyZeffySignature(raw, req.headers.get('zeffy-signature'), webhookSecret, (options.now?.() ?? Date.now()) / 1000)) {
      return json(req, { error: 'Invalid signature.' }, 400)
    }
    let notice: { type?: unknown; data?: Record<string, any> }
    try { notice = JSON.parse(raw) } catch { return json(req, { error: 'Unreadable notification.' }, 400) }
    const type = String(notice.type || '')
    const paymentId = String(notice.data?.id || '')
    if (!type.startsWith('payment.')) return json(req, { ok: true, ignored: 'Not a payment.' })
    if (!/^[A-Za-z0-9-]{1,100}$/.test(paymentId)) return json(req, { error: 'Missing payment id.' }, 400)
    if (type === 'payment.deleted') {
      await cancelOrder(req, paymentId)
      await noteError(req, id, null)
      return json(req, { ok: true })
    }
    if (!apiKey) {
      await noteError(req, id, 'A Zeffy order arrived, but no API key is saved. Paste the API key in Church settings → Zeffy.')
      // Zeffy keeps retrying for three days, so pasting the key soon still brings the order in.
      return json(req, { error: 'No Zeffy API key saved.' }, 503)
    }
    let payment: ZeffyPayment
    try { payment = await zeffyApi<ZeffyPayment>(apiKey, `/payments/${encodeURIComponent(paymentId)}`, options.fetch) } catch (error) {
      if (error instanceof ZeffyApiError && error.status === 404) { await cancelOrder(req, paymentId); return json(req, { ok: true }) }
      throw error
    }
    const campaignId = String(payment.campaign_id || '')
    if (!campaignId) return json(req, { ok: true, ignored: 'Not tied to a Zeffy form.' })
    let campaign: ZeffyCampaign | null = null
    try { campaign = await zeffyApi<ZeffyCampaign>(apiKey, `/campaigns/${encodeURIComponent(campaignId)}`, options.fetch) } catch (error) {
      if (!(error instanceof ZeffyApiError) || error.status !== 404) throw error
    }
    const event = await eventForCampaign(req, id, campaignId, campaign)
    if (!event) {
      await noteError(req, id, null)
      return json(req, { ok: true, ignored: 'No event uses this Zeffy form.' })
    }
    const result = await saveOrder(req, id, payment, event, campaign)
    await noteError(req, id, result === 'skipped' && !payment.buyer?.email ? 'A Zeffy order had no buyer email and was not added.' : null)
    return json(req, { ok: true, result })
  } catch (error) {
    if (error instanceof ZeffyApiError) {
      if (communityId) await noteError(req, communityId, error.message).catch(() => undefined)
      // Not our fault and not permanent: a non-2xx answer makes Zeffy try again later.
      return json(req, { error: error.message }, 503)
    }
    req.payload.logger.error({ err: error }, 'Zeffy notification failed')
    return json(req, { error: 'Could not save the Zeffy order yet.' }, 500)
  }
}

/**
 * Bring in an event's Zeffy orders by asking Zeffy for them, for orders placed before Zeffy was
 * connected or notifications that never arrived. Safe to repeat: each order is matched by its
 * Zeffy id, exactly as the webhook does, so nothing is added twice.
 */
export async function zeffyImportResponse(req: PayloadRequest, options: Options = {}) {
  try {
    const { denied, apiKey } = await apiKeyFor(req)
    if (denied) return denied
    if (!apiKey) return json(req, { error: 'Connect Zeffy in Church settings first.' }, 409)
    const communityId = (await church(req)).id
    const eventId = Number(req.routeParams?.id)
    const event = Number.isSafeInteger(eventId) && eventId > 0
      ? await req.payload.findByID({ collection: 'events', id: eventId, depth: 0, overrideAccess: true, showHiddenFields: true, req, disableErrors: true }) as Record<string, any> | null
      : null
    const eventCommunity = event && (typeof event.community === 'object' ? event.community?.id : event.community)
    if (!event || Number(eventCommunity) !== communityId) return json(req, { error: 'Event not found.' }, 404)
    const form = zeffyForm(event.zeffyUrl)
    if (!form) return json(req, { error: 'Save a Zeffy form on this event first.' }, 400)

    // The event remembers its form once an order arrives; before that, find it by its link.
    let campaignId = String(event.zeffyCampaignId || '')
    if (!campaignId) {
      const { items } = await zeffyListAll<ZeffyCampaign>(apiKey, '/campaigns', 5, options.fetch)
      campaignId = items.find(campaign => zeffyForm(campaign.url)?.slug === form.slug)?.id || ''
      if (!campaignId) return json(req, { error: 'This Zeffy link is not one of the church’s Zeffy forms. Check the link, or connect the Zeffy account that owns it.' }, 404)
      await req.payload.update({ collection: 'events', id: event.id, overrideAccess: true, req, data: { zeffyCampaignId: campaignId } as any })
      event.zeffyCampaignId = campaignId
    }
    let campaign: ZeffyCampaign | null = null
    try { campaign = await zeffyApi<ZeffyCampaign>(apiKey, `/campaigns/${encodeURIComponent(campaignId)}`, options.fetch) } catch (error) {
      if (!(error instanceof ZeffyApiError) || error.status !== 404) throw error
    }
    const { items: payments, complete } = await zeffyListAll<ZeffyPayment>(apiKey, `/payments?campaign=${encodeURIComponent(campaignId)}`, 50, options.fetch)
    const counts = { created: 0, updated: 0, skipped: 0 }
    for (const listed of payments) {
      if (String(listed.campaign_id || campaignId) !== campaignId) continue
      // The list normally carries the whole order; read it again only if the tickets are missing.
      const payment = Array.isArray(listed.items) ? listed
        : await zeffyApi<ZeffyPayment>(apiKey, `/payments/${encodeURIComponent(listed.id)}`, options.fetch)
      counts[await saveOrder(req, communityId, payment, event, campaign) as keyof typeof counts] += 1
    }
    return json(req, { ok: true, ...counts, total: payments.length, complete })
  } catch (error) { return failure(req, error, 'Zeffy order import failed') }
}

export const zeffyEndpoints: Endpoint[] = [
  ...(['get', 'put', 'delete'] as const).map(method => ({ path: '/community/zeffy/connection', method, handler: (req: PayloadRequest) => zeffyConnectionResponse(req) })),
  { path: '/community/zeffy/campaigns', method: 'get', handler: req => zeffyCampaignsResponse(req) },
  { path: '/community/zeffy/campaigns/:id', method: 'get', handler: req => zeffyCampaignResponse(req) },
  { path: '/community/zeffy/webhook', method: 'post', handler: req => zeffyWebhookResponse(req) },
  { path: '/community/zeffy/events/:id/import', method: 'post', handler: req => zeffyImportResponse(req) },
]
