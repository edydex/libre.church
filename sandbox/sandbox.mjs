// The practice church, put together: database, church server, stand-ins and gateway.
import { randomBytes } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { build, fingerprint } from './lib/build.mjs'
import { churchEnvironment, createChurch } from './lib/church.mjs'
import { openWorking, startDatabase, WORKING } from './lib/database.mjs'
import { createGateway } from './lib/gateway.mjs'
import { startMailServer } from './lib/mail.mjs'
import { networkAddresses } from './lib/network.mjs'
import { localPlaces } from './lib/places.mjs'
import { describeSamples, findSamples, removeSamples, withSamples } from './lib/samples.mjs'
import { databaseFor, FIRST, forgetPoint, keepPoint, prepareStarts, savedPoints, STARTS } from './lib/starts.mjs'

export const portsFrom = first => ({ app: first, site: first + 1, show: first + 2, church: first + 3, mail: first + 4, database: first + 5, stripe: first + 6 })

/** Only builds, so that a later start is quick. */
export async function prepareSandbox({ data, builds = join(data, 'build'), show = true, tell = () => {} }) {
  await mkdir(data, { recursive: true })
  const logs = createWriteStream(join(data, 'build.log'), { flags: 'w' })
  try { await build({ root: resolve(import.meta.dirname, '..'), data, builds, show, log: text => { logs.write(text) }, tell }) } finally { logs.end() }
}

/** `online` is given by online/server.mjs, for a practice church at sandbox.libre.church. */
export async function startSandbox({ port = 4400, data = join(import.meta.dirname, '.data'), builds = join(import.meta.dirname, '.data', 'build'), from = null, show = true, online = null, tell = () => {} } = {}) {
  const root = resolve(import.meta.dirname, '..'), ports = portsFrom(port), places = online?.places ?? localPlaces(ports)
  await mkdir(join(data, 'files'), { recursive: true })
  const logs = createWriteStream(join(data, 'sandbox.log'), { flags: 'w' }), log = text => { logs.write(text) }

  // Made here on the first start, kept with the data: what is saved in the database is sealed with it.
  const secretFile = join(data, 'secret')
  const secret = online?.secret ?? await readFile(secretFile, 'utf8').catch(async () => { const made = randomBytes(32).toString('base64url'); await writeFile(secretFile, made); await chmod(secretFile, 0o600); return made })

  const built = online?.built ?? await build({ root, data, builds, show, log, tell })
  tell('Starting the database…')
  const database = await startDatabase({ folder: join(data, 'database'), port: ports.database, password: online?.databasePassword ?? secret, log: text => log(`${text}\n`) })
  await online?.restore?.(database)
  const seed = online ? null : await fingerprint(root, ['sandbox/seed', 'sandbox/lib/places.mjs', 'sandbox/lib/database.mjs'], built.serverCode)
  const refresh = choice => online ? online.refresh(database, choice) : prepareStarts({ database, root, data, ports, secret, fingerprint: seed, log, tell })

  const stateFile = join(data, 'state.json')
  let state = await readFile(stateFile, 'utf8').then(JSON.parse).catch(() => ({})), working = null, busy = false, shared = []
  const names = await database.names()
  const church = createChurch({ folder: built.server, logFile: join(data, 'church.log'), port: ports.church, environment: () => churchEnvironment({ ports, places, databaseUrl: database.url(WORKING), secret, files: join(data, 'files') }) })

  /** Closes the church, changes its database, and opens it again. */
  async function change(work) {
    if (busy) throw new Error('Something is already being changed. Wait a moment.')
    busy = true
    try {
      gateway.close()
      await working?.close(); working = null
      await church.stop()
      await work()
      await writeFile(stateFile, JSON.stringify(state))
    } finally {
      try {
        await church.start()
        working = await openWorking(database.url(WORKING), tables => gateway.tell({ type: 'changed', tables }))
        gateway.open(working, state.run)
      } finally { busy = false }
    }
  }
  const fresh = async choice => {
    await database.copy(await databaseFor(database, data, choice), WORKING)
    const title = STARTS[choice]?.title ?? (await savedPoints(database, data)).find(point => point.id === choice)?.title
    state = { ...(online ? { phones: state.phones ?? { open: true, count: 0 } } : {}), run: randomBytes(6).toString('hex'), from: choice, title, at: new Date().toISOString() }
  }

  // The starting points are brought up to date first, while the church is still open.
  async function startOver(choice) { if (busy) throw new Error('Something is already being changed. Wait a moment.'); if (Object.hasOwn(STARTS, choice)) await refresh(choice); await databaseFor(database, data, choice); await change(() => fresh(choice)); return { ok: true } }
  const gateway = createGateway({ ports, places, folders: { pages: join(import.meta.dirname, 'pages'), qrcode: join(root, 'node_modules', 'qrcode-generator'), app: built.app, show: built.show }, church, secret, controls: {
    log,
    // Online, phones join by the internet, each with an address of its own.
    phones: { get open() { return state.phones?.open !== false }, async next() { state.phones.count++; await writeFile(stateFile, JSON.stringify(state)); return `ph${String(state.phones.count).padStart(3, '0')}` } },
    roomLeft: online?.roomLeft,
    async state() {
      return { start: { from: state.from, title: state.title, at: state.at }, starts: Object.entries(STARTS).map(([id, start]) => ({ id, ...start })), saved: await savedPoints(database, data), network: online ? { open: this.phones.open, addresses: [] } : { open: shared.length > 0, addresses: shared.length ? shared : await networkAddresses() } }
    },
    async network(open) {
      if (online) { state.phones.open = open; await writeFile(stateFile, JSON.stringify(state)); return { open, addresses: [] } }
      const addresses = open ? await networkAddresses() : []
      if (open && !addresses.length) throw new Error('This computer is not on a network.')
      await gateway.share(addresses); shared = addresses
      return { open, addresses: open ? addresses : await networkAddresses() }
    },
    startOver,
    async keep(title) { if (online && (await savedPoints(database, data)).length >= 10) throw new Error('Ten points are kept already. Delete one first.'); let point = null; await change(async () => { point = await keepPoint(database, data, title, WORKING) }); return point },
    samples: () => withSamples(database, WORKING, async (client, filled) => describeSamples(await findSamples(client, filled))),
    /** What was added stays. How it was before is kept as a point to come back to. */
    async removeSamples() {
      if (online && (await savedPoints(database, data)).length >= 10) throw new Error('Ten points are kept already. Delete one first.')
      await change(async () => {
        await keepPoint(database, data, 'Before removing the samples', WORKING)
        await withSamples(database, WORKING, removeSamples)
        state.run = randomBytes(6).toString('hex')
      })
      return { ok: true }
    },
    async forget(id) { await forgetPoint(database, data, id); return { ok: true } },
  } })
  const post = await startMailServer({ port: ports.mail, onMessage: message => gateway.receiveMail(message) })
  await gateway.start()
  const first = from ?? (!state.run || !names.includes(WORKING) ? FIRST : null)
  if (first) await refresh(first)
  tell('Opening the practice church…')
  await change(async () => { if (first) await fresh(first) })

  return { address: `${places.desk}/`, ports, gateway, database, startOver,
    async stop() {
      post.close()
      await gateway.stop()
      await working?.close()
      await church.stop()
      await database.stop()
      logs.end()
    } }
}
