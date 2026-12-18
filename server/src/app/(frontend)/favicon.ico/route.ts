import { brandIcon } from '@/lib/brandImages'
import { loadChurchBrand } from '@/lib/churchBrand'

export const dynamic = 'force-dynamic'

/** Browsers and link previewers that ask for /favicon.ico get the church's icon (as PNG, which they all accept). */
export async function GET() {
  return brandIcon(await loadChurchBrand(), 48)
}
