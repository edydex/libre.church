import { useCallback, useState } from 'react'
import { churchApi } from '../lib/church.js'
import { useCached, useOnReturn } from '../lib/cache.js'
import { formatDay, formatTime, today } from '../lib/format.js'
import { useChurchState } from '../ChurchContext.jsx'
import SignIn from './SignIn.jsx'
import { LeadMembers, LeadSchedule, useLead } from './Lead.jsx'

const STATUS = { pending: 'Waiting for your answer', accepted: 'You’re serving', declined: 'You can’t make it' }
const VIEWS = [['mine', 'My serving'], ['schedule', 'Schedule'], ['members', 'Members']]
const VIEW_KEY = 'libre-church:serving-view'
const savedView = () => { try { return localStorage.getItem(VIEW_KEY) || 'mine' } catch { return 'mine' } }

/** Where and when I serve: answer requests, and tell the team when I’m away. Home group leaders answer “meeting this week?”. */
export default function ServingPage() {
  const { session, church } = useChurchState()
  // The last answer shows at once; a fresh one follows. Every action returns the new summary.
  const saved = useCached(session ? 'community/serving/me' : null, () => churchApi('community/serving/me', { method: 'POST', body: {} }))
  const summary = saved.data || null
  const [actionError, setActionError] = useState('')
  const error = actionError || (summary ? '' : saved.error)
  const [busy, setBusy] = useState(false)
  const [away, setAway] = useState({ startDate: '', endDate: '', reason: '' })
  const { keep, reload } = saved
  useOnReturn(() => { if (session) void reload() })
  // People who schedule a team switch between their own serving, the schedule they run, and their team members.
  const lead = useLead(Boolean(session && summary?.schedules))
  const [view, setView] = useState(savedView)
  const choose = value => { setView(value); try { localStorage.setItem(VIEW_KEY, value) } catch { /* storage off */ } }

  const act = useCallback(async (path, body = {}) => {
    setBusy(true); setActionError('')
    try { keep(await churchApi(`community/serving/${path}`, { method: 'POST', body })) } catch (reason) { setActionError(reason.message) } finally { setBusy(false) }
  }, [keep])

  if (!session) return <section className="stack"><h1>Serving</h1>
    <SignIn reason={`Sign in to see when you serve at ${church?.name} and answer requests.`} /></section>
  if (!summary) return <section className="stack"><h1>Serving</h1>{error
    ? <p className="error" role="alert">{error} <button type="button" className="button" onClick={() => void reload()}>Try again</button></p>
    : <p role="status" className="muted">Loading…</p>}</section>

  const decline = row => {
    const note = window.prompt('Can’t make it? Add a note for your team leader (optional).', '')
    if (note === null) return
    void act('respond', { assignmentId: row.id, answer: 'declined', note })
  }
  const shown = summary.schedules ? view : 'mine'
  const switcher = summary.schedules && <div className="segments" role="tablist" aria-label="Serving">
    {VIEWS.map(([value, label]) => <button key={value} type="button" role="tab" aria-selected={shown === value}
      className={shown === value ? 'segments__item segments__item--on' : 'segments__item'} onClick={() => choose(value)}>{label}</button>)}
  </div>
  if (shown !== 'mine') return <section className="stack">
    <h1>Serving</h1>
    {switcher}
    {!lead.data ? (lead.error ? <p className="error" role="alert">{lead.error}</p> : <p className="muted" role="status">Loading…</p>)
      : shown === 'schedule' ? <LeadSchedule lead={lead} /> : <LeadMembers lead={lead} />}
  </section>
  return <section className="stack">
    <h1>Serving</h1>
    {switcher}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="stack">
      {summary.assignments.length === 0 && <p className="card muted">You’re not scheduled to serve yet.</p>}
      {summary.assignments.map(row => <article key={row.id} className={`card serving serving--${row.status}`}>
        <p className="serving__when">{formatDay(row.date, row.timeZone)}{row.startsAt ? ` · ${formatTime(row.startsAt, row.timeZone)}` : ''}</p>
        <h2>{row.title}{row.cancelled ? ' (cancelled)' : ''}</h2>
        <p>{[row.team, row.position].filter(Boolean).join(' — ')}{row.location ? ` · ${row.location}` : ''}</p>
        <p className="serving__status">{STATUS[row.status] || row.status}{row.note ? ` · “${row.note}”` : ''}</p>
        {!row.cancelled && <div className="serving__actions">
          {row.status !== 'accepted' && <button type="button" className="button button--primary" disabled={busy} onClick={() => void act('respond', { assignmentId: row.id, answer: 'accepted' })}>I’ll be there</button>}
          {row.status !== 'declined' && <button type="button" className="button" disabled={busy} onClick={() => decline(row)}>I can’t make it</button>}
        </div>}
      </article>)}
    </div>

    {summary.groups?.length > 0 && <div className="stack">
      <h2>Your home groups</h2>
      {summary.groups.map(group => <div key={group.id} className="card stack">
        <h2>{group.name}</h2>
        {group.dates.map(week => <div key={week.date} className="serving__week">
          <span>{formatDay(week.date)}</span>
          <span className="serving__actions">
            <button type="button" className={`button${week.status === 'meeting' ? ' button--primary' : ''}`} disabled={busy}
              onClick={() => void act('group-week', { groupId: group.id, date: week.date, status: 'meeting' })}>Meeting</button>
            <button type="button" className={`button${week.status === 'not-meeting' ? ' button--primary' : ''}`} disabled={busy}
              onClick={() => void act('group-week', { groupId: group.id, date: week.date, status: 'not-meeting' })}>Not meeting</button>
          </span>
        </div>)}
      </div>)}
    </div>}

    <div className="card stack">
      <h2>Away dates</h2>
      <p className="muted">Let your team leaders know when you can’t serve.</p>
      {summary.away.map(row => <div key={row.id} className="serving__week">
        <span>{formatDay(row.startDate)}{row.endDate !== row.startDate ? ` – ${formatDay(row.endDate)}` : ''}{row.reason ? ` · ${row.reason}` : ''}</span>
        <button type="button" className="button" disabled={busy} onClick={() => void act('away/remove', { id: row.id })}>Remove</button>
      </div>)}
      <form className="serving__away" onSubmit={event => { event.preventDefault(); void act('away', away).then(() => setAway({ startDate: '', endDate: '', reason: '' })) }}>
        <label className="field">From<input type="date" min={today()} value={away.startDate} onChange={event => setAway({ ...away, startDate: event.target.value })} required /></label>
        <label className="field">Until<input type="date" min={away.startDate || today()} value={away.endDate} onChange={event => setAway({ ...away, endDate: event.target.value })} /></label>
        <label className="field">Reason (optional)<input value={away.reason} maxLength={300} onChange={event => setAway({ ...away, reason: event.target.value })} /></label>
        <button className="button" disabled={busy}>Add away dates</button>
      </form>
    </div>
  </section>
}
