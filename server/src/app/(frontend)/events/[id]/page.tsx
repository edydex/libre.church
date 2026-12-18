import type { Metadata } from 'next'
import PublicEventPage from '@/components/PublicEventPage'
import { loadPublicEvent, previewLines } from '@/lib/publicEvent'

export const dynamic = 'force-dynamic'

/** Shared in a group chat or text, a public event previews as itself: its title, when, where and picture. */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params
  const robots = { index: false, follow: false }
  const found = await loadPublicEvent(id)
  if (!found) return { title: 'Event', robots }
  const { doc } = found
  const lines = previewLines(doc)
  const about = String(doc.description || '').replace(/\s+/g, ' ').trim()
  const description = [lines.join(' · '), about.length > 160 ? `${about.slice(0, 157)}…` : about].filter(Boolean).join(' — ')
  const image = `/events/${encodeURIComponent(id)}/preview?v=${encodeURIComponent(String(Date.parse(doc.updatedAt) || 0))}`
  return {
    title: doc.title, description, robots,
    openGraph: { siteName: found.brand.name, title: doc.title, description, type: 'website', url: `/events/${encodeURIComponent(id)}`, images: [{ url: image, width: 1200, height: 630, alt: doc.title }] },
    twitter: { card: 'summary_large_image', title: doc.title, description },
  }
}

export default async function EventPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { id } = await params
  const query = await searchParams
  return <main className="site-main"><PublicEventPage eventId={id} date={typeof query.date === 'string' ? query.date : undefined} /></main>
}
