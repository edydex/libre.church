import { previewCard } from '@/lib/brandImages'
import { churchImageFile, loadChurchBrand } from '@/lib/churchBrand'
import { loadPublicEvent, previewLines } from '@/lib/publicEvent'

export const dynamic = 'force-dynamic'

/** An event's link preview picture: its cover (or a clean card) with the title, when and where. Only public events. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const found = await loadPublicEvent((await params).id)
  if (!found) {
    const brand = await loadChurchBrand()
    return previewCard(brand, { title: brand.name })
  }
  const cover = await churchImageFile(found.payload, found.doc.coverImage).catch(() => null)
  return previewCard(found.brand, { title: String(found.doc.title || ''), lines: previewLines(found.doc), coverFile: cover?.file })
}
