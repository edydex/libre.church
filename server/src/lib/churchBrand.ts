// The church's look on its public website: its name and the logo from Church settings, used for the
// header, the browser-tab and home-screen icons, and link previews. Without a logo, a tile with the
// church's first letter stands in, so there is always an icon.
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { cache } from 'react'
import config from '@payload-config'
import { getPayload, type Payload } from 'payload'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { communityPublicConfig } from '@/lib/publicConfig'

export const BRAND_GREEN = '#2f5d4a'
export const BRAND_PAPER = '#fbfaf6'
const IMAGE_TYPES = /^image\/(png|jpe?g|webp|gif|svg\+xml|avif)$/

export type ChurchBrand = {
  name: string
  initial: string
  /** The church's default time zone and who sees events by default. */
  timeZone: string
  defaultVisibility: string
  /** The logo file on disk, and a version that changes whenever the logo does. */
  logo: { file: string; version: string } | null
}

/** Where an uploaded file of a collection lives on this server. */
export function uploadFile(payload: Payload, collection: 'media', filename: unknown) {
  const folder = String((payload.collections[collection]?.config.upload as { staticDir?: string } | undefined)?.staticDir || 'media')
  return path.resolve(folder, path.basename(String(filename || '')))
}

export async function churchImageFile(payload: Payload, mediaId: unknown) {
  const id = mediaId && typeof mediaId === 'object' ? (mediaId as { id?: unknown }).id : mediaId
  if (id === undefined || id === null || id === '') return null
  const media = await payload.findByID({ collection: 'media', id: id as number, depth: 0, overrideAccess: true, disableErrors: true }) as Record<string, any> | null
  if (!media?.filename || !IMAGE_TYPES.test(String(media.mimeType || ''))) return null
  const file = uploadFile(payload, 'media', media.filename)
  const info = await stat(file).catch(() => null)
  return info?.isFile() ? { file, version: `${media.id}-${Date.parse(media.updatedAt) || info.mtimeMs}` } : null
}

export const loadChurchBrand = cache(async function loadChurchBrand(): Promise<ChurchBrand> {
  const payload = await getPayload({ config })
  const communityId = await getConfiguredCommunityId(payload)
  const church = communityId === null ? null
    : await payload.findByID({ collection: 'communities', id: communityId, depth: 0, overrideAccess: true, disableErrors: true }) as Record<string, any> | null
  const name = String(church?.name || communityPublicConfig.name)
  return {
    name,
    initial: Array.from(name.trim())[0]?.toLocaleUpperCase() || 'H',
    timeZone: String(church?.timeZone || 'UTC'),
    defaultVisibility: String(church?.calendarDefaultVisibility || 'members'),
    logo: church ? await churchImageFile(payload, church.logo).catch(() => null) : null,
  }
})

/** A square PNG of the logo (padded on a light background), or null when the church has none. */
export async function logoSquare(brand: ChurchBrand, size: number) {
  if (!brand.logo) return null
  const sharp = (await import('sharp')).default
  const inner = Math.round(size * 0.86)
  const logo = await sharp(await readFile(brand.logo.file), { density: 300 })
    .resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer()
  return sharp({ create: { width: size, height: size, channels: 4, background: '#ffffff' } })
    .composite([{ input: logo, gravity: 'center' }]).png().toBuffer()
}

/** The logo for the page header, at most `height` pixels tall, keeping its shape. */
export async function logoForHeader(brand: ChurchBrand, height = 96) {
  if (!brand.logo) return null
  const sharp = (await import('sharp')).default
  return sharp(await readFile(brand.logo.file), { density: 300 }).resize({ height, withoutEnlargement: false }).png().toBuffer()
}

/** Fonts for drawn images (link previews and the letter icon). Liberation Sans covers Latin and Cyrillic. */
export const brandFonts = cache(async () => {
  const folder = path.resolve(process.cwd(), 'public', 'fonts')
  const [regular, bold] = await Promise.all([readFile(path.join(folder, 'LiberationSans-Regular.ttf')), readFile(path.join(folder, 'LiberationSans-Bold.ttf'))])
  return [
    { name: 'Brand', data: regular, weight: 400 as const, style: 'normal' as const },
    { name: 'Brand', data: bold, weight: 700 as const, style: 'normal' as const },
  ]
})

export const pngResponse = (body: Buffer, maxAge = 3600) => new Response(new Uint8Array(body), {
  headers: { 'Content-Type': 'image/png', 'Cache-Control': `public, max-age=${maxAge}`, 'X-Content-Type-Options': 'nosniff' },
})
