// Everything a practice church needs to come back as it was left: its database, the points people
// kept, and the files they added. A container starts with an empty disk every time, so this is all
// that stays while the church sleeps.
import { execFile } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'

const run = promisify(execFile), exists = path => stat(path).then(() => true, () => false)
const VERSION = 1

/** Returns the finished file. Points that were kept never change, so each is written once. */
export async function pack({ data, room, database, working }) {
  const folder = join(room, 'pack'), points = await readFile(join(data, 'saved.json'), 'utf8').then(JSON.parse).catch(() => [])
  await mkdir(folder, { recursive: true })
  const wanted = [working, ...points.map(point => point.database)], names = new Set(await database.names())
  for (const name of wanted) {
    if (!names.has(name) || (name !== working && await exists(join(folder, `${name}.dump`)))) continue
    await run('pg_dump', ['--format=custom', '--no-owner', '--compress=zstd:3', `--file=${join(folder, `${name}.part`)}`, database.url(name)])
    await rename(join(folder, `${name}.part`), join(folder, `${name}.dump`))
  }
  await writeFile(join(folder, 'archive.json'), JSON.stringify({ version: VERSION, databases: wanted.filter(name => names.has(name)) }))
  for (const file of ['state.json', 'saved.json']) if (await exists(join(data, file))) await cp(join(data, file), join(folder, file))
  const file = join(room, 'church.tar')
  await run('tar', ['--create', `--file=${file}`, '-C', folder, 'archive.json', ...wanted.filter(name => names.has(name)).map(name => `${name}.dump`), ...['state.json', 'saved.json'].filter(name => name === 'state.json' || points.length), '-C', data, 'files'])
  return file
}

/** Puts the files back; the databases follow once PostgreSQL runs. */
export async function unpack({ data, room, body }) {
  const folder = join(room, 'back')
  await rm(folder, { recursive: true, force: true }); await mkdir(folder, { recursive: true })
  await pipeline(body, createWriteStream(join(room, 'back.tar')))
  await run('tar', ['--extract', `--file=${join(room, 'back.tar')}`, '-C', folder])
  const { version, databases } = JSON.parse(await readFile(join(folder, 'archive.json'), 'utf8'))
  if (version !== VERSION) throw new Error('This practice church was put to sleep by another version.')
  for (const file of ['state.json', 'saved.json']) if (await exists(join(folder, file))) await cp(join(folder, file), join(data, file))
  await cp(join(folder, 'files'), join(data, 'files'), { recursive: true, force: true })
  return async database => {
    for (const name of databases) {
      await database.create(name)
      await run('pg_restore', ['--no-owner', '--exit-on-error', '--jobs=2', `--dbname=${database.url(name)}`, join(folder, `${name}.dump`)])
    }
  }
}

/** Bytes in a file, or in everything inside a folder. */
export async function sizeOf(path) {
  const found = await stat(path).catch(() => null)
  if (!found) return 0
  if (!found.isDirectory()) return found.size
  let total = 0
  for (const entry of await readdir(path, { withFileTypes: true, recursive: true })) if (entry.isFile()) total += (await stat(join(entry.parentPath, entry.name)).catch(() => ({ size: 0 }))).size
  return total
}
