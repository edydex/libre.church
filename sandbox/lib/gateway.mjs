// Everything the browser talks to. It serves the apps, passes requests on to the church server, and
// adds what a practice church needs: each tab's own sign-in, live updates, the card page, the inbox
// and the desk itself (the page with the tabs).
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import http from 'node:http'
import { extname, join, normalize, sep } from 'node:path'
import { describe, lookUp, paidLine } from './activity.mjs'
import { BUILT_FOR } from './build.mjs'
import { addFamily } from './families.mjs'
import { DESK, HOUSE, isHere, localPlaces, PEOPLE, personOf } from './places.mjs'
import { createStripe, money } from './stripe.mjs'

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8', '.mp4': 'video/mp4', '.webm': 'video/webm' }
const TEXTUAL = /^(text\/(?!event-stream)|application\/(json|javascript|xml|manifest\+json|ld\+json)|image\/svg)/i
const escapeHTML = text => String(text ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
const readCookies = header => Object.fromEntries(String(header || '').split(';').flatMap(part => { const at = part.indexOf('='); return at > 0 ? [[part.slice(0, at).trim(), part.slice(at + 1).trim()]] : [] }))
const hash = text => createHash('sha256').update(text).digest('hex')

/** The password the seed gave this person: known only to this sandbox. */
export const passwordFor = (secret, email) => createHmac('sha256', secret).update(`password:${email}`).digest('base64url')

export function createGateway({ ports, places = localPlaces(ports), folders, church, secret, controls }) {
  const { fromHouse, toHouse } = places
  let db = null, run = '', isOpen = () => {}, opened = new Promise(resolve => { isOpen = resolve })
  const events = []
  let count = 0
  const waiting = new Set()
  const visitors = new Map()
  const names = new Map()
  const query = (...args) => { if (!db) throw new Error('The practice church is starting over.'); return db.query(...args) }

  // ── What happened, told to every open page ────────────────────────────────────────────────────
  function tell(event) {
    events.push({ n: ++count, ...event })
    if (events.length > 400) events.shift()
    for (const wake of [...waiting]) wake()
  }
  async function note(who, label, text) {
    if (!text) return
    const row = (await query('INSERT INTO sandbox.activity (who, label, text) VALUES ($1, $2, $3) RETURNING id, at', [who, label, text])).rows[0]
    tell({ type: 'activity', item: { id: row.id, at: row.at, who, label, text } })
  }

  const stripe = createStripe({ query, checkoutUrl: id => `${places.house('church')}/__sandbox/checkout/${id}`,
    async deliver(url, body, signature) {
      const address = new URL(url)
      if (!places.ours(address.hostname)) return 0
      const answer = await fetch(church.address + address.pathname, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Stripe-Signature': signature }, body, signal: AbortSignal.timeout(20_000) })
      return answer.status
    } })

  // ── Who is asking ─────────────────────────────────────────────────────────────────────────────
  const joinKey = who => createHmac('sha256', secret).update(`join:${who}`).digest('base64url').slice(0, 22)
  const keyFits = (who, key) => { const right = Buffer.from(joinKey(who)), given = Buffer.from(String(key || '')); return right.length === given.length && timingSafeEqual(right, given) }

  /** The person this browser belongs to: by its address here, or by the invitation it joined with. */
  function browserOf(req, host) {
    if (host.kind === 'person') return { ...host.person, here: true }
    if (host.kind === 'phone') return { ...host.person, here: false }
    const [as, key] = decodeURIComponent(readCookies(req.headers.cookie).sandbox_as || '').split('.')
    if (as && personOf(as)?.email && keyFits(as, key)) return { ...personOf(as), here: false }
    const address = req.socket.remoteAddress || '?'
    if (!visitors.has(address)) visitors.set(address, visitors.size + 1)
    return { key: `phone${visitors.get(address)}`, label: `Phone ${visitors.get(address)}`, email: null, here: false }
  }
  /** Whose sign-in the request carries, which may be someone else's than the tab's. */
  async function actorOf(req, browser) {
    const bearer = /^Community (.+)$/.exec(req.headers.authorization || '')?.[1]
    let known = bearer && names.get(bearer)
    if (bearer && !known) {
      const row = (await query('SELECT u.email, u.display_name AS name FROM community_sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1', [hash(bearer)])).rows[0]
      if (row) names.set(bearer, known = row)
    }
    if (!known && !bearer) {
      const token = readCookies(req.headers.cookie)['payload-token']
      try { const { email } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url')); known = { email } } catch { /* not signed in */ }
    }
    if (!known) return { key: browser.key, label: browser.label }
    const [key, person] = Object.entries(PEOPLE).find(([, item]) => item.email === known.email) ?? []
    return key ? { key, label: person.label } : { key: browser.key, label: known.name || known.email }
  }

  // ── Answers ───────────────────────────────────────────────────────────────────────────────────
  const send = (res, status, body, headers = {}) => { res.writeHead(status, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers }); res.end(body) }
  const json = (res, body, status = 200) => send(res, status, JSON.stringify(body), { 'Content-Type': TYPES['.json'] })
  const page = (res, html, headers = {}) => send(res, 200, html, { 'Content-Type': TYPES['.html'], ...headers })
  const plain = (res, status, text) => send(res, status, text, { 'Content-Type': TYPES['.txt'] })
  async function readBody(req, limit = 64 * 1024 * 1024) {
    const parts = []
    let size = 0
    for await (const part of req) { size += part.length; if (size > limit) throw new Error('Too large.'); parts.push(part) }
    return Buffer.concat(parts)
  }
  const readJSON = async req => { const text = String(await readBody(req, 1024 * 1024)); return text ? JSON.parse(text) : {} }

  const setup = (site, host, browser) => JSON.stringify({ run, site, ...(places.online ? { online: true } : {}), who: browser.key, here: browser.here, desk: places.desk,
    sites: { app: places.at(host, 'app'), church: places.at(host, 'church'), show: places.at(host, 'show') } }).replace(/</g, '\\u003c')
  const dress = (html, site, host, browser) => html.replace(/<head(?:\s[^>]*)?>/i, tag => `${tag}<script>window.__SANDBOX__=${setup(site, host, browser)}</script><script src="/__sandbox/page.js"></script>`)
  /** One of the sandbox's own pages, with what it needs to know. */
  async function ownPage(res, name, site, host, browser, values = {}) {
    let html = await readFile(join(folders.pages, name), 'utf8')
    html = html.replace('/*VALUES*/', `window.VALUES = ${JSON.stringify(values).replace(/</g, '\\u003c')}`)
    page(res, dress(html, site, host, browser))
  }

  async function file(res, folder, path, whole = null) {
    const wanted = normalize(join(folder, decodeURIComponent(path)))
    if (wanted !== folder && !wanted.startsWith(folder + sep)) return false
    const found = await stat(wanted).catch(() => null)
    if (!found?.isFile()) return false
    let body = await readFile(wanted)
    const type = TYPES[extname(wanted).toLowerCase()] ?? 'application/octet-stream'
    if (whole && TEXTUAL.test(type)) body = whole(String(body), type)
    send(res, 200, body, { 'Content-Type': type, 'Cache-Control': places.online && path.startsWith('/assets/') ? 'private, max-age=604800, immutable' : 'no-cache' })
    return true
  }

  // ── Signing a tab in ──────────────────────────────────────────────────────────────────────────
  /** A sign-in for the church app, as finishing the emailed link would leave it. */
  async function appSession(browser) {
    if (!browser.email) return null
    const user = (await query('SELECT id, email, display_name AS "displayName" FROM users WHERE email = $1', [browser.email])).rows[0]
    if (!user) return null
    const token = randomBytes(32).toString('base64url'), expiresAt = new Date(Date.now() + 30 * 86_400_000).toISOString()
    await query('INSERT INTO community_sessions (user_id, token_hash, device_name, expires_at) VALUES ($1, $2, $3, $4)', [user.id, hash(token), 'Sandbox', expiresAt])
    return { token, expiresAt, member: { id: user.id, email: user.email, displayName: user.displayName } }
  }
  async function enter(site, req, res, url, host, browser) {
    const to = /^\/(?!\/)/.test(url.searchParams.get('to') || '') ? url.searchParams.get('to') : '/'
    // Asked for once per site and run; the page itself then has this person's sign-in.
    const cookies = [`sandbox_${site}=${run}; Path=/; HttpOnly; SameSite=Lax`]
    const as = url.searchParams.get('as')
    if (as && host.kind === 'network') {
      const person = personOf(as)
      if (!person || (person.email && !keyFits(as, url.searchParams.get('k')))) return plain(res, 403, 'This invitation does not work any more. Scan the code again.')
      cookies.push(person.email ? `sandbox_as=${encodeURIComponent(`${as}.${joinKey(as)}`)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800` : 'sandbox_as=; Path=/; Max-Age=0')
      browser = person.email ? { ...person, here: false } : browserOf({ headers: {}, socket: req.socket }, host)
    }
    const manifest = JSON.parse(fromHouse(await (await fetch(`${church.address}/.well-known/heritage-community.json`)).text(), host))
    const origin = places.at(host, 'church')
    const values = { run, to, church: { id: manifest.id, name: manifest.name, description: manifest.description || '', origin, apiBaseUrl: String(manifest.apiBaseUrl).replace(/\/+$/, ''), contentServerUrl: `${origin}/heritage-content.json` }, session: null }
    const session = await appSession(browser)
    if (session) values.session = { origin, ...session }
    let html = await readFile(join(folders.pages, 'enter.html'), 'utf8')
    page(res, html.replace('/*VALUES*/', `window.VALUES = ${JSON.stringify(values).replace(/</g, '\\u003c')}`), { 'Set-Cookie': cookies })
  }
  /** The workspace has its own sign-in. The first visit signs in by itself; after signing out, the real sign-in page stays. */
  async function workspaceCookies(req, browser) {
    const cookies = readCookies(req.headers.cookie)
    if (!browser.email || cookies.sandbox_out === run || (cookies.sandbox_run === run && cookies['payload-token'])) return null
    const answer = await fetch(`${church.address}/api/users/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: places.house('church'), Host: new URL(places.house('church')).host }, body: JSON.stringify({ email: browser.email, password: passwordFor(secret, browser.email) }) })
    return [`sandbox_run=${run}; Path=/; HttpOnly; SameSite=Lax`, ...(answer.ok ? answer.headers.getSetCookie() : [])]
  }

  // ── The inbox ─────────────────────────────────────────────────────────────────────────────────
  const memberAddresses = Object.values(PEOPLE).flatMap(person => person.email ?? [])
  async function ownsAddress(address, browser) {
    const clean = String(address || '').trim().toLowerCase()
    if (!clean || browser.email || memberAddresses.includes(clean)) return
    await query('INSERT INTO sandbox.mailboxes (address, who) VALUES ($1, $2) ON CONFLICT (address) DO UPDATE SET who = EXCLUDED.who', [clean, browser.key])
  }
  const mailOf = async browser => browser.email ? [browser.email] : (await query('SELECT address FROM sandbox.mailboxes WHERE who = $1', [browser.key])).rows.map(row => row.address)
  async function receiveMail({ to, sender, subject, html, text }) {
    for (const address of to) {
      await query('INSERT INTO sandbox.mail ("to", sender, subject, html, text) VALUES ($1, $2, $3, $4, $5)', [address, sender, subject, html, text])
      const member = Object.entries(PEOPLE).find(([, person]) => person.email === address)?.[0]
      const who = member ?? (await query('SELECT who FROM sandbox.mailboxes WHERE address = $1', [address])).rows[0]?.who ?? null
      tell({ type: 'mail', who, to: address, subject })
    }
  }
  const unread = async () => {
    const rows = (await query(`SELECT COALESCE(b.who, '') AS who, m."to" AS address, count(*)::int AS count FROM sandbox.mail m LEFT JOIN sandbox.mailboxes b ON b.address = m."to" WHERE NOT m.read GROUP BY 1, 2`)).rows
    const result = {}
    for (const row of rows) { const who = Object.entries(PEOPLE).find(([, person]) => person.email === row.address)?.[0] ?? row.who; if (who) result[who] = (result[who] ?? 0) + row.count }
    return result
  }
  async function mail(req, res, url, host, browser) {
    const all = browser.here && url.searchParams.get('all') === '1', addresses = all ? null : await mailOf(browser)
    const id = Number(url.searchParams.get('id'))
    if (id) {
      const message = (await query('SELECT id, at, "to", sender, subject, html, text FROM sandbox.mail WHERE id = $1', [id])).rows[0]
      if (!message || (!all && !addresses.includes(message.to))) return json(res, { error: 'This message is gone.' }, 404)
      await query('UPDATE sandbox.mail SET read = true WHERE id = $1 AND NOT read', [id])
      tell({ type: 'read' })
      for (const part of ['html', 'text', 'subject']) message[part] = fromHouse(message[part] || '', host)
      return json(res, message)
    }
    const list = (await query(`SELECT id, at, "to", sender, subject, read, left(regexp_replace(COALESCE(NULLIF(text, ''), regexp_replace(html, '<[^>]+>', ' ', 'g')), '\\s+', ' ', 'g'), 140) AS start FROM sandbox.mail ${all ? '' : 'WHERE "to" = ANY($1)'} ORDER BY id DESC LIMIT 200`, all ? [] : [addresses])).rows
    json(res, { addresses: addresses ?? [], all, mayAll: browser.here, messages: list })
  }

  // ── Following along ───────────────────────────────────────────────────────────────────────────
  /** Waits until something happened after `since` that this page should know, at most 25 seconds. */
  async function live(req, res, url, wants) {
    const since = Number(url.searchParams.get('since')), from = Number.isFinite(since) && since <= count && url.searchParams.get('since') !== null ? since : count
    const news = () => events.filter(event => event.n > from && wants(event))
    if (!news().length && url.searchParams.get('run') === run && url.searchParams.get('since') !== null) {
      await new Promise(resolve => {
        const wake = () => { if (news().length || url.searchParams.get('run') !== run) done() }
        const timer = setTimeout(() => done(), 25_000)
        const done = () => { clearTimeout(timer); waiting.delete(wake); req.off('close', done); resolve() }
        waiting.add(wake); req.once('close', done)
      })
    }
    if (!res.destroyed) json(res, { n: count, run, events: news() })
  }

  // ── The card page and the practice Stripe ─────────────────────────────────────────────────────
  async function checkout(req, res, id, action, host, browser) {
    const session = await stripe.session(id)
    if (!session) return plain(res, 404, 'This payment page does not exist.')
    if (req.method === 'POST' && action === 'pay') {
      const body = await readJSON(req)
      let result = null
      try { result = await stripe.pay(id, body) } catch (error) { return json(res, { error: error.message }, 402) }
      const payment = (await stripe.dashboard()).payments.find(item => item.session === id)
      await note(browser.key, browser.email || browser.key.startsWith('g') ? browser.label : `${browser.label} (${payment.name})`, paidLine({ session: result, payment }))
      return json(res, { to: fromHouse(result.success_url, host) })
    }
    await ownPage(res, 'checkout.html', 'pay', host, browser, { id, status: session.status, lines: session.lines, total: session.amount_total, currency: session.currency, email: session.customer_email, gift: session.submit_type === 'donate',
      monthly: session.mode === 'subscription', church: 'Practice Church', back: fromHouse(session.cancel_url || '/', host), done: fromHouse(session.success_url || '/', host) })
  }
  async function stripePages(req, res, url, host, browser) {
    if (!browser.here && !['admin', 'money'].includes(browser.key)) return plain(res, 403, 'Only the church’s administrators open Stripe.')
    if (req.method === 'POST') {
      if (!sameSite(req, host)) return plain(res, 403, 'Not from this page.')
      const { action, ...body } = await readJSON(req)
      try {
        if (action === 'refund') { const { payment, cents } = await stripe.refund(body.id, body.amount); await note(browser.key, browser.label, `refunded ${money(cents, payment.currency)} to ${payment.name} in Stripe`) }
        else if (action === 'settle') { const payment = await stripe.settle(body.id, body.works === true); await note(null, 'The bank', `${body.works ? 'completed' : 'refused'} the payment of ${money(payment.amount, payment.currency)} from ${payment.name}`) }
        else if (action === 'key') await stripe.createKey(body)
        else if (action === 'endpoint') await stripe.createEndpoint({ url: toHouse(String(body.url || ''), host) })
        else if (action === 'remove') await stripe.remove(String(body.id))
        else return json(res, { error: 'Unknown.' }, 400)
      } catch (error) { return json(res, { error: error.message }, 400) }
      tell({ type: 'stripe' })
    }
    if (req.method === 'POST' || url.searchParams.has('data')) {
      const view = await stripe.dashboard()
      return json(res, { ...view, endpoints: view.endpoints.map(endpoint => ({ ...endpoint, url: fromHouse(endpoint.url, host) })) })
    }
    await ownPage(res, 'stripe.html', 'stripe', host, browser)
  }

  /** Changes come only from the sandbox's own pages, never from another website open in the same browser. */
  const sameSite = (req, host) => { try { return new URL(req.headers.origin).host === req.headers.host && Boolean(host) } catch { return false } }

  // ── The desk ──────────────────────────────────────────────────────────────────────────────────
  let adding = 0
  const askChurch = async (method, path, body) => {
    const answer = await fetch(`${church.address}/api/${path}`, { method, headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': `family-${randomBytes(6).toString('hex')}` }, body: body === undefined ? undefined : JSON.stringify(body) })
    const result = await answer.json().catch(() => ({}))
    if (!answer.ok) throw new Error(result.error || 'The church server refused.')
    return result
  }
  async function addFamilies(eventId, total, pause) {
    adding++
    try {
      for (let index = 0; index < total; index++) {
        if (index && pause) await new Promise(resolve => setTimeout(resolve, pause * (0.6 + Math.random() * 0.8)))
        const { name, result, pay } = await addFamily({ ask: askChurch, eventId, stripe })
        const event = await lookUp(query).event(eventId)
        await note('family', name, `signed up ${result.partySize} ${result.partySize === 1 ? 'person' : 'people'} for ${event}${result.status === 'waitlisted' ? ' (waitlist)' : ''}`)
        if (pay) {
          if (pause) await new Promise(resolve => setTimeout(resolve, 900))
          const session = await pay(), payment = (await stripe.dashboard()).payments.find(item => item.session === session.id)
          await note('family', name, paidLine({ session, payment }))
        }
      }
    } finally { adding-- }
  }
  const openForms = async () => (await query(`SELECT id, title FROM events WHERE (registration->>'enabled')::boolean AND COALESCE(cancelled, false) = false AND COALESCE(ends_at, starts_at) > now() AND COALESCE(visibility::text, 'inherit') IN ('public', 'inherit') ORDER BY starts_at`)).rows
  /** The Phones code leads here: first what this is, then the app, with an address for this phone alone. */
  async function joinPhone(req, res, path, who) {
    if (!controls.phones.open) return closed(res)
    if (req.method !== 'POST') return page(res, (await readFile(join(folders.pages, 'join.html'), 'utf8')).replace('<!--AS-->', who === 'guest' ? '' : `You join as ${PEOPLE[who].name} (${PEOPLE[who].label.toLowerCase()}).`))
    if (who !== 'guest') return send(res, 303, '', { Location: `${places.phone(who)}/` })
    // Scanning again brings the same phone back to its own place.
    const mine = places.kept(readCookies(req.headers.cookie).sandbox_phone) ?? await controls.phones.next()
    send(res, 303, '', { Location: `${places.phone(mine)}/`, 'Set-Cookie': `sandbox_phone=${places.keep(mine)}; Path=${path}; HttpOnly; Secure; SameSite=Lax; Max-Age=1209600` })
  }
  const closed = async res => send(res, 403, await readFile(join(folders.pages, 'closed.html')), { 'Content-Type': TYPES['.html'] })
  async function desk(req, res, url, host) {
    const path = url.pathname, invited = places.online && places.invited(path)
    if (invited) return joinPhone(req, res, path, invited)
    // The Worker says so when the browser brought the key to this church.
    if (places.online && req.headers['x-sandbox-owner'] !== '1') return plain(res, 404, 'Not here.')
    if (req.method === 'GET') {
      if (path === '/__sandbox/live') return live(req, res, url, () => true)
      if (path === '/__sandbox/state') {
        const [state, activity, forms] = await Promise.all([controls.state(), query('SELECT id, at, who, label, text FROM sandbox.activity ORDER BY id DESC LIMIT 150'), openForms()])
        return json(res, { n: count, run, sites: places.everyone, ...(places.online ? { online: true, names: places.names(Object.keys(PEOPLE)) } : {}), people: Object.entries(PEOPLE).map(([key, person]) => ({ key, label: person.label, name: person.name ?? null, about: person.about, member: Boolean(person.email) })),
          activity: activity.rows, unread: await unread(), forms, hasShow: Boolean(folders.show), invitations: Object.fromEntries(Object.keys(PEOPLE).map(key => [key, places.online ? places.invitation(key) : key === 'guest' ? '/__sandbox/enter?as=guest' : `/__sandbox/enter?as=${key}&k=${joinKey(key)}`])), ...state })
      }
      if (path === '/__sandbox/unread') return json(res, await unread())
      if (path === '/__sandbox/samples') return json(res, await controls.samples())
      if (path === '/__sandbox/qrcode.js') return file(res, folders.qrcode, 'qrcode.js')
      if (path === '/' || path === '/index.html') return page(res, await readFile(join(folders.pages, 'desk.html'), 'utf8'))
      return await file(res, folders.pages, path.replace(/^\/__sandbox\//, '/')) || plain(res, 404, 'Not here.')
    }
    if (!sameSite(req, host)) return plain(res, 403, 'Not from this page.')
    const body = await readJSON(req)
    try {
      if (path === '/__sandbox/families') {
        if (adding > 3) throw new Error('Families are still arriving. Wait for them first.')
        const total = Math.min(30, Math.max(1, Number(body.count) || 1)), work = addFamilies(Number(body.event), total, body.slowly && total > 1 ? 3500 : 0)
        if (total > 1) { await Promise.race([work, new Promise(resolve => setTimeout(resolve, 1500))]); work.catch(error => tell({ type: 'problem', text: error.message })) } else await work
        return json(res, { ok: true })
      }
      if (path === '/__sandbox/network') return json(res, await controls.network(body.open === true))
      if (path === '/__sandbox/start-over') return json(res, await controls.startOver(String(body.from)))
      if (path === '/__sandbox/remove-samples') return json(res, await controls.removeSamples())
      if (path === '/__sandbox/keep') return json(res, await controls.keep(body.title))
      if (path === '/__sandbox/forget') return json(res, await controls.forget(String(body.id)))
      return plain(res, 404, 'Not here.')
    } catch (error) { return json(res, { error: error.message }, 400) }
  }

  // ── The church server ─────────────────────────────────────────────────────────────────────────
  const agent = new http.Agent({ keepAlive: true, maxSockets: 100 })
  async function pass(req, res, url, host, browser) {
    const changing = !['GET', 'HEAD', 'OPTIONS'].includes(req.method), isPage = req.method === 'GET' && /text\/html/.test(req.headers.accept || '') && !req.headers.rsc
    if (isPage && url.pathname.startsWith('/admin') && !url.pathname.startsWith('/admin/reset')) {
      const cookies = await workspaceCookies(req, browser)
      if (cookies) return send(res, 302, '', { Location: req.url, 'Set-Cookie': cookies })
    }
    if (changing && /multipart/.test(req.headers['content-type'] || '') && await controls.roomLeft?.(Number(req.headers['content-length']) || 0) === false) return json(res, { errors: [{ message: 'This practice church has no room for more files. Start over, or delete some.' }] }, 507)
    let body = changing ? await readBody(req) : null, sent = null
    if (changing) {
      const type = req.headers['content-type'] || ''
      if (/json/.test(type)) { const text = toHouse(String(body), host); body = Buffer.from(text); try { sent = JSON.parse(text) } catch { /* the server will say so */ } }
      else if (/multipart/.test(type)) { const part = /name="_payload"\r\n\r\n([\s\S]*?)\r\n--/.exec(String(body.subarray(0, 2_000_000)))?.[1]; try { sent = JSON.parse(part) } catch { /* a plain upload */ } }
      // Playing as many families must not run into the limits meant for strangers.
      await query('DELETE FROM community_auth_rate_limits').catch(() => {})
      if (sent?.email && /\/registration$|\/magic-link$|\/giving\/checkout$/.test(url.pathname)) await ownsAddress(sent.email, browser)
    }
    const house = new URL(places.house('church')), headers = { ...req.headers, host: house.host, 'accept-encoding': 'identity', 'x-forwarded-for': req.socket.remoteAddress, 'x-forwarded-proto': house.protocol.slice(0, -1), 'x-forwarded-host': house.host }
    for (const name of ['origin', 'referer']) if (headers[name]) headers[name] = toHouse(headers[name], host)
    for (const name of ['connection', 'keep-alive', 'transfer-encoding', 'upgrade-insecure-requests']) delete headers[name]
    if (body) headers['content-length'] = String(body.length); else delete headers['content-length']
    const actor = changing ? await actorOf(req, browser).catch(() => browser) : null

    const upstream = http.request(church.address + url.pathname + url.search, { method: req.method, headers, agent })
    upstream.on('error', () => { if (!res.headersSent) plain(res, 503, 'The practice church is starting. Try again in a moment.'); else res.destroy() })
    res.on('close', () => { if (!res.writableEnded) upstream.destroy() })
    upstream.on('response', async answer => {
      const type = answer.headers['content-type'] || '', back = { ...answer.headers }
      for (const [name, value] of Object.entries(back)) if (typeof value === 'string') back[name] = fromHouse(value, host)
      delete back['x-frame-options']; delete back.connection; delete back['keep-alive']
      if (!TEXTUAL.test(type)) { res.writeHead(answer.statusCode, back); return answer.pipe(res) }
      const parts = []
      try { for await (const part of answer) parts.push(part) } catch { return res.destroy() }
      let content = Buffer.concat(parts), text = null
      if (content.includes(house.hostname) || /html/.test(type)) { text = fromHouse(String(content), host); if (/html/.test(type) && !back['content-security-policy']) text = dress(text, 'church', host, browser); content = Buffer.from(text) }
      delete back['transfer-encoding']; back['content-length'] = String(content.length)
      if (req.method === 'POST' && url.pathname === '/api/users/logout' && answer.statusCode < 300) back['set-cookie'] = [...(answer.headers['set-cookie'] ?? []), `sandbox_out=${run}; Path=/; HttpOnly; SameSite=Lax`]
      res.writeHead(answer.statusCode, back); res.end(req.method === 'HEAD' ? undefined : content)
      if (changing && answer.statusCode < 300) {
        let got = null
        try { got = JSON.parse(String(content)) } catch { /* not every answer is JSON */ }
        const label = /\/registration$/.test(url.pathname) && !actor.label.startsWith('Leader') && got?.name ? `${actor.label} (${got.name})` : actor.label
        await describe({ method: req.method, path: url.pathname, sent, got }, lookUp(query)).then(text => note(actor.key, label, text)).catch(() => {})
      }
    })
    upstream.end(body ?? undefined)
  }

  // ── One request ───────────────────────────────────────────────────────────────────────────────
  async function answer(site, req, res) {
    const host = places.read(req.headers.host), here = places.online || isHere(req.socket.remoteAddress)
    // Names ending in localhost belong to this computer alone; from the network, only its address is used.
    if (!host || (!here && host.kind !== 'network')) return plain(res, 421, 'This address is not for you.')
    const url = new URL(req.url, `http://${req.headers.host}`)
    // Online, one door serves every site, and the name says which it is.
    if (places.online) site = host.site ?? 'app'
    if (host.kind === 'phone' && !controls.phones.open) return closed(res)
    if (host.kind === 'desk') {
      if (site !== 'app') return send(res, 302, '', { Location: `${places.desk}/` })
      if (!places.online && host.hostname !== DESK && req.method === 'GET') return send(res, 302, '', { Location: places.desk + req.url })
      return desk(req, res, url, host)
    }
    if (host.kind === 'house') return send(res, 302, '', { Location: `${places.desk}/` })
    if (['/__sandbox/page.js', '/__sandbox/plain.css'].includes(url.pathname)) return file(res, folders.pages, url.pathname.slice('/__sandbox/'.length))
    const browser = browserOf(req, host)
    if (url.pathname === '/__sandbox/live') return live(req, res, url, event => event.type === 'changed' || (event.type === 'mail' && event.who === browser.key) || (event.type === 'stripe' && url.searchParams.has('stripe')))
    // While the church starts over, pages wait for it instead of failing.
    if (!db && url.pathname !== '/__sandbox/page.js') await Promise.race([opened, new Promise(resolve => setTimeout(resolve, 20_000).unref())])
    if (res.destroyed) return
    if (!db && (!url.pathname.startsWith('/__sandbox/') || url.pathname === '/__sandbox/enter')) return page(res, dress(await readFile(join(folders.pages, 'wait.html'), 'utf8'), 'wait', host, browser), { 'Retry-After': '3' })
    // The church may be exchanged at this very moment. Nobody would leave an error page here by themselves, so it tries again.
    if (site !== 'church' && url.pathname === '/__sandbox/enter') return enter(site, req, res, url, host, browser).catch(async error => {
      controls.log(`Signing a tab in did not work, trying again: ${error.stack}\n`)
      page(res, dress(await readFile(join(folders.pages, 'wait.html'), 'utf8'), 'wait', host, browser), { 'Retry-After': '3' })
    })
    if (site === 'app') {
      if (url.pathname === '/__sandbox/mail') return ownPage(res, 'mail.html', 'mail', host, browser, { who: browser.label, address: browser.email })
      if (url.pathname === '/__sandbox/mail.json') return mail(req, res, url, host, browser)
    }
    if (site === 'church') {
      const pay = /^\/__sandbox\/checkout\/(cs_test_[A-Za-z0-9]+)(?:\/(\w+))?$/.exec(url.pathname)
      if (pay) return checkout(req, res, pay[1], pay[2], host, browser)
      if (url.pathname === '/__sandbox/stripe') return stripePages(req, res, url, host, browser)
      if (!url.pathname.startsWith('/__sandbox/')) return pass(req, res, url, host, browser)
    }
    if (url.pathname.startsWith('/__sandbox/')) return plain(res, 404, 'Not here.')
    // The church app and libre.show: files, and their one page for every other address.
    const folder = site === 'show' ? folders.show : folders.app
    const mine = text => fromHouse(text.replaceAll(`http://${HOUSE}:${BUILT_FOR.app}`, places.house('app')).replaceAll(`http://${HOUSE}:${BUILT_FOR.show}`, places.house('show')), host)
    const adapt = (text, type) => /html/.test(type) ? dress(mine(text), site, host, browser) : mine(text)
    if (!folder) return plain(res, 404, 'libre.show was not built.')
    const fresh = readCookies(req.headers.cookie)[`sandbox_${site}`] !== run
    if (fresh && req.method === 'GET' && /text\/html/.test(req.headers.accept || '')) return send(res, 302, '', { Location: `/__sandbox/enter?to=${encodeURIComponent(req.url)}` })
    if (url.pathname !== '/' && await file(res, folder, url.pathname, adapt)) return
    if (extname(url.pathname) && !/text\/html/.test(req.headers.accept || '')) return plain(res, 404, 'Not here.')
    await file(res, folder, '/index.html', adapt)
  }
  const handler = site => (req, res) => { answer(site, req, res).catch(error => { controls.log(`${req.method} ${req.url}: ${error.stack}\n`); if (!res.headersSent) plain(res, 500, 'The sandbox stumbled. See sandbox/.data/sandbox.log.'); else res.destroy() }) }

  /** The practice Stripe's API, for the church server only. */
  async function stripeApi(req, res) {
    const url = new URL(req.url, 'http://stripe'), result = await stripe.api({ method: req.method, path: url.pathname, authorization: req.headers.authorization, idempotencyKey: req.headers['idempotency-key'], body: String(await readBody(req, 1024 * 1024)) })
    json(res, result.body, result.status)
  }

  const listening = [], sockets = new Set()
  let sent = 0
  const listen = (handle, port, address) => new Promise((resolve, reject) => { const server = http.createServer(handle); server.once('error', reject); server.on('connection', socket => { sockets.add(socket); socket.once('close', () => { sockets.delete(socket); sent += socket.bytesWritten }) }); server.listen(port, address, () => resolve(server)) })
  const sites = [['app', ports.app], ['church', ports.site], ['show', ports.show]]
  let shared = []
  return {
    tell, receiveMail, stripe,
    get run() { return run },
    /** Bytes answered since the start. */
    get sent() { return [...sockets].reduce((sum, socket) => sum + socket.bytesWritten, sent) },
    /** The church is open (again): this is its database, and every page belongs to this run. */
    open(database, id) { db = database; run = id; names.clear(); isOpen(); tell({ type: 'run' }) },
    close() { if (!db) return; db = null; agent.destroy(); opened = new Promise(resolve => { isOpen = resolve }) },
    async start() {
      if (places.online) listening.push(await listen(handler('app'), ports.app, '0.0.0.0'))
      for (const [site, port] of places.online ? [] : sites) {
        listening.push(await listen(handler(site), port, '127.0.0.1'))
        await listen(handler(site), port, '::1').then(server => listening.push(server), () => {})
      }
      listening.push(await listen((req, res) => { stripeApi(req, res).catch(() => json(res, { error: { message: 'The practice Stripe stumbled.' } }, 500)) }, ports.stripe, '127.0.0.1'))
    },
    /** Lets the network in, or not. Only the sandbox's own addresses are opened. */
    async share(addresses) {
      for (const server of shared) { server.close(); server.closeAllConnections() }
      shared = []
      for (const address of addresses) for (const [site, port] of sites) shared.push(await listen(handler(site), port, address))
    },
    async stop() { for (const server of [...listening, ...shared]) { server.close(); server.closeAllConnections() } agent.destroy() },
  }
}
