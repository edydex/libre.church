import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { churchApi } from '../lib/church.js'
import { useCached, useOnReturn } from '../lib/cache.js'
import { formatDay, formatShortDay, formatTime } from '../lib/format.js'

const LEAD_PATH = 'community/serving/lead'
const STATUS = { accepted: 'Accepted', declined: 'Declined' }
const statusOf = row => STATUS[row.status] || (row.asked ? 'Waiting for an answer' : 'Not asked yet')

/** Copies a private serving link, or offers the phone's share sheet. */
async function shareLink(name, url) {
  try {
    if (navigator.share) { await navigator.share({ title: `Serving link for ${name}`, url }); return 'Shared.' }
  } catch { /* closed the share sheet: fall back to copying */ }
  try { await navigator.clipboard.writeText(url); return `Link for ${name} copied. Paste it into a text message.` } catch { return url }
}

/**
 * The schedule a team leader (or a church leader, who schedules every team) works on: the next
 * eight weeks of their teams' service dates, and the changes they can make. `enabled` is false
 * for people who do not schedule anyone, so nothing is asked of the church for them.
 */
export function useLead(enabled) {
  const saved = useCached(enabled ? LEAD_PATH : null, () => churchApi(LEAD_PATH, { method: 'POST', body: {} }))
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  useOnReturn(() => { if (enabled) void saved.reload() })
  const run = async (work, done) => {
    setBusy(true); setMessage(null)
    try { const text = await work(); if (text || done) setMessage({ kind: 'ok', text: text || done }) } catch (reason) { setMessage({ kind: 'error', text: reason.message }) } finally { setBusy(false) }
  }
  const data = saved.data
  return {
    data, busy, message, error: data ? '' : saved.error,
    names: new Map((data?.people || []).map(person => [person.id, person.name])),
    teamName: new Map([...(data?.teams || []), ...(data?.otherTeams || [])].map(team => [team.id, team.name])),
    mine: new Set((data?.teams || []).map(team => team.id)),
    nameOf(id) { return this.names.get(id) || 'Someone no longer in the directory' },
    act: (body, done) => run(async () => { saved.keep(await churchApi(LEAD_PATH, { method: 'POST', body })) }, done),
    send: service => run(async () => {
      const result = await churchApi('community/serving/send', { method: 'POST', body: { service: service.key } })
      const parts = []
      if (result.sent.length) parts.push(`Emailed ${result.sent.join(', ')}.`)
      const rest = [...result.withoutEmail, ...result.failed]
      if (rest.length) parts.push(`Send a link to ${rest.map(item => item.name).join(', ')} with “Share link”.`)
      await saved.reload()
      if (result.failed.length) throw new Error(parts.join(' '))
      return parts.join(' ') || 'Everyone has been asked.'
    }),
    link: (personId, service, name) => run(async () => {
      const result = await churchApi('community/serving/link', { method: 'POST', body: { personId, service: service?.key } })
      const text = await shareLink(name, result.url)
      await saved.reload()
      return text
    }),
  }
}

export function LeadMessage({ lead }) {
  if (!lead.message) return null
  return <p className={lead.message.kind === 'error' ? 'error' : 'lead__notice'} role={lead.message.kind === 'error' ? 'alert' : 'status'}>{lead.message.text}</p>
}

/** One service date at a time, like a planning app: ‹ › (or a swipe) steps between dates; tapping the date jumps to any of them. */
export function LeadSchedule({ lead }) {
  const { data } = lead
  // Opened from a date's page with "Schedule this date": start on that date.
  const [key, setKey] = useState(() => { try { const wanted = localStorage.getItem('libre-church:lead-date'); localStorage.removeItem('libre-church:lead-date'); return wanted } catch { return null } })
  const touch = useRef(null)
  const services = data.services
  if (!services.length) return <p className="card muted">Your teams are not serving in the next eight weeks.</p>
  const index = Math.max(0, services.findIndex(service => service.key === key))
  const service = services[index]
  const go = step => { const next = services[index + step]; if (next) setKey(next.key) }
  const swipeStart = event => { const point = event.touches[0]; touch.current = { x: point.clientX, y: point.clientY } }
  const swipeEnd = event => {
    if (!touch.current) return
    const point = event.changedTouches[0]
    const dx = point.clientX - touch.current.x, dy = point.clientY - touch.current.y
    touch.current = null
    // Only a clear sideways swipe, and not while picking from a list.
    if (Math.abs(dx) > 70 && Math.abs(dy) < 50 && !(event.target instanceof HTMLSelectElement)) go(dx < 0 ? 1 : -1)
  }
  return <div className="stack lead">
    <div className="lead__nav">
      <button type="button" className="lead__arrow" aria-label="Previous service date" disabled={index === 0} onClick={() => go(-1)}>‹</button>
      <label className="lead__pick">
        <strong>{formatDay(service.date, service.timeZone)}</strong>
        <span>{service.title} · {formatTime(service.startsAt, service.timeZone)}</span>
        <small className="muted">Date {index + 1} of {services.length} · tap to choose</small>
        <select aria-label="Choose a service date" value={service.key} onChange={event => setKey(event.target.value)}>
          {services.map(item => <option key={item.key} value={item.key}>{formatShortDay(item.date, item.timeZone)} · {item.title}</option>)}
        </select>
      </label>
      <button type="button" className="lead__arrow" aria-label="Next service date" disabled={index === services.length - 1} onClick={() => go(1)}>›</button>
    </div>
    <LeadMessage lead={lead} />
    <div onTouchStart={swipeStart} onTouchEnd={swipeEnd}>
      <Link className="link-button lead__plan" to={`/serving/${encodeURIComponent(service.key)}`}>Order of service and all teams ›</Link>
      <ServiceDetails key={service.key} service={service} lead={lead} />
    </div>
  </div>
}

