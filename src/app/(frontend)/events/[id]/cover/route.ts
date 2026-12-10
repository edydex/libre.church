import { readFile } from 'node:fs/promises'
import { churchImageFile } from '@/lib/churchBrand'
import { loadPublicEvent } from '@/lib/publicEvent'

export const dynamic = 'force-dynamic'

/** A public event's cover picture, sized for phones and the web (the original may be a large photo). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const found = await loadPublicEvent((await params).id)
  const cover = found ? await churchImageFile(found.payload, found.doc.coverImage).catch(() => null) : null
  if (!cover) return new Response('Not found', { status: 404 })
  const sharp = (await import('sharp')).default
  const image = await sharp(await readFile(cover.file)).rotate().resize({ width: 1600, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer()
  return new Response(new Uint8Array(image), { headers: { 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' } })
}
