import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { churchApi } from '../lib/church.js'
import { useOptimistic } from '../lib/optimistic.js'
import { useCached, useOnReturn } from '../lib/cache.js'
import { formatDay, formatShortDay, formatTime, today } from '../lib/format.js'
import { useChurchState } from '../ChurchContext.jsx'
import SignIn from './SignIn.jsx'
import StatusMark from '../components/StatusMark.jsx'
import { LeadMembers, LeadSchedule, useLead } from './Lead.jsx'

const STATUS = { pending: 'Waiting for your answer', accepted: 'You’re serving', declined: 'You can’t make it' }
/** One card per date (someone may have two positions that day): waiting for an answer first, then confirmed, then declined. */
function groupDates(assignments) {
  const byDate = new Map()
  for (const row of assignments) {
    const key = row.service || `${row.date}:${row.title}`
    if (!byDate.has(key)) byDate.set(key, [])
    byDate.get(key).push(row)
  }
  const dates = [...byDate.values()]
  const state = rows => rows.some(row => row.status === 'pending' && !row.cancelled) ? 'pending' : rows.some(row => row.status === 'accepted') ? 'accepted' : 'declined'
  return [['Waiting for your answer', dates.filter(rows => state(rows) === 'pending')], ['Coming up', dates.filter(rows => state(rows) === 'accepted')],
    ['You can’t make it', dates.filter(rows => state(rows) === 'declined')]]
}

/** A date card opens that date's page (older church servers do not say which date it is). */
const SlotLink = ({ service, children }) => service
  ? <Link to={`/serving/${encodeURIComponent(service)}`} className="slot__open">{children}</Link> : <div className="slot__open">{children}</div>

const VIEWS = [['mine', 'My serving'], ['schedule', 'Schedule'], ['members', 'Members']]
const VIEW_KEY = 'libre-church:serving-view'
const savedView = () => { try { return localStorage.getItem(VIEW_KEY) || 'mine' } catch { return 'mine' } }

const FAILED = { respond: 'Couldn’t save your answer', 'group-week': 'Couldn’t save that', 'away/remove': 'Couldn’t remove those away dates', away: 'Couldn’t add your away dates' }
/** What each answer looks like once the church has it, so it shows at once. */
const CHANGES = {
  respond: (summary, body) => ({ ...summary, assignments: summary.assignments.map(row => (row.id === body.assignmentId
    ? { ...row, status: body.answer, ...(body.note !== undefined ? { note: body.note } : {}) } : row)) }),
  'group-week': (summary, body) => ({ ...summary, groups: (summary.groups || []).map(group => (group.id !== body.groupId ? group
    : { ...group, dates: group.dates.map(week => (week.date === body.date ? { ...week, status: body.status } : week)) })) }),
  'away/remove': (summary, body) => ({ ...summary, away: summary.away.filter(row => row.id !== body.id) }),
}