function ServiceDetails({ service, lead }) {
  const { data, busy, act, send, link, teamName, mine } = lead
  const nameOf = id => lead.nameOf(id)
  const [picking, setPicking] = useState(null)
  const myTeams = data.teams.filter(team => service.teams.includes(team.id))
  const others = service.teams.filter(id => !mine.has(id)).map(id => teamName.get(id))
  const needed = myTeams.reduce((sum, team) => sum + team.positions.reduce((n, position) => n + position.needed, 0), 0)
  const filled = myTeams.reduce((sum, team) => sum + team.positions.reduce((n, position) => n + Math.min(position.needed,
    service.assignments.filter(row => row.team === team.id && row.positionId === position.id && row.status !== 'declined').length), 0), 0)
  const declined = service.assignments.filter(row => row.status === 'declined').length
  const unasked = new Set(service.assignments.filter(row => row.status === 'pending' && !row.asked).map(row => row.person)).size
  const stray = service.assignments.filter(row => !service.teams.includes(row.team))

  return <div className="stack">
    <div className="card lead__date-teams">
      <p><strong>{service.teams.length ? service.teams.map(id => teamName.get(id)).join(', ') : 'No teams on this date'}</strong>
        {service.changed && <span className="muted"> · changed for this date</span>}</p>
      {needed > 0 && <p className={filled >= needed ? 'lead__fill lead__fill--full' : 'lead__fill'}>{filled} of {needed} places filled{declined ? ` · ${declined} declined` : ''}</p>}
      {picking === null ? <span className="serving__actions">
        <button type="button" className="button" disabled={busy} onClick={() => setPicking(service.teams)}>Change teams for this date</button>
        {service.mayReset && <button type="button" className="button" disabled={busy}
          onClick={() => void act({ action: 'date-teams', service: service.key, teams: service.usual }, 'Back to the usual teams.')}>Back to the usual teams</button>}
      </span> : <fieldset className="lead__picker">
        <legend>Your teams on this date</legend>
        {data.teams.map(team => <label key={team.id}>
          <input type="checkbox" checked={picking.includes(team.id)} disabled={busy}
            onChange={event => setPicking(event.target.checked ? [...picking, team.id] : picking.filter(id => id !== team.id))} />
          {team.name}{service.usual.includes(team.id) ? ' (usual)' : ''}
        </label>)}
        {others.length > 0 && <p className="muted">Other teams stay as they are: {others.join(', ')}</p>}
        <span className="serving__actions">
          <button type="button" className="button button--primary" disabled={busy}
            onClick={() => void act({ action: 'date-teams', service: service.key, teams: [...service.teams.filter(id => !mine.has(id)), ...picking] }, 'Teams for this date saved.').then(() => setPicking(null))}>Save</button>
          <button type="button" className="button" disabled={busy} onClick={() => setPicking(null)}>Cancel</button>
        </span>
      </fieldset>}
    </div>

    {myTeams.map(team => <div key={team.id} className="card lead__team">
      <h3>{team.name}</h3>
      {team.positions.map(position => {
        const rows = service.assignments.filter(row => row.team === team.id && row.positionId === position.id)
        const taken = new Set(rows.map(row => row.person))
        const count = rows.filter(row => row.status !== 'declined').length
        const hint = id => {
          const notes = service.hints[id]
          if (!notes) return ''
          return [notes.away && 'away', notes.sameDay.length && `also: ${notes.sameDay.join(', ')}`, notes.recent && `served ${notes.recent} in 8 weeks`].filter(Boolean).join('; ')
        }
        const members = team.members.filter(id => !taken.has(id))
          .sort((a, b) => Number(Boolean(service.hints[a]?.away)) - Number(Boolean(service.hints[b]?.away)) || (service.hints[a]?.recent || 0) - (service.hints[b]?.recent || 0))
        const everyone = data.people.filter(person => !team.members.includes(person.id) && !taken.has(person.id))
        const assign = value => {
          const personId = Number(value)
          if (!personId) return
          if (service.hints[personId]?.away && !window.confirm(`${nameOf(personId)} is away on this date. Schedule anyway?`)) return
          void act({ action: 'assign', service: service.key, teamId: team.id, positionId: position.id, personId })
        }
        return <div key={position.id} className="lead__position">
          <p className="lead__position-name"><strong>{position.name}</strong>
            <span className={count >= position.needed ? 'lead__fill lead__fill--full' : 'lead__fill'}>{count} of {position.needed}</span></p>
          {rows.map(row => <div key={row.id} className={`lead__person lead__person--${row.status}`}>
            <span><strong>{nameOf(row.person)}</strong><small>{statusOf(row)}{row.note ? ` · “${row.note}”` : ''}</small></span>
            <span className="lead__controls">
              <select aria-label={`Answer for ${nameOf(row.person)}`} value={row.status} disabled={busy}
                onChange={event => void act({ action: 'answer', assignmentId: row.id, status: event.target.value })}>
                <option value="pending">No answer yet</option><option value="accepted">Accepted</option><option value="declined">Declined</option>
              </select>
              <button type="button" className="button" disabled={busy} onClick={() => void link(row.person, service, nameOf(row.person))}>Share link</button>
              <button type="button" className="button" disabled={busy} aria-label={`Remove ${nameOf(row.person)} from ${position.name}`}
                onClick={() => { if (!row.asked || window.confirm(`Remove ${nameOf(row.person)}? They were already asked, so let them know.`)) void act({ action: 'remove', assignmentId: row.id }) }}>×</button>
            </span>
          </div>)}
          <select className="lead__add" value="" disabled={busy} aria-label={`Add someone as ${position.name}`} onChange={event => assign(event.target.value)}>
            <option value="">{count >= position.needed ? '+ Add another person…' : '+ Add someone…'}</option>
            {members.length > 0 && <optgroup label="Team members">{members.map(id => <option key={id} value={id}>{nameOf(id)}{hint(id) ? ` — ${hint(id)}` : ''}</option>)}</optgroup>}
            {everyone.length > 0 && <optgroup label="Everyone else">{everyone.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</optgroup>}
          </select>
        </div>
      })}
    </div>)}

    {stray.length > 0 && <div className="card lead__team">
      <h3>Scheduled, but their team is not serving on this date</h3>
      {stray.map(row => <div key={row.id} className="lead__person">
        <span><strong>{nameOf(row.person)}</strong><small>{teamName.get(row.team)} — {row.position}</small></span>
        <button type="button" className="button" disabled={busy} onClick={() => void act({ action: 'remove', assignmentId: row.id })}>Remove</button>
      </div>)}
    </div>}

    {others.length > 0 && <p className="muted">Also serving: {others.join(', ')}</p>}
    {myTeams.length > 0 && <button type="button" className="button button--primary" disabled={busy || unasked === 0} onClick={() => void send(service)}>
      {unasked ? `Ask ${unasked} ${unasked === 1 ? 'person' : 'people'}` : 'Everyone has been asked'}</button>}
    {!data.emailEnabled && myTeams.length > 0 && <p className="muted">Email is not set up on the church server, so use Share link for each person.</p>}
  </div>
}

/** Who is on each of the teams this person leads. */
export function LeadMembers({ lead }) {
  const { data, busy, act, link } = lead
  const nameOf = id => lead.nameOf(id)
  if (!data.teams.length) return <p className="card muted">You don’t lead a team yet.</p>
  return <div className="stack lead">
    <LeadMessage lead={lead} />
    {data.teams.map(team => <div key={team.id} className="card lead__team">
      <h3>{team.name}</h3>
      {team.members.length === 0 && <p className="muted">Nobody yet.</p>}
      {team.members.map(id => <div key={id} className="lead__person">
        <span><strong>{nameOf(id)}</strong></span>
        <span className="lead__controls">
          <button type="button" className="button" disabled={busy} onClick={() => void link(id, null, nameOf(id))}>Share link</button>
          <button type="button" className="button" disabled={busy} aria-label={`Take ${nameOf(id)} off ${team.name}`}
            onClick={() => void act({ action: 'members', teamId: team.id, members: team.members.filter(member => member !== id) })}>×</button>
        </span>
      </div>)}
      <select className="lead__add" value="" disabled={busy} aria-label={`Add someone to ${team.name}`}
        onChange={event => { const id = Number(event.target.value); if (id) void act({ action: 'members', teamId: team.id, members: [...team.members, id] }, `${nameOf(id)} added to ${team.name}.`) }}>
        <option value="">+ Add someone to the team…</option>
        {data.people.filter(person => !team.members.includes(person.id)).map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
      </select>
    </div>)}
  </div>
}
