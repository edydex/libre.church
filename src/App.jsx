import { useEffect } from 'react'
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { listenForAppLinks } from './lib/native.js'
import { ChurchProvider, useChurchState } from './ChurchContext.jsx'
import { CalendarPage, EventPage } from './pages/CalendarPage.jsx'
import CallbackPage from './pages/CallbackPage.jsx'
import ConnectPage from './pages/ConnectPage.jsx'
import MePage from './pages/MePage.jsx'
import ServingPage from './pages/ServingPage.jsx'
import { SongPage, SongsPage } from './pages/SongsPage.jsx'

const Icon = ({ d }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>
const TABS = [
  { to: '/calendar', label: 'Calendar', icon: 'M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z' },
  { to: '/serving', label: 'Serving', icon: 'M12 21s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 5.6-7 10-7 10z' },
  { to: '/songs', label: 'Songs', icon: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3zm11-2a3 3 0 1 1-3-3 3 3 0 0 1 3 3z' },
  { to: '/me', label: 'Me', icon: 'M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4zm-7 9a7 7 0 0 1 14 0' },
]

function Shell() {
  const { church } = useChurchState()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  useEffect(() => listenForAppLinks(navigate), [navigate])
  // The sign-in link works before a church is chosen: it names the church itself.
  if (!church && pathname !== '/callback') return <div className="app app--welcome"><main className="app__main"><ConnectPage /></main></div>
  return <div className="app">
    <header className="app__header"><span className="app__church">{church?.name || 'libre.church'}<small>libre.church</small></span></header>
    <main className="app__main">
      <Routes>
        <Route path="/" element={<Navigate to="/calendar" replace />} />
        <Route path="/calendar" element={<CalendarPage />} />
        <Route path="/events/:id" element={<EventPage />} />
        <Route path="/serving" element={<ServingPage />} />
        <Route path="/songs" element={<SongsPage />} />
        <Route path="/songs/:id" element={<SongPage />} />
        <Route path="/me" element={<MePage />} />
        <Route path="/callback" element={<CallbackPage />} />
        <Route path="*" element={<Navigate to="/calendar" replace />} />
      </Routes>
    </main>
    <nav className="app__nav" aria-label="Main">
      {TABS.map(tab => <NavLink key={tab.to} to={tab.to}><Icon d={tab.icon} />{tab.label}</NavLink>)}
    </nav>
  </div>
}

export default function App() {
  return <ChurchProvider><Shell /></ChurchProvider>
}
