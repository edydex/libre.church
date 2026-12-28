// The front of sandbox.libre.church. It finds the practice church an address belongs to, starts its
// container when someone comes, stops it when nobody uses it, and keeps what was in it meanwhile.
//
//   Church      one for each practice church: its key, its container, and its saved archive
//   FrontDesk   one for all of them: how many are awake, how many are kept, and the hours used
import { DurableObject } from 'cloudflare:workers'
import { DESK, fits, kindOf, newCode, readName, sign } from './places.mjs'
import landing from './pages/landing.html'
import opening from './pages/opening.html'
import messagePage from './pages/message.html'
import look from './pages/look.css'

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
/** What keeps this from running up a bill. The numbers are in wrangler.jsonc. */
const limitsOf = env => Object.fromEntries(['AWAKE_AT_ONCE', 'IDLE_MINUTES', 'HOURS_A_DAY', 'HOURS_A_DAY_TOGETHER', 'HOURS_A_MONTH', 'GIGABYTES_A_MONTH', 'KEEP_DAYS', 'LIFE_DAYS', 'KEPT_AT_MOST', 'MEGABYTES_EACH', 'NEW_PER_VISITOR_A_DAY', 'NEW_A_DAY', 'SAVE_MINUTES', 'LOOK_SECONDS', 'VCPU', 'MEMORY_MIB', 'DISK_MB'].map(name => {
  const value = Number(env[name])
  if (!(value > 0)) throw new Error(`${name} is missing in wrangler.jsonc.`)
  return [name, value]
}))
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date())
const several = (count, one, many) => `${count} ${count === 1 ? one : many}`

const HTML = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
const page = (html, status = 200, headers = {}) => new Response(html, { status, headers: { ...HTML, ...headers } })
const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
const message = (title, text, status = 404) => page(messagePage.replace('<!--TITLE-->', title).replace('<!--TEXT-->', text), status)
const gone = () => message('This practice church is gone', 'Its days were over, someone deleted it, or the address is not complete. You can open a new one.')
const isOpen = env => env.OPEN === 'yes', CLOSED = 'Practice churches are switched off at the moment. Everything in them is kept.'
/** A page someone opened, not something a page asks for by itself. */
const isVisit = request => /text\/html/.test(request.headers.get('accept') ?? '') && !request.headers.get('rsc')
const cookieOf = request => /(?:^|;\s*)sandbox_church=([a-z2-7]{10})\.([a-z2-7]{10})(?:;|$)/.exec(request.headers.get('cookie') ?? '')
const cookieFor = (code, signature, seconds) => `sandbox_church=${code}.${signature}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${seconds}`

