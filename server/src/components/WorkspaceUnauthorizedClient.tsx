'use client'

import { useTranslation } from '@payloadcms/ui'

export default function WorkspaceUnauthorizedClient({ name, appURL }: { name: string; appURL: string }) {
  const { i18n } = useTranslation()
  const ru = i18n.language === 'ru'
  const host = (() => { try { return new URL(appURL).host } catch { return appURL } })()
  return <section className="heritage-workspace-door" aria-labelledby="heritage-workspace-door-title">
    <h1 id="heritage-workspace-door-title">{ru ? 'Рабочая область — для руководителей церкви' : 'The workspace is for church leaders'}</h1>
    <p>{ru ? `Ваше служение, календарь ${name} и песни — в приложении церкви.` : `Your serving, the ${name} calendar and songs are in the church app.`}</p>
    <a className="btn btn--style-primary btn--size-large heritage-workspace-door__open" href={appURL}>{ru ? `Открыть ${host}` : `Open ${host}`}</a>
    <p className="heritage-workspace-door__muted">{ru ? 'Нужен доступ к рабочей области? Попросите администратора церкви.' : 'Need the workspace? Ask a church administrator for Leader access.'}</p>
    <a href="/admin/logout">{ru ? 'Выйти' : 'Sign out'}</a>
  </section>
}
