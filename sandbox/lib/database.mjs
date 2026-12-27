// A real PostgreSQL of the sandbox's own, kept in sandbox/.data and stopped with it. Nothing has to
// be installed: the embedded-postgres package brings the program. Starting points and saved points
// are whole databases, copied when someone starts over.
import EmbeddedPostgres from 'embedded-postgres'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import pg from 'pg'

const run = promisify(execFile)
export const WORKING = 'church'
const name = value => { if (!/^[a-z][a-z0-9_]{0,62}$/.test(value)) throw new Error(`"${value}" is not a database name.`); return `"${value}"` }

/** npm may skip packages' install scripts; this one only links the database's own library files. */
async function finishInstall() {
  const platform = { win32: 'windows' }[process.platform] ?? process.platform
  const require = createRequire(import.meta.url)
  let folder
  try { folder = dirname(require.resolve(`@embedded-postgres/${platform}-${process.arch}/package.json`)) } catch {
    try { folder = join(dirname(require.resolve('embedded-postgres')), '..', '..', '@embedded-postgres', `${platform}-${process.arch}`) } catch { return null }
  }
  const script = join(folder, 'scripts', 'hydrate-symlinks.js')
  if (existsSync(script)) await (await import(pathToFileURL(script).href)).hydrateSymlinks()
  return folder
}

export async function startDatabase({ folder, port, password, log = () => {} }) {
  const programs = await finishInstall()
  // Left running by a sandbox that was killed: ask it to stop first.
  if (programs && existsSync(join(folder, 'postmaster.pid'))) {
    await run(join(programs, 'native', 'bin', process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl'), ['-D', folder, '-m', 'fast', '-w', '-t', '20', 'stop']).catch(() => {})
  }
  // Not named like our "sandbox" schema: PostgreSQL would then put the church's own tables in it.
  const server = new EmbeddedPostgres({ databaseDir: folder, port, user: 'keeper', password, persistent: true, onLog: log, onError: log,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    // Practice data: speed matters more than surviving a power cut.
    postgresFlags: ['-c', 'listen_addresses=127.0.0.1', '-c', 'unix_socket_directories=', '-c', 'fsync=off', '-c', 'max_connections=60'] })
  if (!existsSync(join(folder, 'PG_VERSION'))) await server.initialise()
  await server.start()

  const url = database => `postgresql://keeper:${encodeURIComponent(password)}@127.0.0.1:${port}/${database}`
  const admin = new pg.Pool({ connectionString: url('postgres'), max: 2 })
  admin.on('error', () => {})
  return {
    url,
    async names() { return (await admin.query('SELECT datname FROM pg_database WHERE NOT datistemplate')).rows.map(row => row.datname) },
    async create(database) { await admin.query(`CREATE DATABASE ${name(database)}`) },
    /** Copies a whole database. Both must be unused; anyone still connected is let go. */
    async copy(from, to) {
      await this.drop(to)
      await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()', [from])
      await admin.query(`CREATE DATABASE ${name(to)} TEMPLATE ${name(from)}`)
    },
    async drop(database) { await admin.query(`DROP DATABASE IF EXISTS ${name(database)} WITH (FORCE)`) },
    async stop() { await admin.end().catch(() => {}); await server.stop() },
  }
}

/** Tables whose changes are bookkeeping, not something anyone would see on a page. */
const QUIET = /^(payload_|community_auth_|community_sessions|users|users_sessions|workspace_activity|sync_|syncshow_|encrypted_sync)/

/**
 * The working database, watched: `onChange` hears which tables changed, moments after it happened,
 * whoever changed them (a page, a payment, the server itself).
 */
export async function openWorking(url, onChange) {
  const pool = new pg.Pool({ connectionString: url, max: 4 })
  pool.on('error', () => {})
  await pool.query(`
    CREATE OR REPLACE FUNCTION sandbox.tell() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_notify('sandbox', TG_TABLE_NAME); RETURN NULL; END $$`)
  const tables = (await pool.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`)).rows.map(row => row.tablename).filter(table => !QUIET.test(table))
  for (const table of tables) {
    await pool.query(`CREATE OR REPLACE TRIGGER sandbox_tell AFTER INSERT OR UPDATE OR DELETE ON public.${pg.escapeIdentifier(table)} FOR EACH STATEMENT EXECUTE FUNCTION sandbox.tell()`)
  }
  const ear = new pg.Client({ connectionString: url })
  ear.on('error', () => {})
  await ear.connect()
  let heard = new Set(), timer = null
  ear.on('notification', ({ payload }) => {
    heard.add(payload)
    // One save touches several tables; tell about them together.
    timer ??= setTimeout(() => { const changed = [...heard]; heard = new Set(); timer = null; onChange(changed) }, 120)
  })
  await ear.query('LISTEN sandbox')
  return { query: (...args) => pool.query(...args), async close() { clearTimeout(timer); await ear.end().catch(() => {}); await pool.end().catch(() => {}) } }
}

/** The sandbox's own notes live next to the church's data, so starting over and saved points include them. */
export async function addSandboxTables(url) {
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    await client.query(`
      CREATE SCHEMA IF NOT EXISTS sandbox;
      CREATE TABLE IF NOT EXISTS sandbox.mail (id serial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), "to" text NOT NULL, sender text, subject text, html text, text text, read boolean NOT NULL DEFAULT false);
      CREATE TABLE IF NOT EXISTS sandbox.mailboxes (address text PRIMARY KEY, who text NOT NULL);
      CREATE TABLE IF NOT EXISTS sandbox.activity (id serial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), who text, label text NOT NULL, text text NOT NULL);
      CREATE TABLE IF NOT EXISTS sandbox.stripe (id text PRIMARY KEY, kind text NOT NULL, at timestamptz NOT NULL DEFAULT now(), body jsonb NOT NULL);`)
  } finally { await client.end() }
}
