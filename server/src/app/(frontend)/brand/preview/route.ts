import { previewCard } from '@/lib/brandImages'
import { loadChurchBrand } from '@/lib/churchBrand'
import { loadLiveService } from '@/lib/loadLiveService'

export const dynamic = 'force-dynamic'

/** The link preview picture for the website's own pages. */
export async function GET() {
  const brand = await loadChurchBrand()
  const { churchName } = await loadLiveService()
  return previewCard(brand, { title: churchName, lines: ['Events, sermons, songs and live translation'] })
}
