// The desk: tabs for each person, side by side if wanted, and what goes on around them.
const $ = selector => document.querySelector(selector)
const make = (tag, props = {}, ...children) => { const element = Object.assign(document.createElement(tag), props); element.append(...children.filter(child => child !== null && child !== undefined)); return element }
const ask = async (path, body) => {
  const answer = await fetch(`/__sandbox/${path}`, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const result = await answer.json().catch(() => ({}))
  if (result.asleep) throw Object.assign(new Error('The practice church is asleep.'), { asleep: result.asleep })
  if (!answer.ok) throw new Error(result.error || 'The sandbox did not answer. Is it still running?')
  return result
}
let toastTimer = null
function toast(text) { const box = $('.toast'); box.textContent = text; box.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { box.hidden = true }, 6000) }
const guard = work => async (...args) => { try { return await work(...args) } catch (error) { toast(error.message) } }

let state = await ask('state')
document.body.classList.toggle('online', Boolean(state.online))
/** Everyone's own addresses: `state.sites` has a star where the person's name goes. */
const origins = key => Object.fromEntries(Object.entries(state.sites).map(([site, address]) => [site, address.replace('*', state.names?.[key] ?? key)]))
const siteOf = href => { const { origin } = new URL(href); return Object.keys(state.sites).find(site => { const [start, end] = state.sites[site].split('*'); return origin.startsWith(start) && origin.endsWith(end) }) }
const personOf = key => state.people.find(person => person.key === key) ?? { key, label: `Guest ${Number(key.slice(3))}`, member: false, about: '' }

// ── Tabs ───────────────────────────────────────────────────────────────────────────────────────
const SAVED = 'desk:v1'
const stage = $('.stage'), tabs = []
let view = 2, slots = [], slot = 0, feedShown = true, made = 0

