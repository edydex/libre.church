// The maintenance Worker against a pretend server and a pretend KV store: node worker.test.mjs
import assert from 'node:assert/strict'
import worker from './worker.js'
const store = new Map()
const env = { MAINTENANCE_TOKEN: 'test-secret-value', MAINTENANCE: {
  get: async (key, type) => store.has(key) ? (type === 'json' ? JSON.parse(store.get(key)) : store.get(key)) : null,
  put: async (key, value) => { store.set(key, value) }, delete: async key => { store.delete(key) } } }
let origin = 200
globalThis.fetch = async request => origin === 'throw' ? Promise.reject(new TypeError('down')) : new Response('real page', { status: origin })
const call = (path, init = {}) => worker.fetch(new Request(`https://church.example/${path}`, init), env)
const ok = (label, value) => { assert.ok(value, label); console.log(`ok - maintenance worker: ${label}`) }

ok('passes through when up', (await (await call('')).text()) === 'real page')
origin = 502
let r = await call('', { headers: { Accept: 'text/html' } })
ok('down without notice: 503 back-soon page', r.status === 503 && /will be back soon/.test(await r.text()))
ok('wrong token refused', (await call('__heritage/maintenance', { method: 'POST', headers: { Authorization: 'Bearer nope' }, body: '{"state":"start"}' })).status === 403)
r = await call('__heritage/maintenance', { method: 'POST', headers: { Authorization: 'Bearer test-secret-value' }, body: JSON.stringify({ state: 'start', minutes: 15 }) })
ok('start accepted', r.status === 200 && (await r.json()).maintenance === true)
r = await call('events/15', { headers: { Accept: 'text/html' } })
const html = await r.text()
ok('updating page with countdown', r.status === 503 && /being updated/.test(html) && /const until = \d{13}/.test(html) && Number(r.headers.get('retry-after')) > 800)
r = await call('api/community/calendar', { headers: { Accept: 'application/json' } })
ok('JSON for the app', r.status === 503 && /being updated\. Please try again in about 15 minutes/.test((await r.json()).error))
origin = 200
ok('server back: real page even while the notice is on', (await (await call('')).text()) === 'real page')
origin = 'throw'
ok('unreachable: updating page', /being updated/.test(await (await call('', { headers: { Accept: 'text/html' } })).text()))
r = await call('__heritage/maintenance', { method: 'POST', headers: { Authorization: 'Bearer test-secret-value' }, body: '{"state":"end"}' })
ok('end accepted', (await r.json()).maintenance === false && !store.size)
ok('GET status', (await (await call('__heritage/maintenance')).json()).maintenance === false)