/** Where and when I serve: answer requests, and tell the team when I’m away. Home group leaders answer “meeting this week?”. */
export default function ServingPage() {
  const { session, church } = useChurchState()
  // The last answer shows at once; a fresh one follows. Every action returns the new summary.
  const saved = useCached(session ? 'community/serving/me' : null, () => churchApi('community/serving/me', { method: 'POST', body: {} }))
  const summary = saved.data || null
  const error = summary ? '' : saved.error
  const [busy, setBusy] = useState(false)
  const [away, setAway] = useState({ startDate: '', endDate: '', reason: '' })
  const { reload } = saved
  // Teams this person leads at an event (a camp). An older church server does not know them.
  const led = useCached(session ? 'community/my-teams' : null, () => churchApi('community/my-teams')).data?.teams ?? []
  useOnReturn(() => { if (session) void reload() })
  // People who schedule a team switch between their own serving, the schedule they run, and their team members.
  const lead = useLead(Boolean(session && summary?.schedules))
  const [view, setView] = useState(savedView)
  const choose = value => { setView(value); try { localStorage.setItem(VIEW_KEY, value) } catch { /* storage off */ } }

  // Answers and removals show at once; one the church refuses is undone, with a message at the top.
  const optimistic = useOptimistic(saved)
  const act = useCallback((path, body = {}) => optimistic(CHANGES[path] ? value => CHANGES[path](value, body) : null,
    signal => churchApi(`community/serving/${path}`, { method: 'POST', body, signal }), { failed: FAILED[path] }), [optimistic])
  // Adding away dates waits for the church (it gives the dates their place in the list), so the form says so.
  const addAway = async () => {
    setBusy(true)
    const outcome = await act('away', away)
    setBusy(false)
    if (outcome.ok) setAway({ startDate: '', endDate: '', reason: '' })
  }

  if (!session) return <section className="stack"><h1>Serving</h1>
    <SignIn reason={`Sign in to see when you serve at ${church?.name} and answer requests.`} /></section>
  if (!summary) return <section className="stack"><h1>Serving</h1>{error
    ? <p className="error" role="alert">{error} <button type="button" className="button" onClick={() => void reload()}>Try again</button></p>
    : <p role="status" className="muted">Loading…</p>}</section>

  const decline = rows => {
    const note = window.prompt('Can’t make it? Add a note for your team leader (optional).', '')
    if (note === null) return
    for (const row of rows) void act('respond', { assignmentId: row.id, answer: 'declined', note })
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
    {summary.assignments.length === 0 && <p className="card muted">You’re not scheduled to serve yet.</p>}
    {groupDates(summary.assignments).map(([title, dates]) => dates.length > 0 && <div key={title} className="stack slots">
      <h2 className="slots__title">{title} <span className="muted">{dates.length}</span></h2>
      {dates.map(rows => { const first = rows[0]; const pending = rows.filter(row => row.status === 'pending' && !row.cancelled)
        return <article key={first.service || first.id} className={`card slot${first.cancelled ? ' slot--cancelled' : ''}`}>
          <SlotLink service={first.service}>
            <span className="slot__when">{formatShortDay(first.date, first.timeZone)}{first.startsAt ? ` · ${formatTime(first.startsAt, first.timeZone)}` : ''}</span>
            <strong>{first.title}{first.cancelled ? ' (canceled)' : ''}</strong>
            {rows.map(row => <span key={row.id} className={`slot__role slot__role--${row.status}`}>
              <StatusMark status={row.status} />{row.position}<span className="muted">{row.team}</span>
            </span>)}
            {first.service && <span className="slot__chevron" aria-hidden="true">›</span>}
          </SlotLink>
          {pending.length > 0 && <div className="serving__actions slot__answer">
            <button type="button" className="button button--primary"
              onClick={() => { for (const row of pending) void act('respond', { assignmentId: row.id, answer: 'accepted' }) }}>I’ll be there</button>
            <button type="button" className="button" onClick={() => decline(pending)}>I can’t make it</button>
          </div>}
        </article> })}
    </div>)}

    {led.length > 0 && <div className="stack slots">
      <h2 className="slots__title">Teams you lead at events</h2>
      {led.map(({ event, teams }) => <article key={event.id} className="card slot"><Link to={`/events/${encodeURIComponent(event.id)}/my-team`} className="slot__open">
        <span className="slot__when">{formatShortDay(event.date)}</span><strong>{event.title}</strong><span className="slot__role">{teams.join(', ')}</span>
        <span className="slot__chevron" aria-hidden="true">›</span></Link></article>)}
    </div>}

    {summary.groups?.length > 0 && <div className="stack">
      <h2>Your home groups</h2>
      {summary.groups.map(group => <div key={group.id} className="card stack">
        <h2>{group.name}</h2>
        {group.dates.map(week => <div key={week.date} className="serving__week">
          <span>{formatDay(week.date)}</span>
          <span className="serving__actions">
            <button type="button" className={`button${week.status === 'meeting' ? ' button--primary' : ''}`}
              onClick={() => void act('group-week', { groupId: group.id, date: week.date, status: 'meeting' })}>Meeting</button>
            <button type="button" className={`button${week.status === 'not-meeting' ? ' button--primary' : ''}`}
              onClick={() => void act('group-week', { groupId: group.id, date: week.date, status: 'not-meeting' })}>Not meeting</button>
          </span>
        </div>)}
      </div>)}
    </div>}

    {/* Rarely needed, so one quiet row that opens when tapped. */}
    <details className="card away" id="away-dates">
      <summary><span><strong>Away dates</strong>{summary.away.length > 0 && <span className="muted"> · {summary.away.length} coming up</span>}</span>
        <span className="away__add">+ Add</span></summary>
      <div className="stack away__body">
        <p className="muted">Let your team leaders know when you can’t serve.</p>
        {summary.away.map(row => <div key={row.id} className="serving__week">
          <span>{formatDay(row.startDate)}{row.endDate !== row.startDate ? ` – ${formatDay(row.endDate)}` : ''}{row.reason ? ` · ${row.reason}` : ''}</span>
          <button type="button" className="button" onClick={() => void act('away/remove', { id: row.id })}>Remove</button>
        </div>)}
        <form className="serving__away" onSubmit={event => { event.preventDefault(); void addAway() }}>
          <label className="field">From<input type="date" min={today()} value={away.startDate} onChange={event => setAway({ ...away, startDate: event.target.value })} required /></label>
          <label className="field">Until<input type="date" min={away.startDate || today()} value={away.endDate} onChange={event => setAway({ ...away, endDate: event.target.value })} /></label>
          <label className="field">Reason (optional)<input value={away.reason} maxLength={300} onChange={event => setAway({ ...away, reason: event.target.value })} /></label>
          <button className="button" disabled={busy}>{busy ? 'Adding…' : 'Add away dates'}</button>
        </form>
      </div>
    </details>
  </section>
}
