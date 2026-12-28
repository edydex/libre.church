// Runs first on every page of the practice church. It signs the tab in, keeps the page up to date
// with what others do, and lets the desk (the page with the tabs) follow and steer it. The app and
// the church server know nothing about it, apart from listening for "heritage:refresh".
(() => {
  const S = window.__SANDBOX__
  if (!S || window.__sandboxPage) return
  window.__sandboxPage = true
  document.currentScript?.previousElementSibling?.remove()
  document.currentScript?.remove()
  const keeps = S.site === 'app' || S.site === 'show'
  // First visit, or the church started over: get this person's sign-in, then come back here.
  if (keeps && localStorage.getItem('sandbox:run') !== S.run) {
    location.replace(`/__sandbox/enter?to=${encodeURIComponent(location.pathname + location.search + location.hash)}`)
    return
  }

  const framed = window.parent !== window
  const say = message => { if (framed) window.parent.postMessage({ sandbox: true, ...message }, S.desk) }

  // ── Following what others do ────────────────────────────────────────────────────────────────
  /** Forms that would lose what someone is typing if the page were drawn again. */
  const editing = () => /^\/admin\/(collections\/[^/]+\/[^/]+|globals\/|account|plan-service|prepare-sermon)/.test(location.pathname)
  let soon = null
  function refresh() {
    clearTimeout(soon)
    soon = setTimeout(() => {
      window.dispatchEvent(new Event('heritage:refresh'))
      if (S.site === 'church' && !editing()) window.next?.router?.refresh?.()
    }, 60)
  }
  function hear(event) {
    if (event.type === 'run') location.reload()
    else if (event.type === 'changed') refresh()
    else window.dispatchEvent(new CustomEvent('sandbox:news', { detail: event }))
    if (event.type === 'mail' && !framed && S.site !== 'mail') mailArrived(event)
  }
  async function follow() {
    let since = null
    for (;;) {
      if (document.hidden) { await new Promise(resolve => document.addEventListener('visibilitychange', resolve, { once: true })); continue }
      try {
        const answer = await fetch(`/__sandbox/live?run=${S.run}${since === null ? '' : `&since=${since}`}${S.site === 'stripe' ? '&stripe=1' : ''}`, { cache: 'no-store' })
        if (!answer.ok) { const { asleep } = await answer.json().catch(() => ({})); if (asleep) { await wake(asleep); continue } throw new Error('not yet') }
        const news = await answer.json()
        if (news.run !== S.run) { location.reload(); return }
        since = news.n
        news.events.forEach(hear)
      } catch { await new Promise(resolve => setTimeout(resolve, 2000)) }
    }
  }
  // At sandbox.libre.church a church that nobody uses goes to sleep. People using it say so.
  function wake(why) {
    const box = document.createElement('dialog'), said = document.createElement('p'), button = document.createElement('button')
    box.style.cssText = 'border:0;border-radius:10px;padding:24px;max-width:340px;color:#1d2320;background:#fff;font:16px/1.5 system-ui,sans-serif'
    said.style.cssText = 'margin:0 0 16px'; said.textContent = why
    button.style.cssText = 'padding:10px 16px;border:0;border-radius:6px;background:#2f5d50;color:#fff;font:inherit'
    button.type = 'button'; button.textContent = 'Wake it up'
    box.append(said, button); box.addEventListener('cancel', event => event.preventDefault())
    document.body.append(box); box.showModal()
    return new Promise(resolve => {
      button.onclick = async () => {
        button.disabled = true; button.textContent = 'Waking up…'
        const answer = await fetch('/__sandbox/wake', { method: 'POST' }).then(got => got.json(), () => ({ error: 'There was no answer. Try again.' }))
        if (answer.error) { said.textContent = answer.error; button.disabled = false; button.textContent = 'Try again'; return }
        box.remove(); resolve()
      }
    })
  }
  if (S.online) {
    let told = Date.now()
    const here = () => { if (Date.now() - told > 60_000) { told = Date.now(); fetch('/__sandbox/here', { method: 'POST', keepalive: true }).catch(() => {}) } }
    for (const kind of ['pointerdown', 'keydown', 'wheel', 'touchmove']) window.addEventListener(kind, here, { capture: true, passive: true })
  }
  /** On a phone there is no desk with an inbox button, so new mail says so itself. */
  function mailArrived({ subject }) {
    document.getElementById('sandbox-mail')?.remove()
    const box = document.createElement('div')
    box.id = 'sandbox-mail'
    box.style.cssText = 'position:fixed;z-index:2147483000;left:12px;right:12px;top:calc(env(safe-area-inset-top) + 12px);margin:auto;max-width:420px;display:flex;gap:8px;align-items:center;padding:12px 14px;border-radius:12px;background:#1f2623;color:#fff;font:15px/1.35 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.28)'
    const link = document.createElement('a'), close = document.createElement('button')
    link.href = `${S.sites.app}/__sandbox/mail`
    link.style.cssText = 'flex:1;color:inherit;text-decoration:none;min-width:0'
    link.innerHTML = '<strong style="display:block">New email</strong><span></span>'
    link.querySelector('span').textContent = subject || ''
    close.type = 'button'; close.textContent = '×'; close.setAttribute('aria-label', 'Close')
    close.style.cssText = 'border:0;background:none;color:inherit;font-size:22px;line-height:1;padding:6px'
    close.onclick = () => box.remove()
    box.append(link, close)
    document.body?.append(box)
  }
  if (!framed) follow()

  // ── Links that open a new tab open one on the desk ──────────────────────────────────────────
  const real = { 'https://libre.church': S.sites.app, 'https://libre.show': S.sites.show }
  const ours = address => {
    let url
    try { url = new URL(address, location.href) } catch { return null }
    if (real[url.origin]) url = new URL(url.pathname + url.search + url.hash, real[url.origin])
    return Object.values(S.sites).includes(url.origin) ? url.href : null
  }
  if (framed) {
    const open = window.open.bind(window)
    window.open = (address, target, features) => {
      const mine = address && ours(address)
      if (mine && target !== '_self') { say({ kind: 'open', href: mine }); return null }
      return open(address, target, features)
    }
  }
  window.addEventListener('click', event => {
    const link = !event.defaultPrevented && event.target instanceof Element && event.target.closest('a[href]')
    if (!link || link.hasAttribute('download')) return
    const mine = ours(link.href)
    if (!mine) return
    const apart = (link.target && !['_self', '_top', '_parent'].includes(link.target)) || event.metaKey || event.ctrlKey
    if (framed && apart) { event.preventDefault(); say({ kind: 'open', href: mine }) }
    else if (mine !== link.href && !apart) { event.preventDefault(); location.assign(mine) }
  })
  if (!framed) return
  // A phone's screen has no scroll bar beside the page.
  document.head?.append(Object.assign(document.createElement('style'), { textContent: '@media (max-width: 500px) { html { scrollbar-width: none } }' }))

  // ── Back and forward ────────────────────────────────────────────────────────────────────────
  // A browser keeps one history for a page and all its frames together, so "back" in one tab could
  // move another. Each tab therefore keeps its own steps, and the browser's stays untouched.
  const history = window.history, replace = history.replaceState.bind(history)
  const steps = [{ state: history.state, href: location.href }]
  let step = 0
  const where = () => say({ kind: 'at', href: location.href, title: document.title, back: step > 0, forward: step < steps.length - 1 })
  history.pushState = (state, unused, address) => {
    replace(state, unused, address)
    steps.length = ++step
    steps[step] = { state, href: location.href }
    where()
  }
  history.replaceState = (state, unused, address) => { replace(state, unused, address); steps[step] = { state, href: location.href }; where() }
  function go(delta) {
    if (!delta) return location.reload()
    const next = step + delta
    if (!steps[next]) return say({ kind: delta < 0 ? 'leave-back' : 'leave-forward' })
    const from = location.href
    step = next
    replace(steps[step].state, '', steps[step].href)
    window.dispatchEvent(new PopStateEvent('popstate', { state: steps[step].state }))
    if (from.split('#')[0] === location.href.split('#')[0] && from !== location.href) window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL: from, newURL: location.href }))
    where()
  }
  history.go = delta => { setTimeout(() => go(Number(delta) || 0)) }
  history.back = () => history.go(-1)
  history.forward = () => history.go(1)
  window.addEventListener('hashchange', () => { if (steps[step].href !== location.href) { steps[step] = { state: history.state, href: location.href }; where() } })

  window.addEventListener('message', event => {
    if (event.origin !== S.desk || !event.data?.sandbox) return
    const { kind } = event.data
    if (kind === 'news') event.data.events.forEach(hear)
    else if (kind === 'back') go(-1)
    else if (kind === 'forward') go(1)
    else if (kind === 'reload') location.reload()
  })
  document.addEventListener('DOMContentLoaded', () => {
    where()
    const title = document.querySelector('title')
    if (title) new MutationObserver(where).observe(title, { childList: true, characterData: true, subtree: true })
  })
  window.addEventListener('focus', () => say({ kind: 'focus' }))
  window.addEventListener('pointerdown', () => say({ kind: 'focus' }), true)
  say({ kind: 'load', href: location.href, again: performance.getEntriesByType('navigation')[0]?.type === 'reload' })
})()
