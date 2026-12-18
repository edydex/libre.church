// A Cloudflare Worker in front of a Heritage Community server. Every request goes to the server as
// usual. Only when the server cannot answer (it is stopped for an update, or unreachable) does the
// Worker answer instead: a page that says the site is being updated, with a countdown from the
// moment `heritage-community update` said it was starting, or a plain "back soon" page otherwise.
// The app (libre.church) gets the same as JSON, which it shows as its usual error line.
//
// Bindings: MAINTENANCE (a KV namespace) and MAINTENANCE_TOKEN (a secret the server sends).
// The server sends POST /__heritage/maintenance with {"state":"start","minutes":15} or {"state":"end"}.

const CONTROL_PATH = '/__heritage/maintenance'
const DOWN = new Set([502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 530])
const KEY = 'state'

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (url.pathname === CONTROL_PATH) return control(request, env)
    let response = null
    try { response = await fetch(request) } catch { response = null }
    if (response && !DOWN.has(response.status)) return response
    const state = await readState(env)
    return unavailable(request, state)
  },
}

async function readState(env) {
  try {
    const state = await env.MAINTENANCE.get(KEY, 'json')
    return state && Number.isFinite(state.startedAt) && Number.isFinite(state.minutes) ? state : null
  } catch { return null }
}

/** Compare without leaking where the first difference is. */
function sameSecret(given, expected) {
  if (typeof given !== 'string' || typeof expected !== 'string' || !expected) return false
  const a = new TextEncoder().encode(given), b = new TextEncoder().encode(expected)
  let difference = a.length ^ b.length
  for (let index = 0; index < Math.max(a.length, b.length); index++) difference |= (a[index] ?? 0) ^ (b[index] ?? 0)
  return difference === 0
}

async function control(request, env) {
  const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
  if (request.method === 'GET') {
    const state = await readState(env)
    return json({ maintenance: Boolean(state), ...(state ? { until: new Date(state.startedAt + state.minutes * 60_000).toISOString() } : {}) })
  }
  if (request.method !== 'POST') return json({ error: 'Use POST.' }, 405)
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  if (!sameSecret(token, env.MAINTENANCE_TOKEN)) return json({ error: 'Not allowed.' }, 403)
  const body = await request.json().catch(() => ({}))
  if (body.state === 'end') {
    await env.MAINTENANCE.delete(KEY)
    return json({ maintenance: false })
  }
  if (body.state !== 'start') return json({ error: 'Send {"state":"start"} or {"state":"end"}.' }, 400)
  const minutes = Math.min(120, Math.max(1, Math.round(Number(body.minutes) || 15)))
  const state = { startedAt: Date.now(), minutes }
  // A notice nobody ended goes away by itself a while after its countdown.
  await env.MAINTENANCE.put(KEY, JSON.stringify(state), { expirationTtl: (minutes + 60) * 60 })
  return json({ maintenance: true, until: new Date(state.startedAt + minutes * 60_000).toISOString() })
}

function unavailable(request, state) {
  const now = Date.now()
  const until = state ? state.startedAt + state.minutes * 60_000 : null
  const retryAfter = until ? Math.max(30, Math.ceil((until - now) / 1000)) : 60
  const headers = { 'Cache-Control': 'no-store', 'Retry-After': String(retryAfter) }
  const accept = request.headers.get('accept') || ''
  const path = new URL(request.url).pathname
  if (path.startsWith('/api/') || (accept.includes('application/json') && !accept.includes('text/html'))) {
    const minutes = Math.max(1, Math.ceil(retryAfter / 60))
    return Response.json({ error: state
      ? `The church server is being updated. Please try again in about ${minutes} minute${minutes === 1 ? '' : 's'}.`
      : 'The church server is not answering right now. Please try again in a few minutes.', maintenance: Boolean(state) }, { status: 503, headers })
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Service unavailable', { status: 503, headers })
  return new Response(page(until), { status: 503, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } })
}

function page(until) {
  const updating = until !== null
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${updating ? 'Updating · Обновление' : 'Back soon · Скоро вернёмся'}</title>
<style>
  :root { color-scheme: light dark; --bg: #faf8f4; --text: #1f2a26; --muted: #5d6670; --line: #e3ded4; --accent: #2f5d50; }
  @media (prefers-color-scheme: dark) { :root { --bg: #141816; --text: #e9ece9; --muted: #a6afba; --line: #2e3532; --accent: #7fc0ab; } }
  html, body { margin: 0; background: var(--bg); color: var(--text); font: 17px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  main { max-width: 32rem; margin: 0 auto; padding: 18vh 1.5rem 3rem; }
  h1 { font-size: 1.5rem; margin: 0 0 .4rem; }
  p { margin: 0 0 .4rem; }
  .muted { color: var(--muted); }
  .time { font-size: 2.6rem; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--accent); margin: 0 0 1.4rem; line-height: 1.1; }
  section + section { border-top: 1px solid var(--line); margin-top: 1.6rem; padding-top: 1.4rem; }
</style>
</head>
<body>
<main>
  ${updating ? `<p class="muted" id="left">Back in about · Вернёмся примерно через</p><p class="time" id="time">15:00</p>` : ''}
  <section>
    <h1>${updating ? 'The site is being updated' : 'The site will be back soon'}</h1>
    <p>${updating ? 'It will be back in a few minutes. This page reloads by itself.' : 'The church server is not answering right now. This page tries again by itself.'}</p>
  </section>
  <section lang="ru">
    <h1>${updating ? 'Сайт обновляется' : 'Сайт скоро вернётся'}</h1>
    <p>${updating ? 'Он вернётся через несколько минут. Страница обновится сама.' : 'Сервер церкви сейчас не отвечает. Страница попробует снова сама.'}</p>
  </section>
</main>
<script>
  const until = ${until === null ? 'null' : until}
  const time = document.getElementById('time'), left = document.getElementById('left')
  function tick() {
    if (until === null) return
    const seconds = Math.max(0, Math.round((until - Date.now()) / 1000))
    time.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
    time.hidden = !seconds
    if (!seconds) left.textContent = 'Almost done, a little longer than expected · Почти готово, чуть дольше обычного'
  }
  tick(); setInterval(tick, 1000)
  // Try the real page again every 20 seconds; it replaces this one as soon as the server answers.
  setInterval(async () => {
    try { const response = await fetch(location.href, { cache: 'no-store', headers: { Accept: 'text/html' } }); if (response.status < 500) location.reload() } catch {}
  }, 20000)
</script>
</body>
</html>`
}
