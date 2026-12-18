import PublicHomeGroups from '@/components/PublicHomeGroups'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Home groups' }

export default function HomeGroupsPage() {
  return <main className="site-main"><PublicHomeGroups /></main>
}
