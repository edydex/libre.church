// A stand-in for Stripe: the few parts of its API the church server uses, a card page, signed
// notifications to the church's webhook, and enough of a dashboard to connect the church, see
// payments and refund them. No real money, no real cards, nothing leaves this computer.
import { createHmac, randomBytes } from 'node:crypto'

const letters = length => randomBytes(length * 2).toString('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, length)
const seconds = () => Math.floor(Date.now() / 1000)
export const money = (cents, currency = 'usd') => new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() }).format(cents / 100)

/** Stripe's published fees for US cards and bank payments. */
export const feeOf = payment => payment.method === 'bank' ? Math.min(500, Math.round(payment.amount * 0.008)) : Math.round(payment.amount * 0.029) + 30

/** name[key][0]=value, as Stripe's API receives it, back into objects and lists. */
export function readForm(text) {
  const result = {}
  for (const [name, value] of new URLSearchParams(text)) {
    const path = name.replace(/\]/g, '').split('[')
    let place = result
    path.forEach((key, index) => {
      if (key === '__proto__') return
      if (index === path.length - 1) place[key] = value
      else place = place[key] ??= /^\d+$/.test(path[index + 1]) ? [] : {}
    })
  }
  return result
}

/** Stripe's own test cards: these pay, and each of the others fails in its own way. No other number is taken, so a real card never is. */
const PAYING = ['4242424242424242', '4000056655665556', '5555555555554444', '2223003122003222', '5200828282828210', '5105105105105100', '378282246310005', '371449635398431', '6011111111111117', '6011000990139424', '3056930009020004', '36227206271667', '3566002020360505', '6200000000000005']
const FAILING = { 4000000000000002: 'Your card was declined.', 4000000000009995: 'Your card has insufficient funds.', 4000000000009987: 'Your card was declined.', 4000000000000069: 'Your card has expired.', 4000000000000127: 'Your card’s security code is incorrect.', 4000000000000119: 'An error occurred while processing your card. Try again in a little bit.' }
export const TEST_CARDS = [...PAYING, ...Object.keys(FAILING)]
/** What is wrong with a card, in the order Stripe's page says it, or null. */
export function cardProblem({ number, expires, cvc }, now = new Date()) {
  const card = String(number ?? '').replace(/\D/g, ''), date = String(expires ?? '').replace(/\D/g, ''), code = String(cvc ?? '').replace(/\D/g, '')
  if (!validNumber(card)) return 'Your card number is invalid.'
  if (!TEST_CARDS.includes(card)) return 'Your card was declined. This page takes only test cards, never a real one. Press “Fill in the practice card”.'
  const month = Number(date.slice(0, 2)), year = 2000 + Number(date.slice(2))
  if (date.length !== 4 || month < 1 || month > 12) return 'Your card’s expiration date is incomplete.'
  if (year * 12 + month < now.getFullYear() * 12 + now.getMonth() + 1) return 'Your card’s expiration date is in the past.'
  if (code.length !== (/^3[47]/.test(card) ? 4 : 3)) return 'Your card’s security code is incomplete.'
  return FAILING[card] ?? null
}
const validNumber = number => /^\d{14,19}$/.test(number) && [...number].reverse().reduce((sum, digit, index) => { let value = Number(digit); if (index % 2) { value *= 2; if (value > 9) value -= 9 } return sum + value }, 0) % 10 === 0

