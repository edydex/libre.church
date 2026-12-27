// This computer's addresses on the local network, the most likely one first.
import { createSocket } from 'node:dgram'
import { networkInterfaces } from 'node:os'

/** The address the computer would use to reach the internet. Nothing is sent. */
const usual = () => new Promise(resolve => {
  const socket = createSocket('udp4')
  const done = address => { try { socket.close() } catch { /* closed */ } resolve(address) }
  socket.once('error', () => done(null))
  socket.connect(9, '192.0.2.1', () => done(socket.address().address))
})

export async function networkAddresses() {
  const first = await usual()
  const virtual = /^(docker|veth|br-|virbr|lxc|lxd|vmnet|vboxnet|cni|podman)/
  return Object.entries(networkInterfaces()).flatMap(([name, list]) => (list ?? [])
    .filter(item => item.family === 'IPv4' && !item.internal && !item.address.startsWith('169.254.') && !virtual.test(name)).map(item => item.address))
    .sort((a, b) => Number(b === first) - Number(a === first))
}
