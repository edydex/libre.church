// Keeps a copy of the repository that is only used for the sandbox up to date (npm run sandbox).
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/**
 * Brings a clean checkout of main to the newest main. Says how many commits came in: 0 when there was
 * nothing, or when this is not for us to change (another branch, own changes, no git, no connection).
 */
export async function updateCheckout(root) {
  const git = async (...args) => (await run('git', ['-C', root, ...args], { timeout: 20_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -oBatchMode=yes' } })).stdout.trim()
  try {
    if (!existsSync(join(root, '.git')) || await git('symbolic-ref', '--short', 'HEAD') !== 'main' || await git('status', '--porcelain')) return 0
    await git('fetch', '--quiet', 'origin', 'main')
    const count = Number(await git('rev-list', '--count', 'HEAD..FETCH_HEAD'))
    if (count) await git('merge', '--quiet', '--ff-only', 'FETCH_HEAD')
    return count
  } catch { return 0 }
}

/** Whether the packages in a folder are the ones its package-lock.json asks for. */
export async function installed(folder) {
  const read = async path => JSON.parse(await readFile(join(folder, path), 'utf8')).packages
  if (!existsSync(join(folder, 'node_modules'))) return false
  try {
    const [wanted, there] = await Promise.all([read('package-lock.json'), read('node_modules/.package-lock.json')])
    const own = wanted[''] ?? {}
    return Object.entries(there).every(([path, item]) => wanted[path]?.version === item.version)
      && Object.keys({ ...own.dependencies, ...own.devDependencies }).every(name => there[`node_modules/${name}`])
  } catch { return true }
}
