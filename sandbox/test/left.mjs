// Which programs of an installed Mac app are still running.
import { execFileSync } from 'node:child_process'
import { readlinkSync } from 'node:fs'

export const commands = () => execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).split('\n')
/** The folder a program works in. */
function folderOf(pid) {
  try { return process.platform === 'linux' ? readlinkSync(`/proc/${pid}/cwd`) : /^n(.*)$/m.exec(execFileSync('lsof', ['-a', '-p', pid, '-d', 'cwd', '-Fn'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))?.[1] ?? '' } catch { return '' }
}
/** Everything started from this folder, except shells and the check itself. The church server goes by another name, so it is known by where it works. */
export const left = home => commands().filter(line => {
  const [, pid, command] = /^\s*(\d+) (.*)$/.exec(line) ?? []
  if (!pid || Number(pid) === process.pid || /^(\/bin\/)?(ba|z)?sh /.test(command) || /\bmac-\w+\.mjs/.test(command)) return false
  return command.includes(home) || (command.startsWith('next-server') && folderOf(pid).includes(home))
})
