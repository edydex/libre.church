import { trustedAppUrl } from '@/lib/communityMagicLinkEmail'
import { communityPublicConfig } from '@/lib/publicConfig'
import WorkspaceUnauthorizedClient from './WorkspaceUnauthorizedClient'

/** Replaces Payload's "Unauthorized" page: the workspace is for leaders, and the church app is for everyone. */
export default function WorkspaceUnauthorized() {
  let appURL = 'https://libre.church'
  try { appURL = trustedAppUrl('church') } catch { /* keep the public app */ }
  return <WorkspaceUnauthorizedClient name={communityPublicConfig.name} appURL={appURL} />
}
