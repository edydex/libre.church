// Which version of the sandbox the Mac app runs. Each one is built in a folder of its own, and
// versions.json names the one in use, the one before it, and one that is ready for the next time:
//   ~/.libre.church-sandbox/versions/<name>/{source,build,version.json}
// A new version is on trial until the practice church has opened with it. Until then a copy of the
// data is kept, so that going back is always possible. main.cjs (inside the app) and the version in
// use both work with this file, so what it keeps on disk has to stay readable for older apps.
const { execFileSync } = require('node:child_process')
const { promises: { rm }, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

/** What the practice church is made of; the rest of "data" is made again from the version. */
const KEPT = ['database', 'files', 'secret', 'state.json', 'saved.json', 'starts.json']
/** A version that could not be built, or did not start, this many times is left alone. */
const ENOUGH = 2
const EMPTY = { current: null, previous: null, next: null, tries: 0, troubles: {}, note: null }

const file = home => join(home, 'versions.json'), folder = (home, name) => join(home, 'versions', name)
const read = home => { try { return { ...EMPTY, ...JSON.parse(readFileSync(file(home), 'utf8')) } } catch { return { ...EMPTY } } }
function write(home, changes) {
  const state = { ...read(home), ...changes }
  mkdirSync(home, { recursive: true })
  writeFileSync(`${file(home)}.new`, JSON.stringify(state, null, 2)); renameSync(`${file(home)}.new`, file(home))
  return state
}
const usable = (home, name) => Boolean(name) && existsSync(join(folder(home, name), 'version.json'))
/** { commit, at } of a version. */
const about = (home, name) => { try { return JSON.parse(readFileSync(join(folder(home, name), 'version.json'), 'utf8')) } catch { return null } }
const trouble = (home, commit, times = 1) => { const { troubles } = read(home); return write(home, { troubles: { ...troubles, [commit]: (troubles[commit] ?? 0) + times } }) }
const givenUp = (home, commit) => (read(home).troubles[commit] ?? 0) >= ENOUGH

/** A database left running by an app that was killed has to stop before its files are copied or replaced. */
function stopDatabase(home) {
  const database = join(home, 'data', 'database')
  let pid; try { pid = Number(readFileSync(join(database, 'postmaster.pid'), 'utf8').split('\n')[0]) } catch { return }
  const runs = () => { try { return execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).includes(database) } catch { return false } }
  if (!(pid > 1) || !runs()) return
  try { process.kill(pid, 'SIGINT') } catch { return }
  const pause = new Int32Array(new SharedArrayBuffer(4))
  for (let tries = 0; tries < 100 && runs(); tries++) Atomics.wait(pause, 0, 0, 100)
}
// On a Mac these copies share their contents until one changes, so they take a moment and no space.
// Permissions are kept: PostgreSQL refuses a database that others could read.
function copy(from, to) {
  try { execFileSync('/bin/cp', [process.platform === 'darwin' ? '-Rpc' : '-Rp', from, to], { stdio: 'pipe' }) } catch (error) {
    if (process.platform !== 'darwin') throw error
    rmSync(to, { recursive: true, force: true }); execFileSync('/bin/cp', ['-Rp', from, to], { stdio: 'pipe' })
  }
}
const before = home => join(home, 'data.before')
function keepData(home) {
  stopDatabase(home)
  rmSync(before(home), { recursive: true, force: true }); rmSync(`${before(home)}.new`, { recursive: true, force: true })
  mkdirSync(`${before(home)}.new`, { recursive: true })
  for (const name of KEPT) if (existsSync(join(home, 'data', name))) copy(join(home, 'data', name), join(`${before(home)}.new`, name))
  renameSync(`${before(home)}.new`, before(home))
}
function returnData(home) {
  if (!existsSync(before(home))) return
  stopDatabase(home)
  // One at a time, so that being interrupted here loses nothing: what is left is put back the next time.
  for (const name of KEPT) if (existsSync(join(before(home), name))) {
    rmSync(join(home, 'data', name), { recursive: true, force: true })
    renameSync(join(before(home), name), join(home, 'data', name))
  }
  rmSync(before(home), { recursive: true, force: true })
}

/** A version is built: it is used the next time the app opens (at once, when it is the first). */
function add(home, name) {
  const state = read(home)
  return usable(home, state.current) ? write(home, { next: name }) : write(home, { current: name, previous: null, next: null, tries: 0 })
}
/** When the app opens, before anything runs: the version to use. */
function begin(home) {
  let state = read(home)
  // The app closed twice before the practice church ever opened with this version.
  if (state.tries >= 2) state = back(home)
  else if (state.tries) state = write(home, { tries: state.tries + 1 })
  if (!state.tries && usable(home, state.next) && usable(home, state.current)) {
    keepData(home)
    state = write(home, { current: state.next, previous: state.current, next: null, tries: 1, note: null })
  }
  return usable(home, state.current) ? state.current : null
}
/** The practice church opened: this version stays. */
function confirm(home) {
  if (read(home).tries) write(home, { tries: 0 })
  rmSync(before(home), { recursive: true, force: true })
}
/** This version did not start: the one before it again, with the data as it was. */
function back(home) {
  const state = read(home), commit = about(home, state.current)?.commit
  if (!state.tries || !usable(home, state.previous)) return state
  returnData(home)
  if (commit) trouble(home, commit, ENOUGH)
  return write(home, { current: state.previous, previous: null, tries: 0, note: 'The new version did not start, so this is the one from before. Nothing was lost.' })
}
/** Removes versions that are no longer needed, and what an interrupted update left. */
async function tidy(home) {
  const { current, previous, next } = read(home), used = new Set([current, previous, next])
  let names = []; try { names = readdirSync(join(home, 'versions')) } catch { /* none yet */ }
  for (const name of names) if (!used.has(name)) await rm(join(home, 'versions', name), { recursive: true, force: true })
}

module.exports = { about, add, back, begin, confirm, copy, folder, givenUp, read, tidy, trouble, usable, write }