export default {
  async fetch(request, env) {
    const url = new URL(request.url), limits = limitsOf(env)
    if (url.protocol === 'http:') return Response.redirect(`https://${url.host}${url.pathname}${url.search}`, 301)
    if (url.pathname === '/look.css') return new Response(look, { headers: { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'max-age=300' } })
    if (url.pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n')
    const churchOf = code => env.CHURCH.get(env.CHURCH.idFromName(code)), front = env.FRONT_DESK.get(env.FRONT_DESK.idFromName('front desk'))
    // Numbers only, for "manage.mjs status". No addresses, nothing about anyone.
    if (url.hostname === DESK && url.pathname === '/status.json') return json({ open: isOpen(env), ...await front.report() })
    if (!isOpen(env)) return isVisit(request) ? message('Closed for now', CLOSED, 503) : json({ asleep: CLOSED }, 503)
    const visitor = request.headers.get('cf-connecting-ip') ?? ''
    if (!(await env.PACE.limit({ key: visitor })).success) return new Response('Too many requests. Wait a minute.', { status: 429, headers: { 'Retry-After': '60' } })
    const answer = await (async () => {
      if (url.hostname !== DESK) {
        const name = readName(url.hostname)
        return name ? churchOf(name.code).fetch(clean(request)) : gone()
      }
      const invited = /^\/join\/([a-z2-7]{10})\//.exec(url.pathname)
      if (invited) return churchOf(invited[1]).fetch(clean(request))
      const link = /^\/open\/([a-z2-7]{10})\/([a-z2-7]{10})$/.exec(url.pathname)
      if (link) return await churchOf(link[1]).isOwner(link[2]) ? new Response(null, { status: 303, headers: { Location: '/', 'Set-Cookie': cookieFor(link[1], link[2], limits.KEEP_DAYS * 86_400) } }) : gone()
      if (url.pathname === '/new' && request.method === 'POST') {
        if (request.headers.get('origin') !== `https://${DESK}`) return message('That did not work', 'Open a practice church from its own page.', 403)
        const code = newCode(), refused = await front.admit(visitor, env.CHURCH.idFromName(code).toString())
        if (refused) return message(refused.title, refused.text, 503)
        const signature = await churchOf(code).create(code)
        return new Response(null, { status: 303, headers: { Location: '/', 'Set-Cookie': cookieFor(code, signature, limits.KEEP_DAYS * 86_400) } })
      }
      const [, code, signature] = cookieOf(request) ?? []
      if (code) {
        const got = await churchOf(code).fetch(clean(request, { 'x-sandbox-key': signature }))
        if (!got.headers.has('x-sandbox-gone')) {
          if (url.pathname !== '/') return got
          // Every visit counts from the start again.
          const kept = new Response(got.body, got)
          kept.headers.append('Set-Cookie', cookieFor(code, signature, limits.KEEP_DAYS * 86_400))
          return kept
        }
      }
      if (url.pathname === '/') {
        const full = await front.full()
        return full ? message(full.title, full.text, 503) : page(landing)
      }
      return url.pathname.startsWith('/__sandbox/') ? json({ error: 'This practice church is gone. Reload the page.' }, 404) : gone()
    })()
    const back = new Response(answer.body, answer)
    // An address here is also a key, so it is never passed on to other websites or to search engines.
    back.headers.set('Referrer-Policy', 'same-origin')
    back.headers.set('X-Robots-Tag', 'noindex, nofollow')
    // Nothing in a practice church may leave a cookie for the real libre.church.
    const cookies = back.headers.getSetCookie()
    if (cookies.some(cookie => /;\s*domain=/i.test(cookie))) { back.headers.delete('Set-Cookie'); for (const cookie of cookies) back.headers.append('Set-Cookie', cookie.replace(/;\s*domain=[^;]*/gi, '')) }
    return back
  },
}
/** What the browser sent, without what only Cloudflare or this Worker may say, and without the visitor's address. */
function clean(request, extra = {}) {
  const headers = new Headers(request.headers)
  for (const name of [...headers.keys()]) if (/^(cf-|x-sandbox-|x-forwarded-|x-real-ip$|true-client-ip$|forwarded$)/.test(name)) headers.delete(name)
  for (const [name, value] of Object.entries(extra)) headers.set(name, value)
  return new Request(request, { headers, redirect: 'manual' })
}

export class Church extends DurableObject {
  limits = limitsOf(this.env)
  ready = false
  starting = null
  stopping = null
  problem = null
  sent = 0

  constructor(ctx, env) {
    super(ctx, env)
    if (ctx.container?.running) ctx.blockConcurrencyWhile(() => this.fuse().catch(() => {}))
  }
  /** Keeps the container between two looks when nobody asks for anything, and no longer: should the looks ever stop, so does it. */
  fuse() { return this.ctx.container.setInactivityTimeout(Math.max(3 * this.limits.LOOK_SECONDS * 1000, 60_000)) }

  get church() { return this.ctx.storage.kv.get('church') ?? null }
  /** Nothing is written once it is deleted. */
  keep(changes) { const { church } = this; if (church) this.ctx.storage.kv.put('church', { ...church, ...changes }) }
  get front() { return this.env.FRONT_DESK.get(this.env.FRONT_DESK.idFromName('front desk')) }

  /** Returns what its owner's browser keeps. */
  async create(code) {
    if (this.church) throw new Error('This code is taken.')
    const key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')
    this.ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS archive (turn INTEGER NOT NULL, part INTEGER NOT NULL, body BLOB NOT NULL, PRIMARY KEY (turn, part))')
    this.ctx.storage.kv.put('church', { key, code, created: Date.now(), used: Date.now(), awake: false, turn: null, changes: null, saved: null, day: today(), seconds: 0, why: null })
    await this.ctx.storage.setAlarm(Date.now() + this.limits.KEEP_DAYS * DAY)
    return sign(key, 'desk')
  }
  isOwner(signature) { const { church } = this; return Boolean(church && fits(church.key, 'desk', signature)) }

  // ── Requests ──────────────────────────────────────────────────────────────────────────────────
  async fetch(request) {
    const { church } = this, url = new URL(request.url), desk = url.hostname === DESK
    // The Worker shows its first page to a browser whose church is gone, or that never had this key.
    if (!church) return desk ? new Response(null, { status: 404, headers: { 'x-sandbox-gone': '1' } }) : gone()
    const owner = desk && fits(church.key, 'desk', request.headers.get('x-sandbox-key') ?? '')
    if (desk && !owner && !url.pathname.startsWith('/join/')) return new Response(null, { status: 404, headers: { 'x-sandbox-gone': '1' } })
    if (!desk && !kindOf(church.key, readName(url.hostname))) return gone()
    // What changes something must come from the desk's own page.
    const mine = owner && (request.method === 'GET' || request.headers.get('origin') === url.origin)

    if (url.pathname === '/__sandbox/here') { this.used(); return new Response(null, { status: 204 }) }
    if (url.pathname === '/__sandbox/awake') { const state = await this.state(); return json({ ready: state === 'ready', error: state === 'asleep' ? this.problem : null }) }
    if (url.pathname === '/__sandbox/wake' && request.method === 'POST') { this.used(); await this.wake(); return this.problem ? json({ error: this.problem }) : json({ ready: true }) }
    if (mine && url.pathname === '/__sandbox/link') return json({ link: `https://${DESK}/open/${church.code}/${sign(church.key, 'desk')}` })
    if (mine && url.pathname === '/__sandbox/delete' && request.method === 'POST') { await this.erase(); return new Response('{}', { headers: { 'Content-Type': 'application/json', 'Set-Cookie': cookieFor(church.code, sign(church.key, 'desk'), 0) } }) }

    const visit = isVisit(request)
    if (visit) this.used()
    if (await this.state() !== 'ready') {
      if (visit) { this.ctx.waitUntil(this.wake()); return page(opening) }
      // A page that is still loading waits a little. One that was left open does not wake it.
      if (!this.starting) return json({ asleep: this.why() }, 503)
      await this.starting
      if (!this.ready) return json({ asleep: this.why() }, 503)
    }
    try {
      const inside = new Request(`http://${url.host}${url.pathname}${url.search}`, request)
      inside.headers.delete('x-sandbox-key')
      if (owner) inside.headers.set('x-sandbox-owner', '1')
      return await this.door.fetch(inside)
    } catch (error) {
      if (this.ctx.container.running) throw error
      this.ready = false
      return visit ? page(opening) : json({ asleep: this.why() }, 503)
    }
  }
  get door() { return this.ctx.container.getTcpPort(8080) }
  control(path, init) { return this.ctx.container.getTcpPort(8090).fetch(`http://church${path}`, init) }
  why() { return this.problem ?? this.church?.why ?? 'It went to sleep. Everything in it was kept.' }
  /** Somebody is really here. Only this keeps it awake: pages that refresh by themselves do not count. */
  used() { if (Date.now() - this.church.used > 5_000) this.keep({ used: Date.now() }) }

  async state() {
    if (this.stopping) return 'asleep'
    if (this.starting) return 'starting'
    if (!this.ctx.container.running) { this.ready = false; return 'asleep' }
    // This object may have been moved while the container went on.
    if (!this.ready && this.church.awake) this.ready = await this.control('/status').then(answer => answer.json()).then(status => status.ready, () => false)
    return this.ready ? 'ready' : 'asleep'
  }

  // ── Waking up and going to sleep ──────────────────────────────────────────────────────────────
  wake() {
    return this.starting ??= (async () => {
      await this.stopping
      if (this.ready && this.ctx.container.running) { this.problem = null; return }
      this.problem = await this.start().catch(async error => {
        console.error(`A practice church did not start: ${error.message}`)
        await this.ctx.container.destroy().catch(() => {})
        // It ran for a moment, and that counts too.
        if (this.church?.awake) await this.asleep(null)
        return 'It did not start. Nothing was lost. Try again in a minute.'
      })
      if (this.problem && !this.church?.awake) await this.front.give(this.ctx.id.toString())
    })().finally(() => { this.starting = null })
  }
  /** Returns why not, or null. */
  async start() {
    const { limits } = this, church = this.church, began = Date.now()
    if (!isOpen(this.env)) return CLOSED
    if (church.day === today() && church.seconds >= limits.HOURS_A_DAY * 3600) return `This practice church was awake for ${several(limits.HOURS_A_DAY, 'hour', 'hours')} today, the most for one day. Everything in it is kept: come back tomorrow.`
    const refused = await this.front.take(this.ctx.id.toString())
    if (refused) return refused.text
    const { container } = this.ctx
    this.sent = 0
    if (!container.running) container.start({ image: container.images.base, instance: { vcpu: limits.VCPU, memoryMib: limits.MEMORY_MIB, diskMb: limits.DISK_MB }, enableInternet: false, 
      env: { SANDBOX_CODE: church.code, SANDBOX_KEY: church.key, SANDBOX_MEGABYTES: String(limits.MEGABYTES_EACH), SANDBOX_MOST_SECONDS: String(Math.ceil(limits.HOURS_A_DAY * 3600 + 5 * limits.LOOK_SECONDS + 300)) } })
    await this.fuse()
    // From here it costs something, so the clock runs and the alarm looks after it.
    this.keep({ awake: true, counted: Date.now(), why: null })
    await this.ctx.storage.setAlarm(Date.now() + limits.LOOK_SECONDS * 1000)
    let ended = null
    container.monitor().then(() => { ended = 'it stopped' }, error => { ended = error.message }).finally(() => { this.ready = false })
    for (const until = Date.now() + 60_000; ; await new Promise(resolve => setTimeout(resolve, 250))) {
      if (ended || Date.now() > until) throw new Error(ended ?? 'there was no answer')
      if (await this.control('/status').then(answer => answer.ok, () => false)) break
    }
    const up = Date.now()
    const answer = await this.control(church.turn === null ? '/open' : '/open?kept', { method: 'POST', body: church.turn === null ? null : this.archive(church.turn) })
    if (!answer.ok) throw new Error((await answer.json().catch(() => ({}))).error ?? `answer ${answer.status}`)
    // Somebody may have stopped it meanwhile.
    if (!this.church) throw new Error('it was deleted')
    this.ready = true
    console.log(`A practice church opened: container ${up - began} ms, church ${Date.now() - up} ms${church.turn === null ? '' : ', as it was left'}.`)
    return null
  }
  archive(turn) {
    let part = 0
    const { sql } = this.ctx.storage
    return new ReadableStream({ pull(controller) {
      const [row] = sql.exec('SELECT body FROM archive WHERE turn = ? AND part = ?', turn, part++).toArray()
      if (row) controller.enqueue(new Uint8Array(row.body)); else controller.close()
    } })
  }
  /** Fetches everything in the church and keeps it here, in place of what was kept before. */
  async save() {
    const { sql } = this.ctx.storage, turn = (this.church.turn ?? 0) + 1, answer = await this.control('/archive')
    if (!answer.ok) throw new Error(`the archive was not made (${answer.status})`)
    sql.exec('DELETE FROM archive WHERE turn = ?', turn)
    let part = 0, size = 0, waiting = [], held = 0
    const put = () => { if (!held) return; const body = new Uint8Array(held); let at = 0; for (const piece of waiting) { body.set(piece, at); at += piece.length } sql.exec('INSERT INTO archive (turn, part, body) VALUES (?, ?, ?)', turn, part++, body); waiting = []; held = 0 }
    if (Number(answer.headers.get('content-length')) > (this.limits.MEGABYTES_EACH + 20) * 1e6) { await answer.body.cancel(); throw new Error('it grew too large to keep') }
    for await (const piece of answer.body) { waiting.push(piece); held += piece.length; size += piece.length; if (held >= 1_000_000) put() }
    put()
    if (size !== Number(answer.headers.get('content-length'))) throw new Error('the archive came only in part')
    this.ctx.storage.transactionSync(() => { this.keep({ turn, changes: answer.headers.get('x-changes'), saved: Date.now() }); sql.exec('DELETE FROM archive WHERE turn <> ?', turn) })
    console.log(`A practice church was saved: ${(size / 1e6).toFixed(1)} MB.`)
  }
  sleep(why) {
    this.problem = null
    return this.stopping ??= (async () => {
      this.ready = false
      // Twice, because what is not saved now is lost.
      await this.save().catch(() => this.save()).catch(error => { console.error(`A practice church was not saved: ${error.message}`); why = `${why} The last few minutes could not be kept.` })
      await this.ctx.container.destroy().catch(() => {})
      await this.asleep(why)
    })().finally(() => { this.stopping = null })
  }
  async asleep(why) {
    if (!this.church) return
    this.count()
    this.keep({ awake: false, why })
    await this.front.give(this.ctx.id.toString(), this.unspent())
    await this.ctx.storage.setAlarm(this.end)
  }
  /** When it is deleted: some days after the last visit, and at the latest some weeks after it was opened. */
  get end() { const { used, created } = this.church, { limits } = this; return Math.min(used + limits.KEEP_DAYS * DAY, created + limits.LIFE_DAYS * DAY) }
  /** Adds the time since the last look to today's. */
  count() {
    const church = this.church, now = Date.now(), seconds = Math.max(0, (now - church.counted) / 1000)
    this.keep({ counted: now, day: today(), seconds: (church.day === today() ? church.seconds : 0) + seconds, unspent: (church.unspent ?? 0) + seconds })
  }
  unspent() { const { unspent } = this.church; this.keep({ unspent: 0 }); return unspent ?? 0 }

  /** Every minute while awake: is anyone here, is there time left, was something saved? While asleep: delete it when its days are over. */
  async alarm() {
    const { limits } = this, church = this.church
    if (!church) return
    if (!church.awake) {
      return Date.now() >= this.end ? this.erase() : this.ctx.storage.setAlarm(this.end)
    }
    await this.ctx.storage.setAlarm(Date.now() + limits.LOOK_SECONDS * 1000)
    if (this.starting || this.stopping) return
    if (await this.state() !== 'ready') { await this.ctx.container.destroy().catch(() => {}); return this.asleep('It stopped unexpectedly. Everything up to a few minutes before was kept.') }
    this.count()
    const status = await this.control('/status').then(answer => answer.json(), () => ({})), bytes = Math.max(0, (status.sent ?? 0) - this.sent)
    this.sent = status.sent ?? this.sent
    const left = await this.front.spend(this.ctx.id.toString(), this.unspent(), bytes), { used, day, seconds } = this.church
    if (!isOpen(this.env)) return this.sleep(CLOSED)
    if (Date.now() >= church.created + limits.LIFE_DAYS * DAY) return this.erase()
    if (Date.now() - used >= limits.IDLE_MINUTES * MINUTE) return this.sleep('Nobody used it for a while, so it went to sleep. Everything is as you left it.')
    if (day === today() && seconds >= limits.HOURS_A_DAY * 3600) return this.sleep(`It was awake for ${several(limits.HOURS_A_DAY, 'hour', 'hours')} today, the most for one day. Everything is kept.`)
    if (!left) return this.sleep('Practice churches are full for now: their hours are used up. Everything is kept.')
    // The computer under it is about to be switched off: carry on in another container.
    if (status.leaving) { await this.sleep('It moved to another computer.'); return this.wake() }
    if (status.changes && status.changes !== church.changes && Date.now() - Math.max(church.saved ?? 0, church.created) >= limits.SAVE_MINUTES * MINUTE) await this.save().catch(error => console.error(`A practice church was not saved: ${error.message}`))
  }
  async erase() {
    this.ready = false
    if (this.ctx.container.running) await this.ctx.container.destroy().catch(() => {})
    if (this.church?.awake) this.count()
    await this.front.forget(this.ctx.id.toString(), this.church ? this.unspent() : 0)
    await this.ctx.storage.deleteAlarm()
    await this.ctx.storage.deleteAll()
  }
}

/** Longer than any month, so no invoice ever covers more than one of these. */
const WINDOW = 32

export class FrontDesk extends DurableObject {
  limits = limitsOf(this.env)
  constructor(ctx, env) {
    super(ctx, env)
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS awake (church TEXT PRIMARY KEY, until INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS kept (church TEXT PRIMARY KEY, opened INTEGER NOT NULL, visitor TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS days (day TEXT PRIMARY KEY, seconds REAL NOT NULL, bytes REAL NOT NULL)`)
  }
  one(query, ...values) { return this.ctx.storage.sql.exec(query, ...values).toArray()[0] }
  since(days) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(Date.now() - days * DAY) }
  /** Seconds awake and bytes sent, all churches together, in the last so many days. */
  spent(days) { return this.one('SELECT COALESCE(sum(seconds), 0) AS seconds, COALESCE(sum(bytes), 0) AS bytes FROM days WHERE day > ?', this.since(days)) }
  awake(except = '') { this.ctx.storage.sql.exec('DELETE FROM awake WHERE until < ?', Date.now()); return this.one('SELECT count(*) AS count FROM awake WHERE church <> ?', except).count }

  /** What the page says when the hours are used up, or null. Opening one takes some time left to use it; staying awake does not. */
  full(staying = false) {
    const { limits } = this, month = this.spent(WINDOW)
    // Those awake may run until the next look, so that much is held back for each.
    const held = (this.awake() + 1) * limits.LOOK_SECONDS + (staying ? 0 : limits.IDLE_MINUTES * 60)
    if (month.seconds + held >= limits.HOURS_A_MONTH * 3600 || month.bytes >= limits.GIGABYTES_A_MONTH * 1e9) {
      const first = this.one('SELECT day FROM days WHERE day > ? AND seconds > 60 ORDER BY day', this.since(WINDOW))?.day
      const when = first && new Date(Date.parse(`${first}T12:00:00Z`) + WINDOW * DAY).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })
      return { title: 'Full this month', text: `Practice churches have a number of hours for each month, and they are used up.${when ? ` There is room again from ${when}.` : ''}` }
    }
    if (this.spent(1).seconds + held >= limits.HOURS_A_DAY_TOGETHER * 3600) return { title: 'Full today', text: 'Practice churches have a number of hours for each day, and today’s are used up. Come back tomorrow.' }
    return null
  }
  room(church) {
    return this.full() ?? (this.awake(church) >= this.limits.AWAKE_AT_ONCE ? { title: 'Full right now', text: 'All practice churches are in use right now. Try again in a few minutes.' } : null)
  }
  /** May this visitor open another practice church? Returns why not, or null. */
  async admit(address, church) {
    const { sql } = this.ctx.storage, { limits } = this, yesterday = Date.now() - DAY
    // Visitors are told apart for a day, without keeping their address.
    let salt = this.ctx.storage.kv.get('salt')
    if (salt?.day !== today()) this.ctx.storage.kv.put('salt', salt = { day: today(), text: crypto.randomUUID() })
    const network = address.includes(':') ? address.split(':').slice(0, 4).join(':') : address
    const visitor = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt.text + network))).toString('base64url')
    sql.exec('DELETE FROM kept WHERE opened < ?', Date.now() - (limits.LIFE_DAYS + 1) * DAY)
    const refused = this.room('')
    if (refused) return refused
    if (this.one('SELECT count(*) AS count FROM kept WHERE visitor = ? AND opened > ?', visitor, yesterday).count >= limits.NEW_PER_VISITOR_A_DAY) return { title: 'Not another one today', text: 'You opened several practice churches today. Come back tomorrow for a new one.' }
    if (this.one('SELECT count(*) AS count FROM kept WHERE opened > ?', yesterday).count >= limits.NEW_A_DAY || this.one('SELECT count(*) AS count FROM kept').count >= limits.KEPT_AT_MOST) return { title: 'Full right now', text: 'Too many practice churches are kept at the moment. Come back in a few days.' }
    sql.exec('INSERT INTO kept (church, opened, visitor) VALUES (?, ?, ?)', church, Date.now(), visitor)
    return null
  }
  /** A church wants to wake up. Returns why not, or null; its place is then taken until it gives it back or falls silent. */
  take(church) {
    const refused = this.room(church)
    if (!refused) this.hold(church)
    return refused
  }
  hold(church) { this.ctx.storage.sql.exec('INSERT INTO awake (church, until) VALUES (?, ?) ON CONFLICT (church) DO UPDATE SET until = excluded.until', church, Date.now() + 5 * this.limits.LOOK_SECONDS * 1000) }
  add(seconds, bytes = 0) { this.ctx.storage.sql.exec('INSERT INTO days (day, seconds, bytes) VALUES (?, ?, ?) ON CONFLICT (day) DO UPDATE SET seconds = seconds + excluded.seconds, bytes = bytes + excluded.bytes', today(), seconds, bytes) }
  /** Still awake: counts its time and what it sent. False when it has to stop. */
  spend(church, seconds, bytes) { this.hold(church); this.add(seconds, bytes); return !this.full(true) }
  give(church, seconds = 0) { this.ctx.storage.sql.exec('DELETE FROM awake WHERE church = ?', church); if (seconds) this.add(seconds) }
  /** It was deleted. */
  forget(church, seconds) { this.give(church, seconds); this.ctx.storage.sql.exec('DELETE FROM kept WHERE church = ?', church) }
  report() {
    const { limits } = this, month = this.spent(WINDOW), hours = seconds => Math.round(seconds / 36) / 100
    return { awake: this.awake(), awakeAtMost: limits.AWAKE_AT_ONCE, hoursToday: hours(this.spent(1).seconds), hoursTodayAtMost: limits.HOURS_A_DAY_TOGETHER, hoursInLast32Days: hours(month.seconds), hoursAtMost: limits.HOURS_A_MONTH,
      gigabytesSent: Math.round(month.bytes / 1e7) / 100, gigabytesAtMost: limits.GIGABYTES_A_MONTH, kept: this.one('SELECT count(*) AS count FROM kept').count, keptAtMost: limits.KEPT_AT_MOST, full: this.full()?.title ?? null }
  }
}
