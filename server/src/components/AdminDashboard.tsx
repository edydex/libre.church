import RecentWorkspaceActivity from './RecentWorkspaceActivity'
import AdminWelcome from './AdminWelcome'
import { communityPublicConfig } from '@/lib/publicConfig'
import type { AdminViewServerProps } from 'payload'
import { redirect } from 'next/navigation'
import { workspaceDoor } from '../lib/workspaceNavigation'
import { mayOpenPage, WORKSPACE_PAGES, workspaceAccess } from '../lib/workspaceAccess'

export default async function AdminDashboard(props: AdminViewServerProps) {
  const signIn = workspaceDoor(props.initPageResult, '/admin', props.searchParams)
  if (signIn) redirect(signIn)
  const access = await workspaceAccess(props.initPageResult.req)
  const pages = Object.keys(WORKSPACE_PAGES).filter(href => mayOpenPage(access, href))
  return (
    <main className="heritage-admin-workspace">
      <AdminWelcome name={communityPublicConfig.name} pages={pages} />
      <RecentWorkspaceActivity />
    </main>
  )
}
