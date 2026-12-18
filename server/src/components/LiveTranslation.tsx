import { DefaultTemplate } from '@payloadcms/next/templates'
import type { AdminViewServerProps } from 'payload'
import { redirect } from 'next/navigation'
import { workspacePageDoor } from '@/lib/workspacePageDoor'
import LiveTranslationClient from './LiveTranslationClient'

export default async function LiveTranslation(props: AdminViewServerProps) {
  const { initPageResult } = props
  // A signed-in account the workspace is not for (a Basic member) is sent to the church app instead.
  const door = await workspacePageDoor(initPageResult, '/admin/live-translation', props.searchParams, { signedOutAllowed: true })
  if (door) redirect(door)
  // SyncShow supplies its scoped credential to the client API request, not this
  // HTML request. Let that request distinguish a paired window from a visitor.
  return (
    <DefaultTemplate
      i18n={props.i18n}
      locale={initPageResult.locale}
      params={props.params}
      payload={props.payload}
      permissions={initPageResult.permissions}
      req={initPageResult.req}
      searchParams={props.searchParams}
      user={initPageResult.req.user || undefined}
      viewActions={props.viewActions}
      viewType="live-translation"
      visibleEntities={initPageResult.visibleEntities}
    >
      <LiveTranslationClient />
    </DefaultTemplate>
  )
}
