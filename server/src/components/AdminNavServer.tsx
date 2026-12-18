import type { PayloadRequest } from 'payload'
import { trustedAppUrl } from '@/lib/communityMagicLinkEmail'
import { mayOpenPage, WORKSPACE_PAGES, workspaceAccess } from '@/lib/workspaceAccess'
import AdminNav from './AdminNav'

/**
 * The workspace menu: each page shows only when this person's checkboxes allow it; the church
 * administration pages (people, books, reading plans, church settings) are for owners and administrators.
 */
export default async function AdminNavServer({ req }: { req?: PayloadRequest }) {
  const access = req ? await workspaceAccess(req) : { role: null, permissions: new Set() } as never
  // Only the pages this person's checkboxes open (owners and administrators: all of them).
  const pages = Object.keys(WORKSPACE_PAGES).filter(href => mayOpenPage(access, href))
  let appURL = 'https://libre.church'
  try { appURL = trustedAppUrl('church') } catch { /* keep the public app */ }
  return <AdminNav pages={pages} appURL={appURL} />
}
