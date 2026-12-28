// The program in the container: one practice church, for the one desk that opened it. Only the Worker
// (worker.mjs) can reach it. It has no internet, and its disk is empty again after every sleep.
import { createHmac } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile } from 'node:fs/promises'
import http from 'node:http'
import { join } from 'node:path'
import pg from 'pg'
import { CHURCH } from '../lib/places.mjs'
import { WORKING } from '../lib/database.mjs'
import { startSandbox } from '../sandbox.mjs'
import { pack, sizeOf, unpack } from './archive.mjs'
import { bringUpToDate } from './dates.mjs'
import { makeOwn } from './own.mjs'
import { onlinePlaces } from './places.mjs'

const DOOR = 8080, CONTROL = 8090, ROOM_FOR_FILES = Number(process.env.SANDBOX_MEGABYTES ?? 40) * 1e6
const { SANDBOX_CODE: code, SANDBOX_KEY: key } = process.env
if (!/^[a-z2-7]{10}$/.test(code ?? '') || (key ?? '').length < 40) { console.error('Which practice church is this? The Worker did not say.'); process.exit(1) }
const data = process.env.SANDBOX_DATA ?? '/sandbox-data', room = '/tmp/room'
const made = JSON.parse(await readFile(join(data, 'made.json'), 'utf8'))
const secret = createHmac('sha256', key).update('secret').digest('base64url')
const say = text => console.log(text)

let sandbox = null, opening = null, problem = null, leaving = false

/** The starting points came with the image: sealed with its secret, and dated from the day it was made. */
const own = new Set()
async function refresh(database, choice) {
  if (own.has(choice)) return
  const client = new pg.Client({ connectionString: database.url(`start_${choice}`) })
  await client.connect()
  try {
    await bringUpToDate(client, { made: new Date(made.at), timeZone: CHURCH.timeZone })
    await makeOwn(client, { from: made.secret, to: secret })
  } finally { await client.end() }
  own.add(choice)
}

async function open(body) {
  const began = Date.now()
  await mkdir(room, { recursive: true })
  const restore = body ? await unpack({ data, room, body }) : null
  sandbox = await startSandbox({ port: DOOR, data, tell: say, online: {
    places: onlinePlaces({ code, key }), secret, databasePassword: made.secret, restore, refresh,
    built: { app: join(data, 'build', 'app'), show: join(data, 'build', 'show'), server: join(data, 'server') },
    roomLeft: async more => await sizeOf(join(data, 'files')) + more < ROOM_FOR_FILES,
  } })
  say(`Open after ${((Date.now() - began) / 1000).toFixed(1)} seconds.`)
}

/** Different whenever something was saved since the last look. */
async function changes() {
  const client = new pg.Client({ connectionString: sandbox.database.url('postgres') })
  await client.connect()
  try {
    const { rows } = await client.query('SELECT datname, tup_inserted + tup_updated + tup_deleted AS count FROM pg_stat_database WHERE datname = $1 OR datname LIKE $2 ORDER BY 1', [WORKING, 'saved_%'])
    return `${sandbox.gateway.run}:${rows.map(row => row.datname === WORKING ? row.count : row.datname).join(':')}`
  } finally { await client.end() }
}

// Two more fuses, should the Worker ever forget this container: it stops when nobody looked for five
// minutes, and in any case after the longest time a church may be awake.
let looked = Date.now()
const born = Date.now(), most = Number(process.env.SANDBOX_MOST_SECONDS ?? 4 * 3600) * 1000
setInterval(() => { if (Date.now() - looked > 5 * 60_000 || Date.now() - born > most) { say('Nobody looks after this container any more. It stops.'); process.exit(0) } }, 15_000)

let packing = Promise.resolve()
const control = http.createServer(async (req, res) => {
  const json = (body, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)) }
  looked = Date.now()
  try {
    if (req.method === 'GET' && req.url === '/status') return json({ ready: Boolean(sandbox), problem, leaving, sent: sandbox?.gateway.sent ?? 0, changes: sandbox ? await changes().catch(() => null) : null })
    if (req.method === 'POST' && req.url.startsWith('/open')) {
      opening ??= open(req.url === '/open?kept' ? req : null)
      await opening
      return json({ ready: true })
    }
    if (req.method === 'GET' && req.url === '/archive' && sandbox) {
      // One at a time: the next would write over the file while it is read.
      const before = packing
      let done = () => {}
      packing = new Promise(resolve => { done = resolve })
      res.on('close', done)
      await before
      const state = await changes(), file = await pack({ data, room, database: sandbox.database, working: WORKING })
      res.writeHead(200, { 'Content-Type': 'application/x-tar', 'Content-Length': await sizeOf(file), 'X-Changes': state })
      return createReadStream(file).pipe(res)
    }
    json({ error: 'Not here.' }, 404)
  } catch (error) {
    problem ??= error.message
    console.error(error)
    if (!res.headersSent) json({ error: error.message }, 500); else res.destroy()
  }
})
control.listen(CONTROL, '0.0.0.0', () => say('Waiting to be opened.'))

// The computer this runs on is about to stop. The Worker looks every minute, fetches what was saved
// last, and starts the church somewhere else; until then it keeps running.
// The database package would stop everything at this signal, before the Worker came.
process.removeAllListeners('SIGTERM')
process.on('SIGTERM', () => { if (!sandbox) process.exit(0); leaving = true })
process.on('SIGINT', () => process.exit(0))
