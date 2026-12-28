// Runs the real church server (server/, as built for production) for the practice church.
import { spawn } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CHURCH, localPlaces } from './places.mjs'

const secure = address => address.replace(/^http:/, 'https:')

/**
 * The server's settings. Only these and what a program needs to run at all: nothing from the
 * developer's own environment (a real database, real keys) can reach the practice church.
 */
export function churchEnvironment({ ports, places = localPlaces(ports), databaseUrl, secret, files, emails = true }) {
  const kept = Object.fromEntries(['PATH', 'Path', 'HOME', 'USERPROFILE', 'SystemRoot', 'TMPDIR', 'TEMP', 'TMP', 'LANG'].flatMap(key => process.env[key] ? [[key, process.env[key]]] : []))
  return {
    ...kept, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', PORT: String(ports.church), HOSTNAME: '127.0.0.1',
    DATABASE_URL: databaseUrl, PAYLOAD_SECRET: secret,
    COMMUNITY_ID: CHURCH.id, COMMUNITY_NAME: CHURCH.name, COMMUNITY_DESCRIPTION: 'A made-up church for trying things out.', COMMUNITY_TIME_ZONE: CHURCH.timeZone,
    COMMUNITY_PUBLIC_URL: places.house('church'), COMMUNITY_AUTH_ENABLED: 'true',
    // The server puts only https links in sign-in emails; the gateway turns them into this computer's.
    LIBRE_CHURCH_APP_URL: secure(places.house('app')), HERITAGE_APP_URL: secure(places.house('app')), LIBRE_SHOW_URL: places.house('show'), LIBRE_SHOW_APP_URL: places.house('show'),
    HERITAGE_APP_ORIGINS: places.house('app'), HERITAGE_SERMON_MEDIA_PATH: join(files, 'sermon-media'),
    TRANSLATION_PROCESSOR_URL: 'http://127.0.0.1:9',
    ...(emails ? { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(ports.mail) } : {}), SMTP_FROM: 'church@practice.test', SMTP_FROM_NAME: CHURCH.name,
    SANDBOX_STRIPE: `http://127.0.0.1:${ports.stripe}`,
    NODE_OPTIONS: `--no-deprecation --import=${pathToFileURL(join(import.meta.dirname, 'outbound.mjs')).href}`,
  }
}

export function createChurch({ folder, logFile, environment, port }) {
  let child = null
  // However this program ends, the church server does not stay behind.
  process.on('exit', () => child?.kill('SIGKILL'))
  const address = `http://127.0.0.1:${port}`
  return {
    address,
    get running() { return Boolean(child) },
    async start() {
      const log = createWriteStream(logFile, { flags: 'a' })
      const started = spawn(process.execPath, ['server.js'], { cwd: folder, env: { ...environment(), SANDBOX_HELD: '1' }, stdio: ['pipe', 'pipe', 'pipe'] })
      child = started
      started.stdout.pipe(log, { end: false }); started.stderr.pipe(log, { end: false })
      let ended = false
      started.once('exit', () => { ended = true; if (child === started) child = null; log.end() })
      for (const until = Date.now() + 90_000; Date.now() < until; await new Promise(resolve => setTimeout(resolve, 200))) {
        if (ended) throw new Error(`The church server stopped while starting. See ${logFile}.`)
        // Not a page that works without the database: the first question that needs it is when the server
        // brings an older database up to date, and one that cannot be is no church to open.
        const answer = await fetch(`${address}/api/access`, { signal: AbortSignal.timeout(60_000) }).catch(() => null)
        if (answer?.ok) return
      }
      throw new Error(`The church server did not start. See ${logFile}.`)
    },
    async stop() {
      const stopping = child
      if (!stopping) return
      await new Promise(resolve => {
        const force = setTimeout(() => stopping.kill('SIGKILL'), 2000)
        stopping.once('exit', () => { clearTimeout(force); resolve() })
        stopping.kill()
      })
    },
  }
}
