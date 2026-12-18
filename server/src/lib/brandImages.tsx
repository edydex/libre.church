// Images drawn for the public website: the browser-tab / home-screen icon, and the picture link
// previews show (in group chats, texts and social apps) for the site and for each event.
import { readFile } from 'node:fs/promises'
import { ImageResponse } from 'next/og'
import { BRAND_GREEN, BRAND_PAPER, brandFonts, logoSquare, pngResponse, type ChurchBrand } from './churchBrand'

/** The church's logo as a square icon; without one, its first letter on a green tile. */
export async function brandIcon(brand: ChurchBrand, size: number) {
  const logo = await logoSquare(brand, size).catch(() => null)
  if (logo) return pngResponse(logo)
  const image = new ImageResponse(
    <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: BRAND_GREEN, borderRadius: Math.round(size * 0.22), color: 'white', fontSize: Math.round(size * 0.62), fontWeight: 700, fontFamily: 'Brand' }}>
      {brand.initial}
    </div>,
    { width: size, height: size, fonts: await brandFonts() },
  )
  return pngResponse(Buffer.from(await image.arrayBuffer()))
}

const dataUrl = (png: Buffer, type = 'image/png') => `data:${type};base64,${png.toString('base64')}`

/**
 * A 1200×630 link preview. With a cover picture, the picture fills it under the title; otherwise a
 * clean card with the church's logo (or letter), the title, and up to two short lines (date, place).
 */
export async function previewCard(brand: ChurchBrand, { title, lines = [], coverFile }: { title: string; lines?: string[]; coverFile?: string | null }) {
  const fonts = await brandFonts()
  const size = title.length > 60 ? 54 : title.length > 34 ? 66 : 80
  const logo = await logoSquare(brand, 160).catch(() => null)
  const mark = logo
    ? <img src={dataUrl(logo)} width={84} height={84} style={{ borderRadius: 18 }} />
    : <div style={{ width: 84, height: 84, borderRadius: 18, background: BRAND_GREEN, color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 52, fontWeight: 700 }}>{brand.initial}</div>
  let cover: string | null = null
  if (coverFile) {
    const sharp = (await import('sharp')).default
    cover = await readFile(coverFile).then(file => sharp(file).resize(1200, 630, { fit: 'cover' }).jpeg({ quality: 82 }).toBuffer())
      .then(jpeg => dataUrl(jpeg, 'image/jpeg')).catch(() => null)
  }
  const ink = cover ? 'white' : '#17251f'
  const image = new ImageResponse(
    <div style={{ width: '100%', height: '100%', display: 'flex', position: 'relative', fontFamily: 'Brand', background: cover ? '#111' : BRAND_PAPER }}>
      {cover && <img src={cover} width={1200} height={630} style={{ position: 'absolute', top: 0, left: 0 }} />}
      {cover && <div style={{ position: 'absolute', top: 0, left: 0, width: 1200, height: 630, display: 'flex',
        backgroundImage: 'linear-gradient(180deg, rgba(0,0,0,0.05) 25%, rgba(0,0,0,0.78) 100%)' }} />}
      {!cover && <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 18, display: 'flex', background: BRAND_GREEN }} />}
      <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', width: '100%', height: '100%', padding: '64px 72px 60px 84px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
          {mark}
          {title !== brand.name && <div style={{ display: 'flex', fontSize: 34, fontWeight: 700, color: ink }}>{brand.name}</div>}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div style={{ display: 'flex', fontSize: size, fontWeight: 700, lineHeight: 1.08, color: ink }}>{title}</div>
          {lines.filter(Boolean).slice(0, 2).map(line => <div key={line} style={{ display: 'flex', fontSize: 34, color: cover ? 'rgba(255,255,255,0.92)' : '#4b5a53' }}>{line}</div>)}
        </div>
      </div>
    </div>,
    { width: 1200, height: 630, fonts },
  )
  return new Response(await image.arrayBuffer(), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' } })
}