export function createStripe({ query, deliver, checkoutUrl, onPayment = () => {} }) {
  const rows = async kind => (await query('SELECT id, at, body FROM sandbox.stripe WHERE kind = $1 ORDER BY at DESC, id', [kind])).rows.map(row => ({ id: row.id, at: row.at, ...row.body }))
  const get = async id => { const row = (await query('SELECT id, kind, at, body FROM sandbox.stripe WHERE id = $1', [id])).rows[0]; return row && { id: row.id, kind: row.kind, at: row.at, ...row.body } }
  const put = async (kind, { id, at, kind: _kind, ...body }) => { await query('INSERT INTO sandbox.stripe (id, kind, at, body) VALUES ($1, $2, COALESCE($3, now()), $4) ON CONFLICT (id) DO UPDATE SET body = EXCLUDED.body', [id, kind, at ?? null, JSON.stringify(body)]); return get(id) }
  const problem = (status, message, code) => ({ status, body: { error: { type: 'invalid_request_error', message, ...(code ? { code } : {}) } } })

  /** Tells the church's webhook, signed as Stripe signs, and remembers the answer. */
  async function notify(type, object) {
    const event = { id: `evt_${letters(20)}`, object: 'event', type, livemode: false, created: seconds(), data: { object } }
    for (const endpoint of await rows('endpoint')) {
      const body = JSON.stringify(event), stamp = seconds()
      const signature = `t=${stamp},v1=${createHmac('sha256', endpoint.secret).update(`${stamp}.${body}`).digest('hex')}`
      const status = await deliver(endpoint.url, body, signature).catch(() => 0)
      await put('delivery', { id: event.id + endpoint.id.slice(-4), type, endpoint: endpoint.id, status })
    }
  }
  const publicSession = ({ payer: _payer, idempotency: _key, at: _at, kind: _kind, ...session }) => session

  return {
    /** The API as the church server calls it. */
    async api({ method, path, authorization, idempotencyKey, body }) {
      const keyText = String(authorization || '').replace(/^Bearer /, ''), key = keyText.startsWith('rk_') ? await get(keyText) : null
      if (key?.kind !== 'key') return problem(401, `Invalid API Key provided: ${keyText.slice(0, 8)}***`, 'api_key_invalid')
      if (!path.startsWith('/v1/checkout/sessions')) return problem(404, `The practice Stripe does not have ${path}.`)
      const need = method === 'GET' ? ['read', 'write'] : ['write']
      if (!need.includes(key.checkout)) return problem(403, `The provided key '${keyText.slice(0, 8)}***' does not have the required permissions for this endpoint. Having the 'Checkout Sessions ${method === 'GET' ? 'Read' : 'Write'}' permission would allow this request to continue.`, 'more_permissions_required')
      const [id, action] = path.slice('/v1/checkout/sessions'.length).split('/').filter(Boolean)
      if (method === 'POST' && !id) {
        if (idempotencyKey) { const earlier = (await rows('session')).find(session => session.idempotency === idempotencyKey); if (earlier) return { status: 200, body: publicSession(earlier) } }
        const params = readForm(body), items = Array.isArray(params.line_items) ? params.line_items : []
        const lines = items.map(item => ({ name: item.price_data?.product_data?.name || 'Payment', description: item.price_data?.product_data?.description || '', quantity: Number(item.quantity) || 1, unit: Number(item.price_data?.unit_amount), monthly: item.price_data?.recurring?.interval === 'month' }))
        if (!lines.length || lines.some(line => !Number.isSafeInteger(line.unit) || line.unit < 50)) return problem(400, 'The Checkout Session\'s total amount due must add up to at least $0.50 usd')
        const session = { id: `cs_test_${letters(40)}`, object: 'checkout.session', livemode: false, created: seconds(), mode: params.mode, status: 'open', payment_status: 'unpaid', currency: items[0].price_data.currency,
          amount_total: lines.reduce((sum, line) => sum + line.unit * line.quantity, 0), lines, customer_email: params.customer_email || null, customer: null, customer_details: null, payment_intent: null, subscription: null,
          metadata: params.metadata || {}, description: params.payment_intent_data?.description || params.subscription_data?.description || lines[0].name, submit_type: params.submit_type || null, success_url: params.success_url, cancel_url: params.cancel_url, idempotency: idempotencyKey || null }
        session.url = checkoutUrl(session.id)
        return { status: 200, body: publicSession(await put('session', session)) }
      }
      const session = id ? await get(id) : null
      if (session?.kind !== 'session') return problem(404, `No such checkout.session: '${id}'`, 'resource_missing')
      if (method === 'POST' && action === 'expire') {
        if (session.status !== 'open') return problem(400, 'Only Checkout Sessions with a status in ["open"] can be expired.')
        return { status: 200, body: publicSession(await put('session', { ...session, status: 'expired', url: null })) }
      }
      return { status: 200, body: publicSession(session) }
    },

    async session(id) { const found = await get(id); return found?.kind === 'session' ? found : null },

    /** Someone pressed Pay on the card page. */
    async pay(id, { method = 'card', number = '', expires = '', cvc = '', name = '', email = '' }) {
      const session = await this.session(id)
      if (!session) throw new Error('This payment page does not exist.')
      if (session.status !== 'open') throw new Error(session.status === 'complete' ? 'This was already paid.' : 'This payment page has expired. Go back and start again.')
      const card = String(number).replace(/\D/g, '')
      if (method === 'card') {
        const wrong = cardProblem({ number, expires, cvc })
        if (wrong) throw new Error(wrong)
      }
      const payer = String(name).trim() || 'Practice payer', address = String(email || session.customer_email || '').trim(), monthly = session.mode === 'subscription'
      const payment = { id: `pi_test_${letters(24)}`, amount: session.amount_total, refunded: 0, currency: session.currency, description: session.description, name: payer, email: address, method, last4: method === 'card' ? card.slice(-4) : '6789',
        status: method === 'bank' ? 'pending' : 'succeeded', session: id, metadata: session.metadata, monthly }
      await put('payment', payment)
      const done = await put('session', { ...session, status: 'complete', url: null, payment_status: method === 'bank' ? 'unpaid' : 'paid', payment_intent: monthly ? null : payment.id, customer: `cus_${letters(14)}`, customer_details: { name: payer, email: address }, ...(monthly ? { subscription: `sub_${letters(20)}` } : {}) })
      await notify('checkout.session.completed', publicSession(done))
      if (monthly && method !== 'bank') await notify('invoice.paid', invoice(done, payment))
      onPayment({ session: done, payment })
      return done
    },

    /** Days later, the bank says yes or no. */
    async settle(paymentId, works) {
      const payment = await get(paymentId)
      if (payment?.kind !== 'payment' || payment.status !== 'pending') throw new Error('That bank payment is not waiting.')
      const session = await this.session(payment.session)
      await put('payment', { ...payment, status: works ? 'succeeded' : 'failed' })
      const done = await put('session', { ...session, payment_status: works ? 'paid' : 'unpaid' })
      await notify(works ? 'checkout.session.async_payment_succeeded' : 'checkout.session.async_payment_failed', publicSession(done))
      if (payment.monthly) await notify(works ? 'invoice.paid' : 'invoice.payment_failed', invoice(done, payment))
      return payment
    },

    async refund(paymentId, amount) {
      const payment = await get(paymentId), left = payment ? payment.amount - payment.refunded : 0
      const cents = amount == null ? left : Math.round(Number(amount))
      if (payment?.kind !== 'payment' || payment.status !== 'succeeded' || left <= 0) throw new Error('That payment cannot be refunded.')
      if (!Number.isSafeInteger(cents) || cents < 1 || cents > left) throw new Error(`Refund at most ${money(left, payment.currency)}.`)
      const updated = await put('payment', { ...payment, refunded: payment.refunded + cents })
      await notify('charge.refunded', { id: `ch_${letters(20)}`, object: 'charge', amount: payment.amount, amount_refunded: updated.refunded, currency: payment.currency, payment_intent: paymentId, refunded: updated.refunded === payment.amount, metadata: payment.metadata })
      return { payment: updated, cents }
    },

    async createKey({ name = '', checkout = 'none' }) {
      if (!['none', 'read', 'write'].includes(checkout)) throw new Error('Choose what the key may do.')
      return put('key', { id: `rk_test_${letters(32)}`, name: String(name).trim().slice(0, 80) || 'Restricted key', checkout })
    },
    async createEndpoint({ url = '' }) {
      let address
      try { address = new URL(String(url).trim()) } catch { throw new Error('Paste the webhook address from Church settings.') }
      if (!/^https?:$/.test(address.protocol)) throw new Error('The address must start with http.')
      return put('endpoint', { id: `we_${letters(16)}`, url: address.href, secret: `whsec_${letters(32)}` })
    },
    async remove(id) { await query("DELETE FROM sandbox.stripe WHERE id = $1 AND kind IN ('key', 'endpoint')", [id]) },

    async dashboard() {
      const [payments, keys, endpoints, deliveries] = await Promise.all([rows('payment'), rows('key'), rows('endpoint'), rows('delivery')])
      return { payments: payments.map(payment => ({ ...payment, fee: payment.status === 'succeeded' ? feeOf(payment) : 0 })), keys, endpoints, deliveries: deliveries.slice(0, 12) }
    },
  }

  function invoice(session, payment) {
    return { id: `in_${letters(20)}`, object: 'invoice', currency: payment.currency, amount_paid: payment.amount, amount_due: payment.amount, customer: session.customer, customer_name: payment.name, customer_email: payment.email, status_transitions: { paid_at: seconds() },
      parent: { subscription_details: { subscription: session.subscription, metadata: session.metadata } }, payments: { data: [{ payment: { payment_intent: payment.id } }] } }
  }
}
