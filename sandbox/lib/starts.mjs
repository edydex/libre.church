// Where the practice church can start from: empty (only the people with tabs), with songs and weekly
// services, or with Kids Camp (all that, plus a camp with sign-ups, teams and payments); and points
// people saved. The first one is what a new practice church opens with.
import { spawn } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { churchEnvironment } from './church.mjs'
import { addSandboxTables } from './database.mjs'
import { CHURCH } from './places.mjs'

export const STARTS = {
  empty: { title: 'Empty church', about: 'Only the people: an administrator, an organizer, two leaders, a treasurer, a member and a guest. No events, songs or teams. Practice card payments work.' },
  new: { title: 'Songs and weekly services', about: 'A church directory, songs, weekly events and two serving teams. No sign-ups yet.' },
  camp: { title: 'Kids Camp, filled in', about: 'A camp with 14 families, teams, leaders and payments; a retreat; a game night that is nearly full.' },
}
export const FIRST = Object.keys(STARTS)[0]
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: CHURCH.timeZone }).format(new Date())

function runSeed(step, { root, environment, log }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', '../sandbox/seed/seed.mts', step], { cwd: join(root, 'server'), env: environment, stdio: ['ignore', 'pipe', 'pipe'] })
    let said = ''
    for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { said += data; log(String(data)) })
    child.once('exit', code => code === 0 && said.includes(`seeded ${step}`) ? resolve() : reject(new Error(`Filling in the practice church failed (${step}).\n${said.slice(-3000)}`)))
  })
}

/**
 * Builds the starting points, each on top of the one before, when the server, the seed or the day changed (dates count from today).
 * Takes about half a minute; afterwards starting over is a quick copy.
 */
export async function prepareStarts({ database, root, data, ports, places, secret, fingerprint, log, tell }) {
  const file = join(data, 'starts.json'), key = `${fingerprint}:${today()}:${ports.site}`
  const [names, before] = await Promise.all([database.names(), readFile(file, 'utf8').then(JSON.parse).catch(() => ({}))])
  if (before.key === key && Object.keys(STARTS).every(id => names.includes(`start_${id}`))) return false
  tell('Filling in the practice church…')
  const environment = name => ({ ...churchEnvironment({ ports, places, databaseUrl: database.url(name), secret, files: join(data, 'files'), emails: false }), SEED: '1' })
  await database.drop('start_empty')
  await database.create('start_empty')
  await addSandboxTables(database.url('start_empty'))
  await runSeed('people', { root, environment: environment('start_empty'), log })
  await database.copy('start_empty', 'start_new')
  await runSeed('base', { root, environment: environment('start_new'), log })
  await database.copy('start_new', 'start_camp')
  await runSeed('camp', { root, environment: environment('start_camp'), log })
  await writeFile(file, JSON.stringify({ key }))
  return true
}

const slug = title => title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40)
const listFile = data => join(data, 'saved.json')
const readList = data => readFile(listFile(data), 'utf8').then(JSON.parse).catch(() => [])

/** Points people saved, newest first. */
export async function savedPoints(database, data) {
  const names = await database.names()
  return (await readList(data)).filter(point => names.includes(point.database))
}
export async function keepPoint(database, data, title, from) {
  const clean = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 60)
  if (!clean) throw new Error('Give it a name.')
  const point = { id: `saved_${slug(clean) || 'point'}_${Date.now().toString(36)}`, title: clean, at: new Date().toISOString() }
  point.database = point.id
  await database.copy(from, point.database)
  await writeFile(listFile(data), JSON.stringify([point, ...await readList(data)]))
  return point
}
export async function forgetPoint(database, data, id) {
  const list = await readList(data), point = list.find(item => item.id === id)
  if (!point) throw new Error('That saved point is gone.')
  await database.drop(point.database)
  await writeFile(listFile(data), JSON.stringify(list.filter(item => item !== point)))
}
/** The database to copy for a choice on the "Start over" menu. */
export async function databaseFor(database, data, choice) {
  if (Object.hasOwn(STARTS, choice)) return `start_${choice}`
  const point = (await savedPoints(database, data)).find(item => item.id === choice)
  if (!point) throw new Error('That starting point is gone.')
  return point.database
}
