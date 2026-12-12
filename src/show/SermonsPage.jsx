import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { cacheKey, refresh, useCached } from '../lib/cache.js'
import { useProfile } from '../lib/profile.js'
import { failureText } from '../lib/toast.js'
import { createSermon, listSermons, nextSunday, openSermonSlides } from './library.js'
import { servicePath } from './paths.js'

const day = value => value ? new Date(`${value}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : ''

/** A new sermon: its title, preacher and date, then straight into its slides. */
function NewSermon({ data, onOpen }) {
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [preacherId, setPreacherId] = useState('')
  const [speaker, setSpeaker] = useState('')
  const [typedSpeaker, setTypedSpeaker] = useState(false)
  const [serviceDate, setServiceDate] = useState(nextSunday)
  const [language, setLanguage] = useState('ru')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!open) return <button type="button" className="button button--primary show-list__new" onClick={() => { setOpen(true); if (!data.mayChoosePreacher) setSpeaker(data.meName || '') }}>New sermon</button>
  const choose = id => {
    setPreacherId(id)
    // The name shown as the speaker follows the preacher, unless it was typed.
    if (!typedSpeaker) setSpeaker(data.people.find(person => String(person.id) === id)?.name || '')
  }
  const create = async event => {
    event.preventDefault()
    setBusy(true); setError('')
    try {
      const made = await createSermon({ title, speaker, language, serviceDate, preacherId: data.mayChoosePreacher ? preacherId : null })
      refresh(cacheKey('show/sermons'), listSermons).catch(() => {})
      await onOpen(made.syncId)
    } catch (reason) { setError(failureText(reason)); setBusy(false) }
  }
  return <form className="stack show-list__form" onSubmit={create}>
    <label className="field"><span>Title</span><input required autoFocus maxLength={200} value={title} onChange={event => setTitle(event.target.value)} /></label>
    <div className="editor__row">
      {data.mayChoosePreacher
        ? <label className="field"><span>Preacher</span><select value={preacherId} onChange={event => choose(event.target.value)}>
            <option value="">Not in the directory</option>
            {data.people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>
        : <p className="field"><span>Preacher</span><strong>{data.meName || 'You'}</strong></p>}
      <label className="field"><span>Speaker’s name as shown</span><input required maxLength={200} value={speaker} onChange={event => { setSpeaker(event.target.value); setTypedSpeaker(true) }} /></label>
    </div>
    <div className="editor__row">
      <label className="field"><span>Date</span><input type="date" required value={serviceDate} onChange={event => setServiceDate(event.target.value)} /></label>
      <label className="field"><span>Language of the title</span><select value={language} onChange={event => setLanguage(event.target.value)}>
        <option value="ru">Русский</option><option value="en">English</option></select></label>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="editor__actions"><button type="submit" className="button button--primary" disabled={busy || !title.trim() || !speaker.trim()}>{busy ? 'Creating…' : 'Create and prepare slides'}</button>
      <button type="button" className="button" onClick={() => setOpen(false)}>Cancel</button></div>
  </form>
}

/** Sermons: the church's sermons (or a preacher's own), to add one and prepare its slides. */
export default function SermonsPage() {
  const { profile } = useProfile()
  const navigate = useNavigate()
  const may = profile?.permissions?.some(permission => permission === 'sermons' || permission === 'own-sermons')
  const sermons = useCached(may ? 'show/sermons' : null, listSermons, { maxAge: 0 })
  const [opening, setOpening] = useState('')
  const [error, setError] = useState('')
  if (!may) return <section className="stack"><h1>Sermons</h1><p className="muted">Preparing sermons needs the “Sermons” or “Own sermons” permission. Ask your church’s administrator.</p></section>
  const open = async syncId => {
    setOpening(syncId); setError('')
    try { navigate(servicePath(await openSermonSlides(syncId), 'edit')) } catch (reason) { setError(failureText(reason)); setOpening('') }
  }
  const data = sermons.data
  const today = new Date().toISOString().slice(0, 10)
  const items = data?.items || []
  const upcoming = items.filter(item => (item.serviceDate || '') >= today).sort((a, b) => a.serviceDate.localeCompare(b.serviceDate))
  const past = items.filter(item => (item.serviceDate || '') < today).sort((a, b) => (b.serviceDate || '').localeCompare(a.serviceDate || ''))
  const row = item => <li key={item.syncId} className="show-list__item">
    <button type="button" className="show-sermons__open" onClick={() => open(item.syncId)} disabled={Boolean(opening)}>
      <strong>{item.title || 'Sermon'}</strong>
      <span className="muted">{[item.preacher?.name || item.speaker, day(item.serviceDate)].filter(Boolean).join(' · ')}{opening === item.syncId ? ' · Opening…' : ''}</span>
    </button></li>
  return <section className="stack show-list">
    <div><h1>Sermons</h1><p className="muted">{data && !data.mayChoosePreacher ? 'Your sermons. ' : ''}Open a sermon to prepare its slides. When you save them, upcoming services that include the sermon get the new slides.</p></div>
    {data && <NewSermon data={data} onOpen={open} />}
    {(error || (sermons.error && !data)) && <p className="error" role="alert">{error || sermons.error}</p>}
    {!data && !sermons.error && <p className="muted">Loading…</p>}
    {upcoming.length > 0 && <><h2>Coming up</h2><ul className="songs">{upcoming.map(row)}</ul></>}
    {past.length > 0 && <><h2>Earlier</h2><ul className="songs">{past.slice(0, 30).map(row)}</ul></>}
    {data && !items.length && <p className="muted">No sermons yet. Add the first one.</p>}
  </section>
}