/** The addresses people know, for the address bar. */
const NAMES = { app: 'libre.church', church: 'practice.church', show: 'libre.show' }
function shownAddress(href) {
  const url = new URL(href), site = siteOf(href)
  if (url.pathname === '/__sandbox/mail') return 'Mail'
  if (url.pathname.startsWith('/__sandbox/checkout')) return 'Card payment (practice Stripe)'
  if (url.pathname === '/__sandbox/stripe') return 'Stripe (practice)'
  if (url.pathname === '/__sandbox/enter') return NAMES[site]
  return NAMES[site] + (url.pathname === '/' ? '' : url.pathname) + url.search
}
/** What someone typed, as an address of this tab's person. */
function typedAddress(text, tab) {
  const clean = text.trim(), sites = origins(tab.who)
  const known = Object.entries(NAMES).find(([, name]) => clean.replace(/^https?:\/\//, '').startsWith(name))
  if (known) return sites[known[0]] + (clean.replace(/^https?:\/\//, '').slice(known[1].length) || '/')
  try { const url = new URL(clean), site = siteOf(clean); if (site) return sites[site] + url.pathname + url.search + url.hash } catch { /* a path */ }
  return new URL(clean.startsWith('/') ? clean : `/${clean}`, tab.href).href
}
/** Pages made for a computer get at least this width, and shrink to fit. */
const comfortable = href => { const site = siteOf(href); return site === 'app' ? 0 : /^\/(admin|__sandbox\/stripe)/.test(new URL(href).pathname) || site === 'show' ? 1080 : 0 }

function addTab({ who, href, size = null, slotIndex = slot, quiet = false }) {
  const person = personOf(who), id = `t${Date.now().toString(36)}${made++}`
  const tab = { id, who, href, title: '', size: size ?? (siteOf(href) === 'app' && !href.includes('__sandbox') && who !== 'admin' ? 'phone' : 'computer'), back: false, forward: false, pages: [], page: -1, moving: false }
  const button = (text, label, click) => make('button', { type: 'button', textContent: text, title: label, ariaLabel: label, onclick: click })
  tab.backButton = button('←', 'Back', () => tell(tab, { kind: 'back' }))
  tab.forwardButton = button('→', 'Forward', () => tell(tab, { kind: 'forward' })); tab.forwardButton.className = 'forward'
  tab.address = make('input', { spellcheck: false, autocomplete: 'off', ariaLabel: `Address, ${person.label}`, onfocus: () => tab.address.select() })
  tab.sizeButton = button('', '', () => { tab.size = tab.size === 'phone' ? 'computer' : 'phone'; arrange() })
  tab.mailButton = button('Mail', `${person.label}’s mail`, () => openMail(tab))
  tab.away = make('a', { textContent: '↗', title: 'Open in a window of its own', ariaLabel: 'Open in a window of its own', target: '_blank' })
  tab.frame = make('iframe', { name: id, title: person.label, allow: 'clipboard-write; fullscreen' })
  tab.view = make('div', { className: 'view' }, tab.frame)
  tab.win = make('section', { className: 'win', ariaLabel: person.label },
    make('div', { className: 'bar' }, tab.backButton, tab.forwardButton, button('⟳', 'Reload', () => { tab.moving = true; tell(tab, { kind: 'reload' }) }), make('span', { className: 'who', textContent: person.label, title: [person.name, person.about].filter(Boolean).join(': ') }),
      make('form', { onsubmit: event => { event.preventDefault(); goTo(tab, typedAddress(tab.address.value, tab)); tab.address.blur() } }, tab.address), tab.mailButton, tab.sizeButton, tab.away), tab.view)
  tab.win.addEventListener('pointerdown', () => focusTab(tab), true)
  tab.head = make('div', { className: 'tab' }, make('button', { type: 'button', className: 'name', role: 'tab', onclick: () => show(tab), title: [person.name, person.about].filter(Boolean).join(': ') }, make('b', { textContent: person.label }), make('span')),
    make('button', { type: 'button', className: 'shut', textContent: '×', title: 'Close tab', ariaLabel: `Close ${person.label}`, onclick: () => shut(tab) }))
  tabs.push(tab); $('.tabs').append(tab.head); stage.append(tab.win)
  new ResizeObserver(() => fit(tab)).observe(tab.view)
  tab.frame.src = href
  if (!quiet) { slots[slotIndex] = id; slot = slotIndex }
  arrange()
  return tab
}
function shut(tab) {
  tabs.splice(tabs.indexOf(tab), 1); tab.head.remove(); tab.win.remove()
  slots = slots.map(id => id === tab.id ? null : id)
  arrange()
}
const find = id => tabs.find(tab => tab.id === id)
const show = tab => { const seen = slots.slice(0, view).indexOf(tab.id); if (seen >= 0) slot = seen; else slots[slot] = tab.id; arrange() }
const focusTab = tab => { const seen = slots.slice(0, view).indexOf(tab.id); if (seen >= 0 && seen !== slot) { slot = seen; arrange() } }
const goTo = (tab, href) => { tab.frame.src = href }
const tell = (tab, message) => tab.frame.contentWindow?.postMessage({ sandbox: true, ...message }, '*')

/** Puts the chosen tabs in view. The others stay open behind them. */
function arrange() {
  if (slot >= view) slot = 0
  slots.length = Math.max(slots.length, view)
  // An empty place takes the next tab that is not in view yet.
  for (let index = 0; index < view; index++) if (!find(slots[index])) slots[index] = tabs.find(tab => !slots.slice(0, view).includes(tab.id))?.id ?? null
  const seen = slots.slice(0, view)
  layOut(seen.map(find).filter(Boolean))
  for (const tab of tabs) {
    const at = seen.indexOf(tab.id)
    tab.win.classList.toggle('shown', at >= 0); tab.win.style.order = at
    tab.win.classList.toggle('now', at === slot); tab.head.classList.toggle('seen', at >= 0); tab.head.classList.toggle('now', at === slot)
    tab.head.firstChild.setAttribute('aria-selected', at === slot)
    tab.win.inert = at < 0
    fit(tab)
  }
  $('.empty')?.remove()
  if (!tabs.length) stage.append(make('p', { className: 'empty', textContent: 'No tabs are open. Press + to open one.' }))
  for (const button of document.querySelectorAll('[data-view]')) if (button.tagName === 'BUTTON') button.setAttribute('aria-pressed', Number(button.dataset.view) === view)
  save()
}
/** Phones take a phone's width and computers the rest. Four stand in a row when they are mostly phones, or two by two. */
function layOut(seen) {
  const phones = seen.filter(tab => tab.size === 'phone').length, row = seen.length < 3 || (phones >= 3 && stage.clientWidth >= 1000)
  stage.dataset.view = seen.length < 2 ? 1 : view
  const column = tab => seen.length < 3 ? tab.size === 'phone' && phones < seen.length ? 'minmax(0, 430px)' : 'minmax(0, 1fr)' : tab.size === 'phone' ? 'minmax(0, 3fr)' : 'minmax(0, 5fr)'
  stage.style.gridTemplate = row ? `minmax(0, 1fr) / ${seen.map(column).join(' ') || '1fr'}` : 'minmax(0, 1fr) minmax(0, 1fr) / minmax(0, 1fr) minmax(0, 1fr)'
}
new ResizeObserver(() => layOut(slots.slice(0, view).map(find).filter(Boolean))).observe(stage)
/** A phone's width, or the whole place (shrunk when a page needs more room). */
function fit(tab) {
  const { clientWidth: width, clientHeight: height } = tab.view
  if (!width || !height) return
  const phone = tab.size === 'phone', wanted = phone ? (width < 460 ? Math.min(430, Math.max(375, width)) : 390) : Math.max(width, comfortable(tab.href))
  const scale = phone ? Math.min(1, width / wanted, Math.max(0.72, height / 660)) : width / wanted
  Object.assign(tab.frame.style, { width: `${wanted}px`, height: `${height / scale}px`, transform: scale === 1 ? '' : `scale(${scale})`, left: `${Math.max(0, Math.round((width - wanted * scale) / 2))}px`, top: '0' })
  tab.view.classList.toggle('phone', phone)
  tab.sizeButton.innerHTML = tab.size === 'phone' ? '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4.5" width="18" height="12" rx="1.5"/><path d="M8.5 20h7M12 16.5V20"/></svg>' : '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M10.8 18.6h2.4"/></svg>'
  tab.sizeButton.title = tab.sizeButton.ariaLabel = tab.size === 'phone' ? 'Show as on a computer' : 'Show as on a phone'
}
function draw(tab) {
  if (document.activeElement !== tab.address) tab.address.value = shownAddress(tab.href)
  tab.backButton.disabled = !(tab.back || tab.page > 0); tab.forwardButton.disabled = !(tab.forward || tab.page < tab.pages.length - 1)
  tab.away.href = tab.href
  tab.head.querySelector('.name span').textContent = shownAddress(tab.href)
  const count = state.unread?.[tab.who] ?? 0
  tab.mailButton.replaceChildren('Mail', ...(count ? [' ', make('span', { className: 'count', textContent: count })] : []))
}
function openMail(tab) {
  const href = `${origins(tab.who).app}/__sandbox/mail`, already = tabs.find(item => item.who === tab.who && item.href.startsWith(href))
  if (already) show(already); else addTab({ who: tab.who, href, size: tab.size })
}
function save() {
  try { localStorage.setItem(SAVED, JSON.stringify({ view, slot, feedShown, slots: slots.map(id => tabs.findIndex(tab => tab.id === id)), tabs: tabs.map(({ who, href, size }) => ({ who, href, size })) })) } catch { /* private window */ }
}

window.addEventListener('message', event => {
  const tab = event.data?.sandbox && tabs.find(item => item.frame.contentWindow === event.source)
  if (!tab || !Object.values(origins(tab.who)).includes(event.origin)) return
  const message = event.data
  if (message.kind === 'focus') return focusTab(tab)
  if (message.kind === 'open') return void addTab({ who: tab.who, href: message.href, size: comfortable(message.href) ? 'computer' : tab.size })
  if (message.kind === 'load') {
    // A new page in this tab: remember it, unless Back, Forward or a reload brought it.
    if (tab.moving || message.again) tab.pages[Math.max(0, tab.page)] = message.href
    else tab.pages.splice(++tab.page, Infinity, message.href)
    tab.page = Math.max(0, tab.page); tab.moving = false; tab.back = tab.forward = false; tab.href = message.href
  }
  if (message.kind === 'at') { Object.assign(tab, { href: message.href, title: message.title, back: message.back, forward: message.forward }); tab.pages[tab.page] = message.href; fit(tab) }
  if (message.kind === 'leave-back' || message.kind === 'leave-forward') {
    const next = tab.page + (message.kind === 'leave-back' ? -1 : 1)
    if (tab.pages[next]) { tab.page = next; tab.moving = true; goTo(tab, tab.pages[next]) }
  }
  draw(tab); save()
})

// ── Activity and keeping up ────────────────────────────────────────────────────────────────────
const time = at => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
const line = (item, fresh = false) => make('li', { className: fresh ? 'new' : '' }, make('small', { textContent: time(item.at) }), make('b', { textContent: item.label }), ` ${item.text}`)
function drawFeed() {
  $('.feed').hidden = !feedShown; $('#feed').setAttribute('aria-pressed', feedShown)
  $('.feed ol').replaceChildren(...(state.activity.length ? state.activity.map(item => line(item)) : [make('li', { className: 'soft', textContent: 'What people do shows here as it happens.' })]))
}
async function follow() {
  let since = state.n
  for (;;) {
    try {
      const news = await ask(`live?run=${state.run}&since=${since}`)
      if (news.run !== state.run) {
        state = await ask('state'); since = state.n
        tabs.forEach(tab => { tab.moving = true; tell(tab, { kind: 'news', events: [{ type: 'run' }] }) })
        drawFeed(); tabs.forEach(draw); continue
      }
      since = news.n
      if (!news.events.length) continue
      for (const event of news.events) {
        if (event.type === 'activity') { if (!state.activity.length) $('.feed ol').replaceChildren(); state.activity.unshift(event.item); $('.feed ol').prepend(line(event.item, true)) }
        if (event.type === 'problem') toast(event.text)
      }
      tabs.forEach(tab => tell(tab, { kind: 'news', events: news.events.filter(event => event.type !== 'mail' || event.who === tab.who || tab.href.includes('/__sandbox/mail')) }))
      if (news.events.some(event => event.type === 'mail' || event.type === 'read')) { state.unread = await ask('unread'); tabs.forEach(draw) }
    } catch (error) { if (error.asleep) await asleep(error.asleep); else await new Promise(resolve => setTimeout(resolve, 1500)) }
  }
}
// ── Only at sandbox.libre.church: a church nobody uses goes to sleep ───────────────────────────
/** Says so over the whole desk, until someone wakes it. Every tab is then as it was. */
function asleep(why) {
  const box = $('#d-asleep'), button = $('#wake'), said = $('#why')
  said.textContent = why; button.disabled = false; button.textContent = 'Wake it up'
  if (!box.open) box.showModal()
  return new Promise(resolve => {
    button.onclick = async () => {
      button.disabled = true; button.textContent = 'Waking up…'
      const answer = await fetch('/__sandbox/wake', { method: 'POST' }).then(got => got.json(), () => ({ error: 'There was no answer. Try again.' }))
      if (answer.error) { said.textContent = answer.error; button.disabled = false; button.textContent = 'Try again'; return }
      box.close(); resolve()
    }
  })
}
if (state.online) {
  $('#d-asleep').addEventListener('cancel', event => event.preventDefault())
  let told = Date.now()
  const here = () => { if (Date.now() - told > 60_000) { told = Date.now(); fetch('/__sandbox/here', { method: 'POST', keepalive: true }).catch(() => {}) } }
  for (const kind of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(kind, here, { capture: true, passive: true })
  $('#remove').onclick = guard(async () => { if (confirm('Delete this practice church and everything in it?')) { await ask('delete', {}); location.assign('/') } })
  $('#elsewhere').onclick = guard(async () => { await navigator.clipboard.writeText((await ask('link')).link); toast('Copied. Whoever opens this link gets this desk, with every tab.') })
}

// ── Dialogs ────────────────────────────────────────────────────────────────────────────────────
for (const dialog of document.querySelectorAll('dialog')) dialog.addEventListener('click', event => { if (event.target === dialog && dialog.id !== 'd-asleep') dialog.close() })
$('#new').onclick = () => {
  const open = (who, href) => () => { $('#d-new').close(); addTab({ who, href }) }
  const guests = tabs.flatMap(tab => /^gst\d\d$/.exec(tab.who) ? [Number(tab.who.slice(3))] : []), next = `gst${String(Math.max(1, ...guests) + 1).padStart(2, '0')}`
  const pages = (who, member) => [['App', origins(who).app + '/'], ...(member ? [['Workspace', origins(who).church + '/admin']] : []), ['Website', origins(who).church + '/'], ...(state.hasShow && who === 'admin' ? [['libre.show', origins(who).show + '/'], ['Stripe', origins(who).church + '/__sandbox/stripe']] : who === 'admin' || who === 'money' ? [['Stripe', origins(who).church + '/__sandbox/stripe']] : [])]
  const row = (who, label, about, member) => make('tr', {}, make('th', { scope: 'row' }, make('b', { textContent: label }), make('span', { className: 'soft', textContent: about })), make('td', {}, ...pages(who, member).map(([text, href]) => make('button', { type: 'button', textContent: text, ariaLabel: `${text}, ${label}`, onclick: open(who, href) }))))
  $('#d-new tbody').replaceChildren(...state.people.flatMap(person => [row(person.key, person.name ? `${person.label}: ${person.name}` : person.label, person.about, person.member), ...(person.key === 'guest' ? [row(next, 'Another guest', 'Someone else’s phone or computer.', false)] : [])]))
  $('#d-new').showModal()
}
for (const button of document.querySelectorAll('.views button')) button.onclick = () => {
  // The tab in use stays in view when there is room for fewer.
  const current = slots[slot]; view = Number(button.dataset.view)
  if (slot >= view) { slots[0] = current; slot = 0 }
  arrange()
}
$('#feed').onclick = () => { feedShown = !feedShown; drawFeed(); save() }
$('#help').onclick = () => $('#d-help').showModal()

function drawPhones() {
  const { open, addresses } = state.network
  $('#share').checked = open; $('#share-on').hidden = !open; $('#share-off').hidden = open
  if (!open) return
  if (!$('#join-as').options.length) $('#join-as').append(...state.people.map(person => make('option', { value: person.key, textContent: person.name ? `${person.label}: ${person.name}` : person.label })))
  const which = $('#which-address')
  if (state.online) return drawCode(state.invitations[$('#join-as').value])
  if (which.options.length !== addresses.length) which.replaceChildren(...addresses.map(address => make('option', { value: address, textContent: address })))
  $('#which').hidden = addresses.length < 2
  const who = $('#join-as').value, base = `http://${which.value}:${ports.app}`, address = who === 'guest' ? base : base + state.invitations[who]
  drawCode(who === 'guest' ? base + state.invitations.guest : address, address, who === 'guest' ? address : `${base}/… (${personOf(who).label})`)
}
function drawCode(content, address = content, shown = address) {
  const code = window.qrcode(0, 'M'); code.addData(content); code.make()
  $('.qr').innerHTML = code.createSvgTag({ cellSize: 6, margin: 12, scalable: true })
  $('.qr svg').setAttribute('aria-label', `Code for ${address}`)
  $('.address span').textContent = shown
  $('#copy').onclick = guard(async () => { await navigator.clipboard.writeText(address); $('#copy').textContent = 'Copied'; setTimeout(() => { $('#copy').textContent = 'Copy' }, 1500) })
}
$('#phones').onclick = () => { drawPhones(); $('#d-phones').showModal() }
$('#share').onchange = guard(async () => { try { state.network = await ask('network', { open: $('#share').checked }) } finally { drawPhones() } })
$('#join-as').onchange = drawPhones; $('#which-address').onchange = drawPhones

$('#families').onclick = guard(async () => {
  state.forms = (await ask('state')).forms
  const select = $('#d-families select[name=event]')
  if (!state.forms.length) return toast('No event is open for sign-ups yet. As the administrator, make one with a sign-up form first.')
  select.replaceChildren(...state.forms.map(form => make('option', { value: form.id, textContent: form.title })))
  const camp = state.forms.find(form => /camp/i.test(form.title)); if (camp) select.value = camp.id
  $('#d-families').showModal()
})
$('#d-families form').onsubmit = event => { const form = event.target, count = Number(form.count.value); guard(() => ask('families', { event: Number(form.event.value), count, slowly: count > 1 }))() }

function drawPoints() {
  const point = (item, about, saved) => make('li', {}, make('div', {}, make('b', { textContent: item.title }), make('small', { textContent: about })), make('span', {},
    make('button', { type: 'button', textContent: 'Start here', ariaLabel: `Start over from ${item.title}`, onclick: () => startOver(item) }),
    saved ? make('button', { type: 'button', textContent: 'Delete', ariaLabel: `Delete ${item.title}`, onclick: guard(async () => { await ask('forget', { id: item.id }); state = { ...state, ...await ask('state') }; drawPoints() }) }) : null))
  $('#d-over .points').replaceChildren(...state.saved.map(item => point(item, `Kept ${new Date(item.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`, true)), ...state.starts.map(item => point(item, item.about, false)))
}
const startOver = guard(async item => { $('#d-over').close(); toast(`Starting over: ${item.title}…`); await ask('start-over', { from: item.id }); toast(`Started over: ${item.title}`) })
let samples = null
$('#over').onclick = guard(async () => {
  const [now, found] = await Promise.all([ask('state'), ask('samples').catch(() => null)])
  state = { ...state, ...now }; samples = found; $('#samples').hidden = !found?.any
  drawPoints(); $('#d-over').showModal()
})
$('#samples button').onclick = guard(async () => {
  const some = (count, one, many) => count ? [`${count} ${count === 1 ? one : many}`] : [], { events, keeps } = samples
  const goes = [...events.map(title => `“${title}”`), ...some(samples.families, 'made-up family’s sign-up', 'made-up families’ sign-ups'), ...some(samples.songs, 'song', 'songs'), ...some(samples.teams, 'serving team', 'serving teams'), ...some(samples.groups, 'home group', 'home groups'), ...some(samples.people, 'person in the directory', 'people in the directory')]
  if (!confirm(`Remove these samples?\n\n${goes.join('\n')}\n\n${keeps.length ? `Events that stay: ${keeps.map(title => `“${title}”`).join(', ')}` : 'No events stay.'}\n\nHow it is now is kept under “Start over”, so you can come back to it.`)) return
  $('#d-over').close(); toast('Removing the samples…'); await ask('remove-samples', {}); toast('The samples are gone.')
})
$('#keep').onsubmit = guard(async event => { event.preventDefault(); const form = event.target, title = form.title.value; form.querySelector('button').disabled = true; try { await ask('keep', { title }); form.reset(); state = { ...state, ...await ask('state') }; drawPoints(); toast(`Kept “${title}”.`) } finally { form.querySelector('button').disabled = false } })

// ── Open where it was left ─────────────────────────────────────────────────────────────────────
let left = null
try { left = JSON.parse(localStorage.getItem(SAVED)) } catch { /* first time */ }
if (left?.tabs?.length) {
  view = [1, 2, 4].includes(left.view) ? left.view : 2; feedShown = left.feedShown !== false
  for (const tab of left.tabs) { try { if (Object.values(origins(tab.who)).includes(new URL(tab.href).origin)) addTab({ ...tab, quiet: true }) } catch { /* another version's */ } }
  slots = (left.slots ?? []).map(index => tabs[index]?.id ?? null); slot = left.slot ?? 0
} else {
  for (const who of ['guest', 'admin', 'event', 'lead1', 'lead2']) addTab({ who, href: `${origins(who).app}/`, quiet: true })
  slots = [tabs[0].id, tabs[1].id]; slot = 1
}
arrange(); drawFeed(); tabs.forEach(draw)
follow()
