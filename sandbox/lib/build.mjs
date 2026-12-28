// Builds the same programs the church uses: the app, libre.show and the church server. Each is built
// again only when its code changed.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdir, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { HOUSE } from './places.mjs'

const SKIP = new Set(['node_modules', '.next', 'dist', 'dist-show', '.data', '.git', 'media', 'android', 'tests', 'test'])
async function filesIn(path) {
  const found = await stat(path).catch(() => null)
  if (!found) return []
  if (found.isFile()) return [path]
  const entries = await readdir(path, { withFileTypes: true })
  return (await Promise.all(entries.filter(entry => !SKIP.has(entry.name)).map(entry => filesIn(join(path, entry.name))))).flat()
}
/** Changes when any of these files does. */
export async function fingerprint(root, paths, extra = '') {
  const files = (await Promise.all(paths.map(path => filesIn(join(root, path))))).flat().sort()
  const hash = createHash('sha256').update(extra)
  for (const file of files) hash.update(relative(root, file)).update('\0').update(await readFile(file))
  return hash.digest('hex').slice(0, 24)
}

/** Runs a Node program and keeps what it said for when it fails. */
export function runNode(args, { cwd, env = {}, log }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, env: { ...process.env, NODE_OPTIONS: '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
    let said = ''
    for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { said = (said + data).slice(-8000); log(String(data)) })
    child.once('error', reject)
    child.once('exit', code => code === 0 ? resolve() : reject(new Error(`This did not finish: node ${args.slice(0, 3).join(' ')}\n${said.slice(-3000)}`)))
  })
}

/** Built once for these ports; the gateway puts in the ones in use. */
export const BUILT_FOR = { app: 4400, show: 4402 }

/**
 * `builds` keeps what was built, which several sandboxes can share. The church server runs from a copy
 * in `data`, so building again never disturbs one that is running.
 */
export async function build({ root, data, builds, places, show = true, log, tell }) {
  await mkdir(builds, { recursive: true })
  const file = join(builds, 'built.json'), before = await readFile(file, 'utf8').then(JSON.parse).catch(() => ({})), now = { ...before }
  const outputs = { app: join(builds, 'app'), show: join(builds, 'show'), server: join(builds, 'server') }, running = join(data, 'server')
  const exists = path => stat(path).then(() => true, () => false)
  const vite = join(root, 'node_modules', 'vite', 'bin', 'vite.js')
  const addresses = { VITE_LIBRE_CHURCH_URL: `http://${HOUSE}:${BUILT_FOR.app}`, VITE_HANDOFF_ORIGINS: `http://${HOUSE}:${BUILT_FOR.show}` }

  const app = await fingerprint(root, ['src', 'vendor', 'public', 'index.html', 'vite.config.js', 'package-lock.json'])
  if (before.app !== app || !await exists(join(outputs.app, 'index.html'))) {
    tell('Building the church app…')
    await runNode([vite, 'build', '--outDir', outputs.app, '--emptyOutDir'], { cwd: root, env: addresses, log })
    now.app = app
  }
  if (show) {
    const code = await fingerprint(root, ['src', 'show', 'vendor', 'vite.show.config.js', 'package-lock.json'])
    if (before.show !== code || !await exists(join(outputs.show, 'index.html'))) {
      tell('Building libre.show…')
      await runNode([vite, 'build', '--config', 'vite.show.config.js', '--outDir', outputs.show, '--emptyOutDir'], { cwd: root, env: addresses, log })
      now.show = code
    }
  }
  const server = await fingerprint(root, ['server/src', 'server/packages', 'server/public', 'server/next.config.ts', 'server/tsconfig.json', 'server/package-lock.json'])
  if (before.server !== server || !await exists(join(outputs.server, 'server.js'))) {
    tell('Building the church server (about a minute the first time)…')
    const folder = join(root, 'server'), made = join(folder, '.next', 'standalone')
    await rm(made, { recursive: true, force: true })
    // Next.js rewrites this file when it builds. It is part of the source, so it goes back as it was.
    const types = join(folder, 'next-env.d.ts'), kept = await readFile(types)
    await runNode([join(folder, 'node_modules', 'next', 'dist', 'bin', 'next'), 'build', '--webpack'], { cwd: folder, log,
      env: { NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', PAYLOAD_SECRET: 'only-for-building-0123456789abcdef', DATABASE_URL: 'postgresql://127.0.0.1:9/none', COMMUNITY_PUBLIC_URL: places?.house('church') ?? `http://${HOUSE}:4401`, TRANSLATION_PROCESSOR_URL: 'http://127.0.0.1:9' } }).finally(() => writeFile(types, kept))
    await rm(outputs.server, { recursive: true, force: true })
    await cp(made, outputs.server, { recursive: true, verbatimSymlinks: true })
    await cp(join(folder, '.next', 'static'), join(outputs.server, '.next', 'static'), { recursive: true })
    await cp(join(folder, 'public'), join(outputs.server, 'public'), { recursive: true })
    now.server = server
  }
  await writeFile(file, JSON.stringify(now))

  if (await readFile(join(running, 'code'), 'utf8').catch(() => '') !== server) {
    await rm(running, { recursive: true, force: true })
    await cp(outputs.server, running, { recursive: true, verbatimSymlinks: true })
    // Pictures people add stay when the server is built again.
    const media = join(data, 'files', 'media')
    await mkdir(media, { recursive: true })
    await rm(join(running, 'media'), { recursive: true, force: true })
    await symlink(media, join(running, 'media'), 'junction')
    await writeFile(join(running, 'code'), server)
  }
  return { app: outputs.app, show: show ? outputs.show : null, server: running, serverCode: server }
}
