// The addresses of a practice church at sandbox.libre.church. Read by the Worker, which finds the
// right church, and by the program inside its container, which finds the right person.
//
//   https://sandbox.libre.church/                                            the desk (the page with the tabs)
//   https://sandbox.libre.church/join/<church>/<who>/<signature>             what the Phones code points at
//   https://<church>-<who>-<signature>-<site>-sandbox.libre.church/          one person's app, church or libre.show
//
// Every name is one level under libre.church, because the free certificate covers no deeper ones.
// <church> cannot be guessed. The signature is made with that church's own key, so someone who joined
// as a guest cannot become the administrator by editing the address.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { personOf } from '../lib/places.mjs'

export const DESK = 'sandbox.libre.church'
const TAIL = 'sandbox.libre.church', SITES = { app: 'app', church: 'web', show: 'show' }
/** Who the church server and the apps believe they are talking to, in every practice church alike. */
const HOUSE = '0000000000-house-0000000000'
const LETTERS = 'abcdefghijklmnopqrstuvwxyz234567'
const spell = bytes => [...bytes].map(byte => LETTERS[byte & 31]).join('')

export const newCode = () => spell(crypto.getRandomValues(new Uint8Array(10)))
/** Ten letters that only this church's key can make. */
export const sign = (key, what) => spell(createHmac('sha256', key).update(what).digest().subarray(0, 10))
export const fits = (key, what, given) => { const right = Buffer.from(sign(key, what)), said = Buffer.from(String(given ?? '')); return right.length === said.length && timingSafeEqual(right, said) }

/** The parts of a person's address, before anyone checked the signature. */
export function readName(hostname) {
  const match = /^([a-z2-7]{10})-([a-z][a-z0-9]{4})-([a-z2-7]{10})-(app|web|show)-sandbox\.libre\.church$/.exec(String(hostname ?? '').toLowerCase())
  return match && { code: match[1], who: match[2], signature: match[3], site: Object.keys(SITES).find(site => SITES[site] === match[4]) }
}
/** Which kind of address it is, if the signature is right: a tab on the desk, or a phone that joined. */
export const kindOf = (key, { who, signature }) => fits(key, `tab:${who}`, signature) ? 'person' : fits(key, `phone:${who}`, signature) ? 'phone' : null

const phoneNumber = who => /^ph(\d{3})$/.exec(who)?.[1]
const EXTRA_GUESTS = Array.from({ length: 30 }, (_, index) => `gst${String(index + 2).padStart(2, '0')}`)

/** The same functions as localPlaces() in ../lib/places.mjs, for one church. */
export function onlinePlaces({ code, key }) {
  const start = (kind, who) => `${code}-${who}-${sign(key, `${kind}:${who}`)}`
  const address = (from, site) => `https://${from}-${SITES[site]}-${TAIL}`
  const startOf = host => host.hostname.slice(0, HOUSE.length)
  return {
    online: true,
    desk: `https://${DESK}`,
    house: site => address(HOUSE, site),
    at: (host, site) => address(startOf(host), site),
    everyone: { app: address('*', 'app'), church: address('*', 'church'), show: address('*', 'show') },
    /** What stands in for the star, for each person who can have a tab. */
    names: people => Object.fromEntries([...people, ...EXTRA_GUESTS].map(who => [who, start('tab', who)])),
    /** The address in the Phones code, and where it leads. */
    invitation: who => `https://${DESK}/join/${code}/${who}/${sign(key, `join:${who}`)}`,
    invited: path => { const match = /^\/join\/([a-z2-7]{10})\/([a-z0-9]{5})\/([a-z2-7]{10})$/.exec(path); return match && match[1] === code && fits(key, `join:${match[2]}`, match[3]) ? match[2] : null },
    phone: who => address(start('phone', who), 'app'),
    /** A phone's number, as it keeps it in a cookie. */
    keep: who => `${who}.${sign(key, `kept:${who}`)}`,
    kept: value => { const [who, signature] = String(value ?? '').split('.'); return phoneNumber(who) && fits(key, `kept:${who}`, signature) ? who : null },
    read(header) {
      const hostname = String(header ?? '').toLowerCase().split(':')[0]
      if (hostname === DESK) return { kind: 'desk', hostname }
      if (hostname.startsWith(`${HOUSE}-`)) return { kind: 'house', hostname }
      const name = readName(hostname), kind = name?.code === code ? kindOf(key, name) : null
      const number = kind === 'phone' ? phoneNumber(name.who) : null
      const person = kind ? number ? { key: name.who, label: `Phone ${Number(number)}`, email: null } : personOf(name.who) : null
      return person ? { kind, hostname, site: name.site, person } : null
    },
    fromHouse: (text, host) => text.replaceAll(HOUSE, startOf(host)),
    toHouse: (text, host) => text.replaceAll(startOf(host), HOUSE),
    ours: hostname => hostname.startsWith(`${HOUSE}-`),
  }
}
export const HOUSE_PLACES = onlinePlaces({ code: 'aaaaaaaaaa', key: 'only for the addresses of the house' })
