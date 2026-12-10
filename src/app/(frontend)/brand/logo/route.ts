import { loadChurchBrand, logoForHeader, pngResponse } from '@/lib/churchBrand'

export const dynamic = 'force-dynamic'

/** The logo from Church settings, sized for the website header. */
export async function GET() {
  const logo = await logoForHeader(await loadChurchBrand()).catch(() => null)
  return logo ? pngResponse(logo, 86400) : new Response('Not found', { status: 404 })
}
