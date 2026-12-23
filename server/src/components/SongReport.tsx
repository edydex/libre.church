import { DefaultTemplate } from '@payloadcms/next/templates'
import type { AdminViewServerProps } from 'payload'
import { redirect } from 'next/navigation'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { communityPublicConfig } from '@/lib/publicConfig'
import { idList } from '@/lib/songReport'
import { loadSongReport } from '@/lib/songReportData'
import { workspacePageDoor } from '@/lib/workspacePageDoor'
import SongReportClient from './SongReportClient'

// Song report: how many days each song was in the church's services, for CCLI's report.
export default async function SongReport(props: AdminViewServerProps) {
  const { initPageResult } = props
  const { req } = initPageResult
  const door = await workspacePageDoor(initPageResult, '/admin/song-report')
  if (door || !req.user) redirect(door || '/admin/login')
  const params = (props.searchParams || {}) as Record<string, string | string[] | undefined>
  const community = await getConfiguredCommunityId(req.payload)
  const data = community ? await loadSongReport(req, community, { from: params.from, to: params.to }) : null
  return <DefaultTemplate i18n={props.i18n} locale={initPageResult.locale} params={props.params}
    payload={props.payload} permissions={initPageResult.permissions} req={req}
    searchParams={props.searchParams} user={req.user} viewActions={props.viewActions}
    viewType="song-report" visibleEntities={initPageResult.visibleEntities}>
    <SongReportClient data={data} initialChoices={{ on: idList(params.on), off: idList(params.off) }}
      churchName={communityPublicConfig.name} licenseNumber={communityPublicConfig.ccliLicenseNumber} />
  </DefaultTemplate>
}
