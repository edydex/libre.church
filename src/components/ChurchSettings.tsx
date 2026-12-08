import type { AdminViewServerProps } from 'payload'
import { redirect } from 'next/navigation'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { churchSettingsHref } from '@/lib/workspaceNavigation'
import { workspacePageDoor } from '@/lib/workspacePageDoor'

/**
 * /admin/church-settings opens this server's one Church settings record, so the
 * sidebar link works on every church's server without knowing its record number.
 * The record's own access rules still decide what each person can change there.
 */
export default async function ChurchSettings({ initPageResult }: AdminViewServerProps) {
  const { req } = initPageResult
  const signIn = await workspacePageDoor(initPageResult, '/admin/church-settings')
  if (signIn) redirect(signIn)
  redirect(churchSettingsHref(await getConfiguredCommunityId(req.payload)))
}
