// Loaded into the church server before anything else (node --import), only by the sandbox.
// It keeps the practice church on this computer: calls to Stripe go to the sandbox's stand-in, and
// any other connection leaving the computer is refused. The server's own code stays as it is.
import net from 'node:net'
import { isMainThread } from 'node:worker_threads'

const standIn = process.env.SANDBOX_STRIPE
if (!standIn) throw new Error('The sandbox did not say where its stand-in for Stripe is.')
const local = host => !host || host === 'localhost' || host === '::1' || /^127\./.test(host)

const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  // net.connect() passes its arguments on as one prepared list.
  const options = Array.isArray(args[0]) ? args[0][0] : args[0]
  const host = options && typeof options === 'object' ? options.host : typeof args[1] === 'string' ? args[1] : null
  if (!(options && typeof options === 'object' && options.path) && !local(host)) {
    const error = Object.assign(new Error(`The sandbox does not contact ${host}.`), { code: 'ECONNREFUSED' })
    process.nextTick(() => this.destroy(error))
    return this
  }
  return connect.apply(this, args)
}

const realFetch = globalThis.fetch
globalThis.fetch = (input, init) => {
  const address = String(input?.url ?? input)
  return address.startsWith('https://api.stripe.com/') ? realFetch(standIn + address.slice('https://api.stripe.com'.length), init) : realFetch(input, init)
}

// The sandbox holds the other end of this program's input. When it is gone, however it ended, so is
// this, at once: a server that is closing politely can wait forever for a database that has stopped.
const end = () => process.kill(process.pid, 'SIGKILL')
if (process.env.SANDBOX_HELD && isMainThread) process.stdin.on('end', end).on('error', end).resume()
