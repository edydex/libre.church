import { brandIcon } from '@/lib/brandImages'
import { loadChurchBrand } from '@/lib/churchBrand'

export const dynamic = 'force-dynamic'
const SIZES = new Set([16, 32, 48, 180, 192, 512])

/** The browser-tab and home-screen icon: the church's logo, or its first letter. */
export async function GET(_request: Request, { params }: { params: Promise<{ size: string }> }) {
  const size = Number((await params).size)
  if (!SIZES.has(size)) return new Response('Not found', { status: 404 })
  return brandIcon(await loadChurchBrand(), size)
}
