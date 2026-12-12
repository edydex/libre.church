import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Avatar from '../components/Avatar.jsx'
import InviteForm, { inviteMessage } from '../components/InviteForm.jsx'
import { churchApi, churchUpload, leaveChurch, signOut } from '../lib/church.js'
import { squarePhoto } from '../lib/photo.js'
import { chooseTheme, readTheme, THEMES } from '../lib/theme.js'
import { useProfile } from '../lib/profile.js'
import { useChurchState } from '../ChurchContext.jsx'
import SignIn from './SignIn.jsx'

/** Your account, opened from your picture at the top right: photo, sign out, and which church. */
export default function MePage() {
  const { church, session, refresh } = useChurchState()
  const { profile, keep } = useProfile()
  const navigate = useNavigate()
  const chooser = useRef(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  const [theme, setTheme] = useState(readTheme)
  const [inviting, setInviting] = useState(false)
  const [invited, setInvited] = useState(null)
  const pickTheme = value => { chooseTheme(value); setTheme(value) }
  const out = async () => { await signOut(); refresh() }
  const change = async () => {
    if (!window.confirm(`Leave ${church?.name} in this app? You can add it again any time.`)) return
    await signOut(); leaveChurch(); refresh(); navigate('/')
  }
  const run = async (work, done) => {
    setBusy(true); setMessage(null)
    try { keep(await work()); setMessage({ kind: 'ok', text: done }) } catch (reason) { setMessage({ kind: 'error', text: reason.message }) } finally { setBusy(false) }
  }
  const upload = file => file && run(async () => {
    const form = new FormData()
    form.append('file', await squarePhoto(file), 'photo.jpg')
    return churchUpload('community/me/photo', form)
  }, 'Photo saved.')
  const remove = () => window.confirm('Remove your photo?') && run(() => churchApi('community/me/photo/remove', { method: 'POST', body: {} }), 'Photo removed.')

  return <section className="stack">
    <h1>Your account</h1>
    {session && profile ? <div className="card stack me">
      <div className="me__who">
        <Avatar name={profile.name} initials={profile.initials} photoUrl={profile.photoUrl} size={88} />
        <div><h2>{profile.name || 'Signed in'}</h2>{profile.email && <p className="muted">{profile.email}</p>}</div>
      </div>
      {profile.inDirectory !== false && <div className="serving__actions">
        <button type="button" className="button" disabled={busy} onClick={() => chooser.current?.click()}>{profile.photoUrl ? 'Change photo' : 'Add a photo'}</button>
        {profile.photoUrl && <button type="button" className="button" disabled={busy} onClick={() => void remove()}>Remove photo</button>}
        <input ref={chooser} type="file" accept="image/*" hidden onChange={event => { void upload(event.target.files?.[0]); event.target.value = '' }} />
      </div>}
      {(busy || message) && <p className={message?.kind === 'error' ? 'error' : 'muted'} role={message?.kind === 'error' ? 'alert' : 'status'}>{busy ? 'Saving…' : message.text}</p>}
      <p className="muted me__hint">Your photo shows beside your name for your church’s teams. Church administrators can change or remove it too.</p>
      <button type="button" className="button" onClick={() => void out()}>Sign out</button>
    </div> : <SignIn />}
    {session && profile?.invite === 'church' && <div className="card stack">
      {inviting
        ? <InviteForm onCancel={() => setInviting(false)} onDone={result => { setInviting(false); setInvited(inviteMessage(result)) }} />
        : <>
          <div><h2>Invite someone</h2><p className="muted me__hint">Invite people to {church?.name} by email. They can see their serving, the calendar and songs here.</p></div>
          <button type="button" className="button" onClick={() => { setInviting(true); setInvited(null) }}>Invite someone</button>
        </>}
      {invited && <p className="muted" role="status">{invited}</p>}
    </div>}
    {session && profile?.invite === 'team' && <p className="muted me__hint">To invite someone onto a team you lead, open Serving → Members.</p>}
    <div className="card stack">
      <h2>Settings</h2>
      <div className="setting">
        <span id="theme-label">Appearance</span>
        <div className="segments" role="radiogroup" aria-labelledby="theme-label">
          {THEMES.map(([value, label]) => <button key={value} type="button" role="radio" aria-checked={theme === value}
            className={theme === value ? 'segments__item segments__item--on' : 'segments__item'} onClick={() => pickTheme(value)}>{label}</button>)}
        </div>
        <p className="muted me__hint">Automatic follows your phone’s light or dark setting.</p>
      </div>
    </div>
    <div className="card stack">
      <div><h2>{church?.name}</h2><p className="muted">{church ? new URL(church.origin).host : ''}</p></div>
      <a className="button" href={church?.origin} target="_blank" rel="noopener noreferrer">Church website ↗</a>
      {session && profile?.workspaceUrl && <a className="button" href={profile.workspaceUrl} target="_blank" rel="noopener noreferrer">Church workspace ↗</a>}
      {session && profile?.workspaceUrl && <p className="muted me__hint">Plan services and edit songs, events and people in the workspace.</p>}
      {session && profile?.permissions?.some(permission => ['services', 'sermons', 'own-sermons'].includes(permission)) && <>
        <a className="button" href="https://libre.show/">libre.show ↗</a>
        <p className="muted me__hint">Prepare and present services from a phone, tablet or computer. You stay signed in.</p>
      </>}
      <button type="button" className="button" onClick={() => void change()}>Use a different church</button>
    </div>
    <p className="muted">libre.church is free software. Your church runs its own server; this app only talks to it.</p>
  </section>
}
