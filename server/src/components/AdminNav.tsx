'use client'

import { Logout, useNav, useTranslation } from '@payloadcms/ui'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { churchWorkspaceLinks, isWorkspaceLinkActive } from '@/lib/churchWorkspaceLinks'

// Pages the menu may hide (the same list as lib/workspaceAccess WORKSPACE_PAGES).
const KNOWN_PAGES = new Set(['/admin/plan-service', '/admin/live-translation', '/admin/prepare-sermon', '/admin/sermon-publications', '/admin/collections/songs',
  '/admin/collections/sermons', '/admin/collections/media', '/admin/collections/events', '/admin/serving', '/admin/people', '/admin/collections/reading-plans',
  '/admin/collections/books', '/admin/church-settings', '/admin/bible-translations', '/admin/collections/gifts', '/admin/sign-ups', '/admin/song-report'])

export default function AdminNav({ pages, appURL = 'https://libre.church' }: { pages?: string[]; appURL?: string }) {
  // Pages missing from the list are hidden; without a list (older callers) everything shows.
  const may = (href: string) => !pages || pages.includes(href) || !KNOWN_PAGES.has(href)
  const pathname = usePathname()
  const { i18n } = useTranslation()
  const ru = i18n.language === 'ru'
  const labels: Record<string, string> = {
    'Workspace home': 'Главная', 'Plan a service': 'Подготовить богослужение', 'Live translation': 'Перевод в прямом эфире',
    'Prepare a sermon': 'Подготовить проповедь', 'Publish sermons': 'Публикация проповедей', 'Song library': 'Песни',
    'Sermon library': 'Проповеди', 'Bible translations': 'Переводы Библии', 'Media library': 'Медиа',
  }
  const { hydrated, navOpen, navRef, setNavOpen, shouldAnimate } = useNav()
  const className = ['nav', 'heritage-admin-nav', navOpen && 'nav--nav-open',
    hydrated && 'nav--nav-hydrated', shouldAnimate && 'nav--nav-animate'].filter(Boolean).join(' ')
  const related: Record<string, string[]> = {
    '/admin/people': ['/admin/collections/users', '/admin/collections/memberships', '/admin/collections/community-invites', '/admin/collections/people', '/admin/collections/households', '/admin/collections/home-groups'],
    '/admin/serving': ['/admin/collections/teams', '/admin/collections/serving-assignments', '/admin/collections/serving-blockouts'],
    '/admin/church-settings': ['/admin/collections/communities'],
  }
  const link = (href: string, label: string) => <Link key={href} href={href}
    aria-current={isWorkspaceLinkActive(pathname, href) || (related[href] || []).some(path => pathname.startsWith(path)) ? 'page' : undefined}>{label}</Link>

  return <aside className={className} inert={!navOpen || undefined}>
    <div className="nav__scroll" ref={navRef}>
      <nav className="heritage-admin-nav__content" aria-label={ru ? 'Рабочая область церкви' : 'Church workspace'}
        onKeyDown={event => {
          if (event.key === 'Escape') {
            setNavOpen(false)
            document.querySelector<HTMLButtonElement>('.template-default__nav-toggler')?.focus()
          }
        }}>
        <div className="heritage-admin-nav__heading">
          <Link href="/admin" className="heritage-admin-nav__brand">{ru ? 'Рабочая область церкви' : 'Church workspace'}</Link>
          <button type="button" aria-label={ru ? 'Закрыть меню' : 'Close workspace menu'} onClick={() => setNavOpen(false)}>×</button>
        </div>
        <div className="heritage-admin-nav__primary">
          {churchWorkspaceLinks.filter(item => may(item.href)).map(item => link(item.href, ru ? labels[item.label] : item.label))}
        </div>
        <div className="heritage-admin-nav__secondary">
          <p>{ru ? 'Управление церковью' : 'Church administration'}</p>
          {may('/admin/collections/events') && link('/admin/collections/events', ru ? 'События' : 'Events')}
          {may('/admin/sign-ups') && link('/admin/sign-ups', ru ? 'Регистрации' : 'Sign-ups')}
          {may('/admin/people') && link('/admin/people', ru ? 'Люди' : 'People')}
          {may('/admin/serving') && link('/admin/serving', ru ? 'Служение' : 'Serving')}
          {may('/admin/song-report') && link('/admin/song-report', ru ? 'Отчёт о песнях' : 'Song report')}
          {may('/admin/collections/reading-plans') && link('/admin/collections/reading-plans', ru ? 'Планы чтения' : 'Reading plans')}
          {may('/admin/collections/books') && link('/admin/collections/books', ru ? 'Книги' : 'Books')}
          {may('/admin/collections/gifts') && link('/admin/collections/gifts', ru ? 'Пожертвования' : 'Gifts')}
          {may('/admin/church-settings') && link('/admin/church-settings', ru ? 'Настройки церкви' : 'Church settings')}
        </div>
        <div className="heritage-admin-nav__footer">
          <a href={appURL} target="_blank" rel="noreferrer">{ru ? 'Приложение церкви ↗' : 'Church app ↗'}</a>
          <a href="/" target="_blank" rel="noreferrer">{ru ? 'Сайт церкви ↗' : 'Church website ↗'}</a>
          {link('/admin/account', ru ? 'Моя учётная запись' : 'My account')}
          <Logout />
        </div>
      </nav>
    </div>
  </aside>
}
