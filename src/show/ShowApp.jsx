import { useEffect, useState } from 'react'
import { Route, Routes, useNavigate } from 'react-router-dom'
import { ChurchProvider, useChurchState } from '../ChurchContext.jsx'
import Toast from '../components/Toast.jsx'
import { forgetSession } from '../lib/church.js'
import { finishHandoff, startHandoff } from '../lib/handoff.js'
import { useProfile } from '../lib/profile.js'
import ShowPage from './ShowPage.jsx'
import ShowControlPage from './ShowControlPage.jsx'
import ShowEditPage from './ShowEditPage.jsx'
import ShowScreenPage from './ShowScreenPage.jsx'

// libre.show: prepare and present a church's services. It is its own site in the same family as
// libre.church, and signs in with libre.church (see lib/handoff.js).
const RETURNING = 'libre-show:signed-in-before'
const returning = () => { try { return Boolean(localStorage.getItem(RETURNING)) } catch { return false } }

function Welcome() {
  // Someone who used libre.show before goes straight on: the sign-in is libre.church's.
  useEffect(() => { if (returning()) startHandoff() }, [])
  return <main className="show-welcome">
    <h1>libre.show</h1>
    <p className="show-welcome__lead">Prepare and present your church’s services from a phone, tablet or computer, and mark the Scripture on the screen as you teach.</p>
    <button type="button" className="button button--primary" onClick={() => startHandoff()}>Continue with libre.church</button>
    <p className="muted">You sign in with your church’s libre.church account. Preparing and presenting services needs the “Service slides” permission.</p>
    <section className="show-welcome__more">
      <h2>On the computer that runs the screens</h2>
      <p>SyncShow, the desktop app, shows the same slides on every screen and a view for the singers. <a href="https://github.com/edydex/SyncShow/releases" target="_blank" rel="noopener noreferrer">Download SyncShow ↗</a></p>
      <p className="muted">Part of the same family as <a href="https://libre.church/">libre.church</a> and <a href="https://libre.faith/">libre.faith</a>.</p>
    </section>
  </main>
}

// The sign-in in the address is read once, however often the page starts.
let arriving = null

/** Back from libre.church with the shared sign-in. */
function Handoff() {
  const navigate = useNavigate()
  const { refresh } = useChurchState()
  const [error, setError] = useState('')
  useEffect(() => {
    arriving ||= finishHandoff()
    arriving.then(path => {
      try { localStorage.setItem(RETURNING, '1') } catch { /* storage off */ }
      refresh(); navigate(path, { replace: true })
    }, reason => setError(reason.message || 'Signing in did not work. Try again.'))
  }, [navigate, refresh])
  return <main className="show-welcome">
    {error ? <><h1>Could not sign in</h1><p className="error" role="alert">{error}</p>
      <button type="button" className="button button--primary" onClick={() => { arriving = null; startHandoff('/') }}>Try again</button></>
      : <p role="status">Signing you in…</p>}
  </main>
}

function SignedIn({ children }) {
  const { church, session } = useChurchState()
  return church && session ? children : <Welcome />
}

function Home() {
  const { church, refresh } = useChurchState()
  const { profile } = useProfile()
  const signOut = () => {
    forgetSession()
    try { localStorage.removeItem(RETURNING) } catch { /* storage off */ }
    refresh()
  }
  return <div className="app show-home">
    <header className="app__header">
      <span className="app__church">{church?.name}<small>libre.show</small></span>
      <span className="show-home__account">{profile?.name && <span className="muted">{profile.name}</span>}
        <button type="button" className="button" onClick={signOut}>Sign out</button></span>
    </header>
    <main className="app__main"><ShowPage /></main>
  </div>
}

export default function ShowApp() {
  return <ChurchProvider>
    <Toast />
    <Routes>
      <Route path="/handoff" element={<Handoff />} />
      <Route path="/:syncId/screen" element={<SignedIn><div className="app app--show"><ShowScreenPage /></div></SignedIn>} />
      <Route path="/:syncId/edit" element={<SignedIn><div className="app app--show"><ShowEditPage /></div></SignedIn>} />
      <Route path="/:syncId" element={<SignedIn><div className="app app--show"><ShowControlPage /></div></SignedIn>} />
      <Route path="*" element={<SignedIn><Home /></SignedIn>} />
    </Routes>
  </ChurchProvider>
}
