import type { PayloadRequest } from 'payload'
import { trustedAppUrl } from '@/lib/communityMagicLinkEmail'
import { isWorkspaceAdministrator, workspaceRole } from '@/lib/workspaceAccess'
import AdminNav from './AdminNav'

/**
 * The workspace menu, by role: leaders see the planning and church pages they work on; the church
 * administration pages (books, reading plans, church settings) are for owners and administrators.
 */
export default async function AdminNavServer({ req }: { req?: PayloadRequest }) {
  const role = req ? await workspaceRole(req) : null
  let appURL = 'https://libre.church'
  try { appURL = trustedAppUrl('church') } catch { /* keep the public app */ }
  return <AdminNav administrator={isWorkspaceAdministrator(role)} appURL={appURL} />
}
