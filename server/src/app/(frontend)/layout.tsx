import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { PublicSiteHeader } from '@/components/PublicSiteHeader'
import { loadChurchBrand } from '@/lib/churchBrand'
import { loadLiveService } from '@/lib/loadLiveService'
import { publicUrl } from '@/lib/publicConfig'
import './styles.css'

export async function generateMetadata(): Promise<Metadata> {
  const [{ churchName }, brand] = await Promise.all([loadLiveService(), loadChurchBrand()])
  // A new logo gets new icon addresses, so browsers and link previews pick it up.
  const version = brand.logo?.version ?? `letter-${brand.initial}`
  const description = `Events, sermons, songs and live translation from ${churchName}.`
  return {
    metadataBase: new URL(`${publicUrl}/`),
    title: { default: churchName, template: `%s — ${churchName}` },
    description,
    icons: {
      icon: [{ url: `/brand/icon/32?v=${version}`, sizes: '32x32', type: 'image/png' }, { url: `/brand/icon/192?v=${version}`, sizes: '192x192', type: 'image/png' }],
      apple: [{ url: `/brand/icon/180?v=${version}`, sizes: '180x180', type: 'image/png' }],
    },
    openGraph: { siteName: churchName, title: churchName, description, type: 'website',
      images: [{ url: `/brand/preview?v=${version}`, width: 1200, height: 630, alt: churchName }] },
    twitter: { card: 'summary_large_image' },
  }
}

export default async function Layout({ children }: { children: ReactNode }) {
  const [{ churchName }, brand] = await Promise.all([loadLiveService(), loadChurchBrand()])
  return (
    <html lang="en">
      <body>
        <PublicSiteHeader churchName={churchName} logo={brand.logo ? `/brand/logo?v=${encodeURIComponent(brand.logo.version)}` : null} />
        {children}
        <footer className="site-footer">
          <p>{churchName}</p>
          <a href="/admin">Church admin</a>
        </footer>
      </body>
    </html>
  )
}
