// Who is who, and where each of them "lives". Every person gets an address of their own
// (guest.sandbox.localhost, admin.sandbox.localhost, …), so each tab has its own sign-in, exactly as
// separate browsers would. Browsers send *.localhost to this computer without any setup.
//
// The church server and the apps believe their address is house.sandbox.localhost; the gateway
// swaps it for the visitor's own. All names have five letters on purpose: the swap then never
// changes a page's length, which Next.js pages depend on.

export const DESK = 'sandbox.localhost'
export const HOUSE = `house.${DESK}`
export const CHURCH = { id: 'practice-church', name: 'Practice Church', timeZone: 'America/Los_Angeles' }

/** The people with tabs of their own. `email` finds their account; guests have none. */
export const PEOPLE = {
  guest: { label: 'Guest', about: 'A visitor or parent. Not signed in.', email: null },
  admin: { label: 'Administrator', name: 'Peter Walker', about: 'Sees and changes everything.', email: 'peter@practice.test' },
  lead1: { label: 'Leader 1', name: 'Sam Turner', about: 'Sees only the teams they lead.', email: 'sam@practice.test' },
  lead2: { label: 'Leader 2', name: 'Galina Frost', about: 'Sees only the teams they lead.', email: 'galina@practice.test' },
  event: { label: 'Organizer', name: 'Alex Morgan', about: 'Organizes events, and sees sign-ups only for their own.', email: 'alex@practice.test' },
  money: { label: 'Treasurer', name: 'Nina Cole', about: 'Sees every sign-up and payment.', email: 'nina@practice.test' },
  basic: { label: 'Member', name: 'Omar Field', about: 'An ordinary member.', email: 'omar@practice.test' },
}
const EXTRA_GUEST = /^gst(\d\d)$/

/** A person's details by their key; extra guests are gst02, gst03, … */
export function personOf(key) {
  if (Object.hasOwn(PEOPLE, key ?? '')) return { key, ...PEOPLE[key] }
  const extra = EXTRA_GUEST.exec(key ?? '')
  return extra ? { key, ...PEOPLE.guest, label: `Guest ${Number(extra[1])}` } : null
}

/** What a Host header means here: the desk, someone's own address, the house itself, or an address on the network. */
export function readHost(header) {
  const match = /^([a-z0-9.-]+)(?::(\d+))?$/.exec(String(header || '').toLowerCase())
  if (!match) return null
  const hostname = match[1]
  if (hostname === DESK || hostname === 'localhost' || hostname === '127.0.0.1') return { kind: 'desk', hostname }
  if (hostname === HOUSE) return { kind: 'house', hostname }
  if (hostname.endsWith(`.${DESK}`)) {
    const person = personOf(hostname.slice(0, -DESK.length - 1))
    return person ? { kind: 'person', hostname, person } : null
  }
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) ? { kind: 'network', hostname } : null
}

export const isHere = address => address === '::1' || /^(::ffff:)?127\./.test(address || '')

/** The house address in a page, a header or an email becomes this visitor's own. */
export const fromHouse = (text, hostname) => text.replace(/https:\/\/house\.sandbox\.localhost/gi, `http://${hostname}`).replace(/house\.sandbox\.localhost(?=:|%3A|\b)/gi, hostname)
/** And back, for what a visitor sends. */
export const toHouse = (text, hostname) => text.replaceAll(hostname, HOUSE)

/**
 * The addresses of a sandbox on this computer: one name per person, one port per site ("app", "church"
 * and "show"). online/places.mjs has the same functions for sandbox.libre.church.
 */
export function localPlaces(ports) {
  const port = { app: ports.app, church: ports.site, show: ports.show }
  return {
    online: false,
    desk: `http://${DESK}:${ports.app}`,
    house: site => `http://${HOUSE}:${port[site]}`,
    at: (host, site) => `http://${host.hostname}:${port[site]}`,
    /** Every person's address, for the page with the tabs: their key goes in place of the star. */
    everyone: { app: `http://*.${DESK}:${port.app}`, church: `http://*.${DESK}:${port.church}`, show: `http://*.${DESK}:${port.show}` },
    read: readHost,
    fromHouse: (text, host) => fromHouse(text, host.hostname),
    toHouse: (text, host) => toHouse(text, host.hostname),
    ours: hostname => /(^|\.)sandbox\.localhost$|^\d+\.\d+\.\d+\.\d+$/.test(hostname),
  }
}
