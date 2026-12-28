// npm run sandbox: a practice church in your browser.
import { spawn } from 'node:child_process'
import { get } from 'node:http'
import { dirname, join, resolve } from 'node:path'
import { installed, updateCheckout } from './lib/checkout.mjs'

const HELP = `A practice church in your browser: the real app and church server with made-up people.

  npm run sandbox                    start it, as you left it last time
  npm run sandbox -- --fresh         start over with an empty church: only its people
  npm run sandbox -- --fresh=new     start over with songs and weekly services
  npm run sandbox -- --fresh=camp    start over with Kids Camp filled in
  npm run sandbox -- --port=5400     use other ports (it needs seven in a row)
  npm run sandbox -- --no-open       do not open the browser
  npm run sandbox -- --no-update     stay on this version (otherwise a copy on main gets the newest one first)
  npm run sandbox -- --prepare       only install and build, for a quick start later

On a Mac it can also be an app of its own: see sandbox/README.md.`

const options = Object.fromEntries(process.argv.slice(2).map(argument => { const [name, value] = argument.replace(/^--/, '').split('='); return [name, value ?? true] }))
if (options.help || options.h) { console.log(HELP); process.exit(0) }
const unknown = Object.keys(options).filter(name => !['fresh', 'port', 'no-open', 'no-update', 'no-show', 'prepare'].includes(name))
if (unknown.length) { console.error(`Not known: --${unknown[0]}\n\n${HELP}`); process.exit(1) }
const [major, minor] = process.versions.node.split('.').map(Number)
if (major < 22 || (major === 22 && minor < 13)) { console.error(`The sandbox needs Node.js 22.13 or newer (this is ${process.versions.node}).`); process.exit(1) }

const root = resolve(import.meta.dirname, '..'), port = Number(options.port ?? 4400)
// The Mac app (mac/window.cjs) starts this file too, listens to what it says, and keeps the data and what it builds in folders of its own.
const app = message => process.send?.(message)
const say = text => { console.log(`  ${text}`); app({ type: 'say', text }) }
const data = process.env.SANDBOX_DATA ? resolve(process.env.SANDBOX_DATA) : join(import.meta.dirname, '.data')
const builds = process.env.SANDBOX_BUILDS ? resolve(process.env.SANDBOX_BUILDS) : join(data, 'build')
let stop = () => process.exit(0)
process.on('disconnect', () => stop())
console.log('\nlibre.church sandbox')

function openBrowser(address) {
  if (options['no-open']) return
  const [program, args] = process.platform === 'darwin' ? ['open', [address]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', address]] : ['xdg-open', [address]]
  spawn(program, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref()
}
/** Is one already open on these ports? Then this start only shows it. */
const running = () => new Promise(done => {
  get({ host: '127.0.0.1', port, path: '/__sandbox/state', headers: { Host: `sandbox.localhost:${port}` }, timeout: 3000 }, answer => { answer.resume(); done(answer.statusCode === 200) }).on('error', () => done(false)).on('timeout', () => done(false))
})
if (!options.prepare && await running()) {
  say(`It is already running: http://sandbox.localhost:${port}/`)
  if (options.fresh) say('To start over, use “Start over” on the page.')
  openBrowser(`http://sandbox.localhost:${port}/`)
  process.exit(0)
}

// The newest version first. It continues in a program of its own, since this one was already read.
const changes = process.send || options['no-update'] || options.prepare ? 0 : await updateCheckout(root)
if (changes) {
  say(`Updated to the newest version (${changes} ${changes === 1 ? 'change' : 'changes'}).`)
  // Ctrl+C reaches both; this one waits for the other to finish.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { if (signal !== 'SIGINT') next.kill(signal) })
  const next = spawn(process.execPath, [import.meta.filename, ...process.argv.slice(2), '--no-update'], { stdio: 'inherit' })
  process.exit(await new Promise(done => next.once('exit', (code, signal) => done(code ?? (signal ? 1 : 0)))))
}

/** The packages of the app, the church server and the sandbox, installed once and again when they change. */
async function install(folder, extra = []) {
  if (await installed(folder)) return
  say(`Installing packages in ${folder === root ? 'the app' : folder.slice(root.length + 1)}…`)
  const npm = process.env.npm_execpath ?? join(dirname(process.execPath), process.platform === 'win32' ? 'node_modules/npm/bin/npm-cli.js' : '../lib/node_modules/npm/bin/npm-cli.js')
  return new Promise((done, failed) => spawn(process.execPath, [npm, 'ci', '--no-audit', '--no-fund', '--loglevel=error', ...extra], { cwd: folder, stdio: ['ignore', 'ignore', 'inherit'] })
    .once('exit', code => code === 0 ? done() : failed(new Error(`npm ci did not finish in ${folder}.`))))
}

try {
  await install(root)
  await install(join(root, 'server'), ['--legacy-peer-deps'])
  await install(import.meta.dirname)
  const { prepareSandbox, startSandbox } = await import('./sandbox.mjs')
  if (options.prepare) {
    await prepareSandbox({ data, builds, show: !options['no-show'], tell: say })
    say('Ready.')
    process.removeAllListeners('disconnect')
    if (process.connected) process.disconnect()
    // It ends by itself: process.exit() would cut off the database package, which then complains.
  } else {
    const sandbox = await startSandbox({ port, data, builds, from: options.fresh === true ? 'empty' : options.fresh || null, show: !options['no-show'], tell: say })
    console.log(`\n  Open ${sandbox.address}\n  Press Ctrl+C to stop. Everything is kept for next time.\n`)
    openBrowser(sandbox.address)
    app({ type: 'open', address: sandbox.address })
    let stopping = false
    stop = async () => { if (stopping) return; stopping = true; console.log('  Closing…'); await sandbox.stop().then(() => process.removeAllListeners('exit'), () => {}); process.exit(0) }
    // The database package would answer these too, and end the program before the church server has stopped.
    // (Once everything has stopped, above, it has nothing left to do or to say.)
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.removeAllListeners(signal).on(signal, stop)
  }
} catch (error) {
  // The database package gives no reason when it does not start; its own words are in the log.
  const text = error?.code === 'EADDRINUSE' ? `Port ${error.port} is in use. Add -- --port=5400 to use other ports.` : error?.message ?? `The database did not start. The details are in ${join(data, 'sandbox.log')}`
  console.error(`\n  ${text}\n`)
  app({ type: 'failed', text })
  process.exit(1)
}
