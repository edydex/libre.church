// Runs once while the image is made: builds the app, libre.show and the church server, and fills in
// both starting points, so that opening a practice church only has to start programs.
import { randomBytes } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { build } from '../lib/build.mjs'
import { startDatabase } from '../lib/database.mjs'
import { prepareStarts } from '../lib/starts.mjs'
import { portsFrom } from '../sandbox.mjs'
import { HOUSE_PLACES as places } from './places.mjs'

const root = resolve(import.meta.dirname, '..', '..'), data = process.env.SANDBOX_DATA ?? '/sandbox-data', ports = portsFrom(8080)
const tell = text => console.log(text), log = text => process.stdout.write(text)
await mkdir(join(data, 'files'), { recursive: true })
await build({ root, data, builds: join(data, 'build'), places, log, tell })
// The church server runs from its own copy.
await rm(join(data, 'build', 'server'), { recursive: true, force: true })

const secret = randomBytes(32).toString('base64url'), at = new Date().toISOString()
const database = await startDatabase({ folder: join(data, 'database'), port: ports.database, password: secret })
await prepareStarts({ database, root, data, ports, places, secret, fingerprint: 'image', log, tell })
await database.stop()
await writeFile(join(data, 'made.json'), JSON.stringify({ at, secret }))
tell('The image has everything a practice church needs.')
