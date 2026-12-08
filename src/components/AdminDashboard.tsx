import RecentWorkspaceActivity from './RecentWorkspaceActivity'
import AdminWelcome from './AdminWelcome'
import { communityPublicConfig } from '@/lib/publicConfig'
import type { AdminViewServerProps } from 'payload'
import { redirect } from 'next/navigation'
import { workspaceDoor } from '../lib/workspaceNavigation'

export default function AdminDashboard(props: AdminViewServerProps) {
  const signIn = workspaceDoor(props.initPageResult, '/admin', props.searchParams)
  if (signIn) redirect(signIn)
  return (
    <main className="heritage-admin-workspace">
      <AdminWelcome name={communityPublicConfig.name} />
      <RecentWorkspaceActivity />
    </main>
  )
}
