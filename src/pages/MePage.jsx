import { useNavigate } from 'react-router-dom'
import { leaveChurch, signOut } from '../lib/church.js'
import { useChurchState } from '../ChurchContext.jsx'
import SignIn from './SignIn.jsx'

export default function MePage() {
  const { church, session, refresh } = useChurchState()
  const navigate = useNavigate()
  const out = async () => { await signOut(); refresh() }
  const change = async () => {
    if (!window.confirm(`Leave ${church?.name} in this app? You can add it again any time.`)) return
    await signOut(); leaveChurch(); refresh(); navigate('/')
  }
  return <section className="stack">
    <h1>Me</h1>
    {session ? <div className="card stack">
      <div><h2>{session.member?.displayName || 'Signed in'}</h2>{session.member?.email && <p className="muted">{session.member.email}</p>}</div>
      <button type="button" className="button" onClick={() => void out()}>Sign out</button>
    </div> : <SignIn />}
    <div className="card stack">
      <div><h2>{church?.name}</h2><p className="muted">{church ? new URL(church.origin).host : ''}</p></div>
      <a className="button" href={church?.origin} target="_blank" rel="noopener noreferrer">Church website ↗</a>
      <button type="button" className="button" onClick={() => void change()}>Use a different church</button>
    </div>
    <p className="muted">libre.church is free software. Your church runs its own server; this app only talks to it.</p>
  </section>
}
