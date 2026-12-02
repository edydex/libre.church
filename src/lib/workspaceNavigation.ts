export type WorkspacePath = '/admin' | '/admin/church-settings' | '/admin/live-translation' | '/admin/plan-service' | '/admin/prepare-sermon' | '/admin/sermon-publications'
type SearchParams = Readonly<Record<string, string | readonly string[] | undefined>>

/** Return only to a known workspace page, retaining its selected service/sermon. */
export function workspaceSignInHref(path: WorkspacePath, searchParams?: SearchParams): string {
  const query = new URLSearchParams()
  const key = ['/admin/live-translation','/admin/plan-service'].includes(path) ? 'service' : path === '/admin/sermon-publications' ? 'sermon' : undefined
  const value = key ? searchParams?.[key] : undefined
  if (key && value !== undefined) {
    for (const item of typeof value === 'string' ? [value] : value) query.append(key, item)
  }
  if (path === '/admin/plan-service' && searchParams?.new === '1') query.set('new','1')
  const destination = `${path}${query.size ? `?${query}` : ''}`
  return `/admin/login?redirect=${encodeURIComponent(destination)}`
}

/** Authentication remains Payload's responsibility; API role checks still apply. */
export function workspaceSignInRedirect(user: unknown, path: WorkspacePath, searchParams?: SearchParams): string | null {
  return user ? null : workspaceSignInHref(path, searchParams)
}

/** The church's one settings record; the list view only when this server has none yet. */
export function churchSettingsHref(communityId: number | null): string {
  return Number.isSafeInteger(communityId) && Number(communityId) > 0 ? `/admin/collections/communities/${communityId}` : '/admin/collections/communities'
}

export class TranslationAccessError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

export function translationAccessProblem(cause: unknown): { message: string; signInRequired: boolean } {
  return {
    message: cause instanceof Error ? cause.message : 'Live translation is unavailable.',
    signInRequired: cause instanceof TranslationAccessError && cause.status === 401,
  }
}
