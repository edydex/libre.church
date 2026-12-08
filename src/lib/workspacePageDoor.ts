// Server-only: the workspace door plus each page's own checkboxes (kept apart from workspaceNavigation,
// which browser code also imports).
import type { PayloadRequest } from 'payload'
import { mayOpenPage, workspaceAccess } from './workspaceAccess'
import { workspaceDoor, type WorkspacePath } from './workspaceNavigation'

type SearchParams = Readonly<Record<string, string | readonly string[] | undefined>>

/** The door, and then this page's own checkboxes: someone in the workspace without them goes to its home. */
export async function workspacePageDoor(page: { req: { user?: unknown }; permissions?: { canAccessAdmin?: boolean } | null },
  path: WorkspacePath, searchParams?: SearchParams, options: { signedOutAllowed?: boolean } = {}): Promise<string | null> {
  const door = workspaceDoor(page, path, searchParams, options)
  if (door || !page.req.user) return door
  return mayOpenPage(await workspaceAccess(page.req as PayloadRequest), path) ? null : '/admin'
}
