// Gets a new version of the sandbox ready next to the one in use, for the Mac app.
//   node update.mjs --home=…                                 looks for a newer version and prepares it
//   node update.mjs --home=… --source=folder --commit=…      prepares this source (install.sh)
// Nothing in use is touched: the new version waits in a folder of its own (see versions.cjs).
import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, statfs, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { constants, setPriority } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const versions = createRequire(import.meta.url)('./versions.cjs'), run = promisify(execFile)
const REPOSITORY = 'edydex/libre.church', SPACE = 3 * 1024 ** 3

/** Where versions come from. The checks put a stand-in here. */
export const places = (standIn = process.env.SANDBOX_GITHUB) => standIn ? { api: standIn, archive: standIn } : { api: 'https://api.github.com', archive: 'https://codeload.github.com' }

/**
 * The newest commit on main that passed the sandbox's own checks, if it has everything the one in
 * use has and more; otherwise null. GitHub is told nothing but the commit in use.
 */
export async function newer({ commit, api, skip = () => false }) {
  const ask = async path => {
    const answer = await fetch(`${api}/repos/${REPOSITORY}/${path}`, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20_000) })
    if (!answer.ok) throw new Error(`GitHub answered ${answer.status}.`)
    return answer.json()
  }
  const { workflow_runs: runs = [] } = await ask('actions/workflows/sandbox.yml/runs?branch=main&event=push&status=success&per_page=1')
  const found = runs[0]?.head_sha
  if (!/^[0-9a-f]{40}$/.test(found ?? '') || found === commit || skip(found)) return null
  return (await ask(`compare/${commit}...${found}?per_page=1`)).status === 'ahead' ? found : null
}

/** The commit an archive from GitHub was made from; it is written at its start. */
export async function commitOf(archive) {
  const { stdout } = await run('/bin/sh', ['-c', 'gzip -dc "$1" 2>/dev/null | head -c 1024', 'sh', archive], { encoding: 'latin1' })
  return /comment=([0-9a-f]{40})/.exec(stdout)?.[1] ?? null
}

/** Puts `source` in a folder of its own and builds it there, starting from what the last version has. */
export async function prepare({ home, source, commit, tell = () => {} }) {
  const { current, next } = versions.read(home), last = [next, current].find(name => versions.usable(home, name))
  // The first Mac app kept its one version in "source" and "data".
  const old = last ? { source: join(versions.folder(home, last), 'source'), build: join(versions.folder(home, last), 'build') } : { source: join(home, 'source'), build: join(home, 'data', 'build') }
  const name = `${commit.slice(0, 12)}-${Date.now().toString(36)}`, folder = versions.folder(home, name), place = join(folder, 'source'), scratch = join(folder, 'preparing')
  try {
    await mkdir(folder, { recursive: true })
    await rename(source, place)
    if (!existsSync(join(place, 'sandbox', 'mac', 'window.cjs'))) throw new Error('This version of the source has no Mac app.')
    // Only what changed is downloaded and built again. Installing the same version once more is how to repair it, so that starts from nothing.
    const again = Boolean(last) && versions.about(home, last).commit === commit
    for (const part of again ? [] : ['.', 'server', 'sandbox']) {
      const [now, then] = await Promise.all([place, old.source].map(where => readFile(join(where, part, 'package-lock.json'), 'utf8').catch(() => null)))
      if (now === then && existsSync(join(old.source, part, 'node_modules'))) versions.copy(join(old.source, part, 'node_modules'), join(place, part, 'node_modules'))
    }
    if (!again && existsSync(join(old.build, 'built.json'))) versions.copy(old.build, join(folder, 'build'))
    const { NODE_OPTIONS: _options, npm_execpath: _npm, ...environment } = process.env
    await new Promise((done, failed) => {
      const child = spawn(process.execPath, [join(place, 'sandbox', 'start.mjs'), '--prepare'], { cwd: place, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
        env: { ...environment, PATH: `${join(process.execPath, '..')}:/usr/bin:/bin:/usr/sbin:/sbin`, SANDBOX_DATA: scratch, SANDBOX_BUILDS: join(folder, 'build'), npm_config_cache: join(scratch, 'npm'), npm_config_update_notifier: 'false' } })
      let reason = null
      child.on('message', message => { if (message.type === 'say' && message.text !== 'Ready.') tell(message.text); if (message.type === 'failed') reason = message.text })
      child.once('error', failed)
      child.once('exit', code => code === 0 ? done() : failed(new Error(reason || 'It could not be built.')))
    })
    await rm(scratch, { recursive: true, force: true })
    await rm(join(place, 'server', '.next'), { recursive: true, force: true })
    await writeFile(join(folder, 'version.json'), JSON.stringify({ commit, at: new Date().toISOString() }))
    versions.add(home, name)
    return name
  } catch (error) { await rm(folder, { recursive: true, force: true }); throw error }
}

