// Profile photos for the church directory and the church app. A member sets or removes their own;
// owners and administrators can set or remove anyone's. Photos are never public files: the app
// shows them through signed links that stop working after a while, like event files.
import { createHmac, timingSafeEqual } from 'node:crypto'

export const PEOPLE_PHOTOS_DIR = 'media/people-photos'
export const PEOPLE_PHOTO_MAX_BYTES = 10 * 1024 * 1024
/** Pictures a phone or browser makes; nothing a browser would run (no SVG). */
export const PEOPLE_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp']
/** Links last at least this long; they change only every few hours, so the app can keep pictures cached. */
const LINK_SECONDS = 12 * 60 * 60
const LINK_STEP_SECONDS = 6 * 60 * 60

const secret = () => {
  const value = process.env.PAYLOAD_SECRET || ''
  if (value.length < 32) throw new Error('PAYLOAD_SECRET must be at least 32 characters.')
  return value
}
const sign = (id: string, expires: number) => createHmac('sha256', secret()).update(`heritage-people-photo-v1.${id}.${expires}`).digest('base64url')

export function photoToken(id: number | string, nowSeconds = Date.now() / 1000) {
  const expires = Math.ceil(nowSeconds / LINK_STEP_SECONDS) * LINK_STEP_SECONDS + LINK_SECONDS
  return `${expires}.${sign(String(id), expires)}`
}

export function validPhotoToken(id: number | string, token: string | null | undefined, nowSeconds = Date.now() / 1000) {
  const match = /^(\d{9,12})\.([A-Za-z0-9_-]{20,})$/.exec(String(token || ''))
  if (!match) return false
  const expires = Number(match[1])
  if (expires < nowSeconds || expires > nowSeconds + LINK_SECONDS + LINK_STEP_SECONDS + 60) return false
  const expected = Buffer.from(sign(String(id), expires))
  const given = Buffer.from(match[2])
  return expected.length === given.length && timingSafeEqual(expected, given)
}

/** The app's link to a photo (its small square version), or null when the person has none. */
export function photoUrl(apiBase: string, photoId: number | string | null | undefined) {
  if (photoId == null || photoId === '') return null
  return `${apiBase}/community/people-photos/${encodeURIComponent(String(photoId))}?t=${photoToken(photoId)}`
}

/** "Anna Smith" → "AS"; one name → its first two letters. */
export function initials(name: unknown) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (!words.length) return '?'
  const letters = words.length === 1 ? [...words[0]].slice(0, 2) : [[...words[0]][0], [...words[words.length - 1]][0]]
  return letters.join('').toLocaleUpperCase()
}
