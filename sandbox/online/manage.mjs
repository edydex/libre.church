// Looks after sandbox.libre.church. Read README.md before the first deploy.
//   node sandbox/online/manage.mjs deploy    puts it online, or updates it (needs Docker running)
//   node sandbox/online/manage.mjs status    what is awake, and the hours used
//   node sandbox/online/manage.mjs off       takes it offline within a minute; everything in it is kept
//   node sandbox/online/manage.mjs check     builds everything as for a deploy, but sends nothing
import { spawn } from 'node:child_process'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const HERE = import.meta.dirname, SETTINGS = join(HERE, 'wrangler.jsonc'), CLOSED = join(HERE, '.wrangler-closed.json')
const [command, ...rest] = process.argv.slice(2)

function wrangler(...args) {
  const [program, ...before] = (process.env.WRANGLER ?? 'npx --yes wrangler@4.177.0').split(' ')
  return new Promise((done, failed) => spawn(program, [...before, ...args, ...rest], { cwd: HERE, stdio: 'inherit', env: { ...process.env, WRANGLER_DOCKER_BIN: join(HERE, 'docker.sh') } })
    .once('error', failed).once('exit', code => code === 0 ? done() : failed(new Error(`wrangler ${args[0]} did not finish.`))))
}
async function status() {
  const answer = await fetch('https://sandbox.libre.church/status.json', { signal: AbortSignal.timeout(20_000) }).catch(error => { throw new Error(`sandbox.libre.church did not answer (${error.cause?.code ?? error.message}).`) })
  if (!answer.ok) throw new Error(`sandbox.libre.church answered ${answer.status}.`)
  const now = await answer.json()
  console.log(`
  ${now.open ? now.full ? `Online, and refusing new visitors: ${now.full.toLowerCase()}` : 'Online' : 'Offline (everything is kept)'}
  Awake now        ${now.awake} of ${now.awakeAtMost}
  Hours today      ${now.hoursToday} of ${now.hoursTodayAtMost}
  Hours, 32 days   ${now.hoursInLast32Days} of ${now.hoursAtMost}
  Sent, 32 days    ${now.gigabytesSent} of ${now.gigabytesAtMost} GB
  Churches kept    ${now.kept} of ${now.keptAtMost}
`)
}
/** The same Worker without its image, so it needs no Docker, and closed: it can start nothing. */
async function off() {
  const settings = JSON.parse((await readFile(SETTINGS, 'utf8')).replace(/^\s*\/\/.*$/gm, ''))
  settings.vars.OPEN = 'no'
  for (const container of settings.containers) delete container.images
  await writeFile(CLOSED, JSON.stringify(settings))
  try { await wrangler('deploy', '--config', CLOSED) } finally { await rm(CLOSED, { force: true }) }
  console.log('\n  Offline. Whatever was awake saves itself and stops within a minute. "deploy" puts it back.\n')
}

const commands = { deploy: () => wrangler('deploy', '--config', SETTINGS), check: () => wrangler('deploy', '--dry-run', '--config', SETTINGS), status, off }
if (!commands[command]) { console.log((await readFile(import.meta.filename, 'utf8')).split('\n').filter(line => line.startsWith('//   ')).map(line => line.slice(3)).join('\n')); process.exit(command ? 1 : 0) }
try { await commands[command]() } catch (error) { console.error(`\n  ${error.message}\n`); process.exit(1) }
