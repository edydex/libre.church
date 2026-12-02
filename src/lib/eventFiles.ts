// Files attached to an event (a brochure, lesson material, camp contracts). Who may download
// each one is decided here; downloads use short-lived signed links so the website and the app
// work the same way without sharing sign-in cookies.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { DOWNLOAD_LINK_SECONDS } from './eventFileRules'

export * from './eventFileRules'

const secret = () => {
  const value = process.env.PAYLOAD_SECRET || ''
  if (value.length < 32) throw new Error('PAYLOAD_SECRET must be at least 32 characters.')
  return value
}
const sign = (id: string, expires: number) => createHmac('sha256', secret()).update(`heritage-event-file-v1.${id}.${expires}`).digest('base64url')

/** A download link for one file that stops working after a while. */
export function downloadToken(id: number | string, nowSeconds = Date.now() / 1000) {
  const expires = Math.floor(nowSeconds) + DOWNLOAD_LINK_SECONDS
  return `${expires}.${sign(String(id), expires)}`
}

export function validDownloadToken(id: number | string, token: string | null | undefined, nowSeconds = Date.now() / 1000) {
  const match = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(String(token || ''))
  if (!match) return false
  const expires = Number(match[1])
  if (expires < nowSeconds || expires > nowSeconds + DOWNLOAD_LINK_SECONDS + 60) return false
  const expected = Buffer.from(sign(String(id), expires))
  const given = Buffer.from(match[2])
  return expected.length === given.length && timingSafeEqual(expected, given)
}

/** "Lesson 4.pdf" for the Content-Disposition header: safe ASCII plus the full UTF-8 name. */
export function attachmentHeader(name: string) {
  const clean = name.replace(/[\r\n"\\/]/g, ' ').trim().slice(0, 200) || 'file'
  const ascii = clean.normalize('NFKD').replace(/[^\x20-\x7e]/g, '_')
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(clean)}`
}
