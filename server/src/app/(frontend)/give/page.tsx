import GivingPage from '@/components/GivingPage'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Give', robots: { index: false, follow: false } }

export default function GivePage() {
  return <main className="site-main"><GivingPage /></main>
}
