import { DefaultTemplate } from '@payloadcms/next/templates'
import type { AdminViewServerProps } from 'payload'
import { redirect } from 'next/navigation'
import { workspacePageDoor } from '@/lib/workspacePageDoor'
import PlanServicePayloadClient from './PlanServicePayloadClient'

export default async function PlanService(props: AdminViewServerProps) {
  const { initPageResult } = props
  // A signed-in account the workspace is not for (a Basic member) is sent to the church app instead.
  const door = await workspacePageDoor(initPageResult, '/admin/plan-service', props.searchParams, { signedOutAllowed: true })
  if (door) redirect(door)
  // The embedded SyncShow planner authenticates its service-document API calls.
  // Requiring a Payload cookie here would prevent the paired planner from loading.
  return (
    <DefaultTemplate
      className="heritage-planner-frame"
      i18n={props.i18n}
      locale={initPageResult.locale}
      params={props.params}
      payload={props.payload}
      permissions={initPageResult.permissions}
      req={initPageResult.req}
      searchParams={props.searchParams}
      user={initPageResult.req.user || undefined}
      viewActions={props.viewActions}
      viewType="plan-service"
      visibleEntities={initPageResult.visibleEntities}
    >
      <PlanServicePayloadClient />
    </DefaultTemplate>
  )
}
