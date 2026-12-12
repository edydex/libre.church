import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { SHOW_HOME, servicePath } from './paths.js'
import { churchApi } from '../lib/church.js'
import { useCached } from '../lib/cache.js'
import { useProfile } from '../lib/profile.js'
import { failureText } from '../lib/toast.js'

const PLANS = ['services', 'sermons', 'own-sermons']
export const maySeeShow = profile => Boolean(profile?.permissions?.some(permission => PLANS.includes(permission)))

/** A new, empty service: its title and date, then straight into the editor. */
function NewService() {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('Sunday Morning Service')
  const [date, setDate] = useState(() => { const next = new Date(); next.setDate(next.getDate() + ((7 - next.getDay()) % 7 || 7)); return next.toISOString().slice(0, 10) })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!open) return <button type="button" className="button button--primary show-list__new" onClick={() => setOpen(true)}>New service</button>
  const create = async event => {
    event.preventDefault()
    setBusy(true); setError('')
    try {
      const syncId = `service-${date}-${globalThis.crypto.randomUUID().slice(0, 8)}`
      const result = await churchApi('community/service-documents', { method: 'POST', body: { schemaVersion: 1, requestId: globalThis.crypto.randomUUID(), syncId, title: title.trim(), serviceDate: date } })
      navigate(servicePath(result.serviceDocument?.syncId || syncId, 'edit'))
    } catch (reason) { setError(failureText(reason)); setBusy(false) }
  }
  return <form className="stack show-list__form" onSubmit={create}>
    <div className="editor__row">
      <label className="field"><span>Title</span><input required maxLength={190} value={title} onChange={event => setTitle(event.target.value)} /></label>
      <label className="field"><span>Date</span><input type="date" required value={date} onChange={event => setDate(event.target.value)} /></label>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="editor__actions"><button type="submit" className="button button--primary" disabled={busy || !title.trim()}>{busy ? 'Creating…' : 'Create and edit'}</button>
      <button type="button" className="button" onClick={() => setOpen(false)}>Cancel</button></div>
  </form>
}

const day = value => value ? new Date(`${value}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : ''

/** Show: the church's services, to present one from this device. */
export default function ShowPage() {
  const { profile } = useProfile()
  const services = profile?.permissions?.includes('services')
  const saved = useCached(services ? 'community/service-documents' : null, () => churchApi('community/service-documents'), { maxAge: 60_000 })
  if (!profile) return <section className="stack"><h1>Services</h1><p className="muted">Sign in to present your church’s services.</p></section>
  if (!services) return <section className="stack"><h1>Services</h1><p className="muted">Preparing and presenting services needs the “Service slides” permission. Ask your church’s administrator.</p></section>
  const today = new Date().toISOString().slice(0, 10)
  const items = [...(saved.data?.items ?? [])].filter(item => item.status !== 'archived' && item.status !== 'cancelled')
  const upcoming = items.filter(item => (item.serviceDate || '') >= today).sort((a, b) => a.serviceDate.localeCompare(b.serviceDate))
  const past = items.filter(item => (item.serviceDate || '') < today).sort((a, b) => (b.serviceDate || '').localeCompare(a.serviceDate || ''))
  const row = item => <li key={item.syncId} className="show-list__item">
    <Link to={servicePath(item.syncId)}><strong>{item.title || 'Service'}</strong><span className="muted">{day(item.serviceDate)}{item.status === 'ready' ? ' · Ready' : ''}</span></Link>
    <Link className="button show-list__edit" to={servicePath(item.syncId, 'edit')} aria-label={`Edit ${item.title || 'service'}`}>Edit</Link></li>
  return <section className="stack show-list">
    <div><h1>Services</h1><p className="muted">Prepare and present a service from this phone, tablet or computer, and mark the slides as you go. This is a first version for trying out.</p></div>
    <NewService />
    {saved.error && !saved.data && <p className="error" role="alert">{saved.error}</p>}
    {!saved.data && !saved.error && <p className="muted">Loading…</p>}
    {upcoming.length > 0 && <><h2>Coming up</h2><ul className="songs">{upcoming.map(row)}</ul></>}
    {past.length > 0 && <><h2>Earlier</h2><ul className="songs">{past.slice(0, 12).map(row)}</ul></>}
    {saved.data && !items.length && <p className="muted">No services yet. Plan one in the church workspace.</p>}
  </section>
}
