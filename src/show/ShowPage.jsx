import { Link } from 'react-router-dom'
import { churchApi } from '../lib/church.js'
import { useCached } from '../lib/cache.js'
import { useProfile } from '../lib/profile.js'

const PLANS = ['services', 'sermons', 'own-sermons']
export const maySeeShow = profile => Boolean(profile?.permissions?.some(permission => PLANS.includes(permission)))

const day = value => value ? new Date(`${value}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : ''

/** Show: the church's services, to present one from this device. */
export default function ShowPage() {
  const { profile } = useProfile()
  const services = profile?.permissions?.includes('services')
  const saved = useCached(services ? 'community/service-documents' : null, () => churchApi('community/service-documents'), { maxAge: 60_000 })
  if (!profile) return <section className="stack"><h1>Show</h1><p className="muted">Sign in to present your church’s services.</p></section>
  if (!services) return <section className="stack"><h1>Show</h1><p className="muted">Presenting a whole service needs the “Service slides” permission.</p></section>
  const today = new Date().toISOString().slice(0, 10)
  const items = [...(saved.data?.items ?? [])].filter(item => item.status !== 'archived' && item.status !== 'cancelled')
  const upcoming = items.filter(item => (item.serviceDate || '') >= today).sort((a, b) => a.serviceDate.localeCompare(b.serviceDate))
  const past = items.filter(item => (item.serviceDate || '') < today).sort((a, b) => (b.serviceDate || '').localeCompare(a.serviceDate || ''))
  const row = item => <li key={item.syncId}><Link to={`/show/${encodeURIComponent(item.syncId)}`}>
    <strong>{item.title || 'Service'}</strong><span className="muted">{day(item.serviceDate)}{item.status === 'ready' ? ' · Ready' : ''}</span></Link></li>
  return <section className="stack show-list">
    <div><h1>Show</h1><p className="muted">Present a service from this phone, tablet or computer, and mark the slides as you go. This is a first version for trying out.</p></div>
    {saved.error && !saved.data && <p className="error" role="alert">{saved.error}</p>}
    {!saved.data && !saved.error && <p className="muted">Loading…</p>}
    {upcoming.length > 0 && <><h2>Coming up</h2><ul className="songs">{upcoming.map(row)}</ul></>}
    {past.length > 0 && <><h2>Earlier</h2><ul className="songs">{past.slice(0, 12).map(row)}</ul></>}
    {saved.data && !items.length && <p className="muted">No services yet. Plan one in the church workspace.</p>}
  </section>
}
