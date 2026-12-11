import { memo, useEffect, useLayoutEffect, useRef } from 'react'
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { listenForAppLinks } from './lib/native.js'
import PullToRefresh from './PullToRefresh.jsx'
import Toast from './components/Toast.jsx'
import Avatar from './components/Avatar.jsx'
import { useProfile } from './lib/profile.js'
import { ChurchProvider, useChurchState } from './ChurchContext.jsx'
import { CalendarPage, EventPage } from './pages/CalendarPage.jsx'
import EventEditPage from './pages/EventEditPage.jsx'
import SignupsPage from './pages/SignupsPage.jsx'
import CallbackPage from './pages/CallbackPage.jsx'
import ConnectPage from './pages/ConnectPage.jsx'
import MePage from './pages/MePage.jsx'
import ServingPage from './pages/ServingPage.jsx'
import ServicePage from './pages/ServicePage.jsx'
import { SongPage, SongsPage } from './pages/SongsPage.jsx'
import ShowPage, { maySeeShow } from './show/ShowPage.jsx'
import ShowControlPage from './show/ShowControlPage.jsx'
import ShowScreenPage from './show/ShowScreenPage.jsx'
import ShowEditPage from './show/ShowEditPage.jsx'

const Icon = ({ d }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>
const TABS = [
  { to: '/calendar', label: 'Calendar', Page: CalendarPage, icon: 'M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z' },
  { to: '/serving', label: 'Serving', Page: ServingPage, icon: 'M12 21s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 5.6-7 10-7 10z' },
  { to: '/songs', label: 'Songs', Page: SongsPage, icon: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3zm11-2a3 3 0 1 1-3-3 3 3 0 0 1 3 3z' },
]
// Show: present a service and mark its slides, for people who plan services or sermons.
const SHOW_TAB = { to: '/show', label: 'Show', Page: ShowPage, icon: 'M3 4h18v12H3zM8 20h8M12 16v4' }
function useTabs() {
  const { profile } = useProfile()
  return maySeeShow(profile) ? [...TABS, SHOW_TAB] : TABS
}

/** A link inside this app (the shared calendar uses plain links): its path, or null to let the browser have it. */
export function inAppPath(event, origin = window.location.origin) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null
  const link = event.target instanceof Element ? event.target.closest('a[href]') : null
  if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self')) return null
  const url = new URL(link.getAttribute('href'), window.location.href)
  return url.origin === origin ? `${url.pathname}${url.search}${url.hash}` : null
}

/**
 * A tab kept open in the background. Switching tabs re-renders the shell; without this every open
 * tab (the calendar month, the songs list, the schedule) would be redrawn too, which made a switch
 * take about half a second on a phone. Each page still updates itself when its own data changes.
 */
const KeptTab = memo(function KeptTab({ Page }) { return <Page /> })

/** Each tab stays open once visited, so switching back keeps its place, month and search. */
function useKeptTabs(pathname, tabs) {
  const visited = useRef(new Set())
  const active = tabs.find(tab => tab.to === pathname)?.to || null
  if (active) visited.current.add(active)
  return { active, visited: visited.current }
}

/** Each screen comes back where it was scrolled to. */
function useScrollMemory(pathname) {
  const positions = useRef(new Map())
  const current = useRef(pathname)
  useEffect(() => {
    const remember = () => positions.current.set(current.current, window.scrollY)
    window.addEventListener('scroll', remember, { passive: true })
    return () => window.removeEventListener('scroll', remember)
  }, [])
  useLayoutEffect(() => {
    current.current = pathname
    window.scrollTo(0, positions.current.get(pathname) || 0)
  }, [pathname])
}

/** You, top right: your photo or initials when signed in, "?" when not. Opens your account. */
function MeButton() {
  const { profile } = useProfile()
  return <NavLink to="/me" className="app__me" aria-label={profile ? `Your account: ${profile.name || 'signed in'}` : 'Sign in'}>
    <Avatar name={profile?.name} initials={profile ? profile.initials : '?'} photoUrl={profile?.photoUrl} size={38} />
  </NavLink>
}

function Shell() {
  const { church } = useChurchState()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const tabs = useTabs()
  const { active, visited } = useKeptTabs(pathname, tabs)
  useScrollMemory(pathname)
  useEffect(() => listenForAppLinks(navigate), [navigate])
  const followLink = event => {
    const path = inAppPath(event)
    if (!path) return
    event.preventDefault()
    // "← Back to calendar" goes back, so the calendar is where it was left.
    if (event.target.closest('.church-event__back') && window.history.state?.idx > 0) navigate(-1)
    else navigate(path)
  }
  // The sign-in link works before a church is chosen: it names the church itself.
  if (!church && pathname !== '/callback') return <div className="app app--welcome"><main className="app__main"><ConnectPage /></main></div>
  // Presenting a service, and the screen it shows on, use the whole window.
  if (/^\/show\/[^/]+/.test(pathname)) return <div className="app app--show"><Toast /><Routes>
    <Route path="/show/:syncId/screen" element={<ShowScreenPage />} />
    <Route path="/show/:syncId/edit" element={<ShowEditPage />} />
    <Route path="/show/:syncId" element={<ShowControlPage />} />
  </Routes></div>
  return <div className="app">
    <PullToRefresh />
    <Toast />
    <header className="app__header"><span className="app__church">{church?.name || 'libre.church'}<small>libre.church</small></span><MeButton /></header>
    <main className="app__main" onClick={followLink}>
      {tabs.filter(tab => visited.has(tab.to)).map(({ to, Page }) => <div key={to} hidden={to !== active}><KeptTab Page={Page} /></div>)}
      {!active && <Routes>
        <Route path="/" element={<Navigate to="/calendar" replace />} />
        <Route path="/events/new" element={<EventEditPage />} />
        <Route path="/events/:id/edit" element={<EventEditPage />} />
        <Route path="/events/:id/sign-ups" element={<SignupsPage />} />
        <Route path="/events/:id" element={<EventPage />} />
        <Route path="/serving/:key" element={<ServicePage />} />
        <Route path="/me" element={<MePage />} />
        <Route path="/songs/:id" element={<SongPage />} />
        <Route path="/callback" element={<CallbackPage />} />
        {/* Before the profile says Show is a tab, a link to it still opens it. */}
        <Route path="/show" element={<ShowPage />} />
        <Route path="*" element={<Navigate to="/calendar" replace />} />
      </Routes>}
    </main>
    <nav className="app__nav" aria-label="Main" style={{ '--tabs': tabs.length }}>
      {tabs.map(tab => <NavLink key={tab.to} to={tab.to}
        // An event page belongs to the Calendar tab; a service date to Serving.
        className={({ isActive }) => (isActive || (tab.to === '/calendar' && pathname.startsWith('/events/')) ? 'current' : undefined)}>
        <Icon d={tab.icon} />{tab.label}</NavLink>)}
    </nav>
  </div>
}

export default function App() {
  return <ChurchProvider><Shell /></ChurchProvider>
}