/** Looks for a newer version and prepares it. Says what happened: none, offline, space, failed or ready. */
export async function update({ home, tell = () => {}, from = places() }) {
  const { current, next } = versions.read(home), commit = versions.about(home, versions.usable(home, next) ? next : current)?.commit
  let found, source
  const waiting = versions.usable(home, next)
  try { found = await newer({ commit, api: from.api, skip: item => versions.givenUp(home, item) }) } catch (error) { return { type: waiting ? 'ready' : 'offline', text: error.message } }
  if (!found) return { type: waiting ? 'ready' : 'none' }
  const { bavail, bsize } = await statfs(home)
  if (bavail * bsize < SPACE) return { type: 'space' }
  tell({ type: 'getting' })
  const work = join(home, 'versions', 'downloading')
  try {
    await rm(work, { recursive: true, force: true }); await mkdir(join(work, 'source'), { recursive: true })
    const answer = await fetch(`${from.archive}/${REPOSITORY}/tar.gz/${found}`, { signal: AbortSignal.timeout(300_000) })
    if (!answer.ok) throw new Error(`GitHub answered ${answer.status}.`)
    await writeFile(join(work, 'source.tar.gz'), Buffer.from(await answer.arrayBuffer()))
    await run('tar', ['-xzf', join(work, 'source.tar.gz'), '-C', join(work, 'source'), '--strip-components', '1'])
    source = join(work, 'source')
  } catch (error) { await rm(work, { recursive: true, force: true }); return { type: 'offline', text: error.message } }
  try { await prepare({ home, source, commit: found }); return { type: 'ready' } } catch (error) {
    versions.trouble(home, found)
    return { type: 'failed', text: error.message }
  } finally { await rm(work, { recursive: true, force: true }) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const options = Object.fromEntries(process.argv.slice(2).map(argument => { const [name, ...value] = argument.replace(/^--/, '').split('='); return [name, value.join('=')] }))
  const home = resolve(options.home)
  if (options.source) {
    try {
      await versions.tidy(home)
      await prepare({ home, source: resolve(options.source), commit: options.commit, tell: text => console.log(`  ${text}`) })
      // What the first Mac app left; its practice church in "data" stays.
      await rm(join(home, 'source'), { recursive: true, force: true }); await rm(join(home, 'data', 'build'), { recursive: true, force: true })
    } catch (error) { console.error(`\n  ${error.message}`); process.exit(1) }
  } else {
    // Quietly, behind whatever the Mac is being used for, and only as long as the app is open.
    setPriority(constants.priority.PRIORITY_LOW)
    process.on('disconnect', () => { try { process.kill(-process.pid, 'SIGKILL') } catch { process.exit(1) } })
    const result = await update({ home, tell: message => process.send?.(message) })
    if (result.text) console.log(result.text)
    if (process.send) process.send(result, () => process.exit(0))
  }
}
