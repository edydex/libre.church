import { useState } from 'react'
import { churchApi } from '../lib/church.js'
import { useCached, useOnReturn } from '../lib/cache.js'
import { formatDay, formatTime } from '../lib/format.js'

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
 * Team leaders (and church leaders, who schedule every team) plan their teams from the app:
 * the next eight weeks of dates, who is on each position and how they answered, choosing
 * people with hints, asking them, and changing which teams serve on one date.
 */
export default function TeamsYouLead() {
  const saved = useCached(LEAD_PATH, () => churchApi(LEAD_PATH, { method: 'POST', body: {} }))
  const data = saved.data
  const [open, setOpen] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)
  useOnReturn(() => { void saved.reload() })

  const act = async (body, done) => {
    setBusy(true); setMessage(null)
    try {
      saved.keep(await churchApi(LEAD_PATH, { method: 'POST', body }))
      if (done) setMessage({ kind: 'ok', text: done })
    } catch (reason) { setMessage({ kind: 'error', text: reason.message }) } finally { setBusy(false) }
  }
  const send = async service => {
    setBusy(true); setMessage(null)
    try {
      const result = await churchApi('community/serving/send', { method: 'POST', body: { service: service.key } })
      const parts = []
      if (result.sent.length) parts.push(`Emailed ${result.sent.join(', ')}.`)
      const rest = [...result.withoutEmail, ...result.failed]
      if (rest.length) parts.push(`Send a link to ${rest.map(item => item.name).join(', ')} with “Share link”.`)
      setMessage({ kind: result.failed.length ? 'error' : 'ok', text: parts.join(' ') || 'Everyone has been asked.' })
      await saved.reload()
    } catch (reason) { setMessage({ kind: 'error', text: reason.message }) } finally { setBusy(false) }
  }
  const link = async (personId, service, name) => {
    setBusy(true); setMessage(null)
    try {
      const result = await churchApi('community/serving/link', { method: 'POST', body: { personId, service: service?.key } })
      setMessage({ kind: 'ok', text: await shareLink(name, result.url) })
      await saved.reload()
    } catch (reason) { setMessage({ kind: 'error', text: reason.message }) } finally { setBusy(false) }
  }

  if (!data) return <section className="stack"><h2>Teams you lead</h2>
    {saved.error ? <p className="error" role="alert">{saved.error}</p> : <p className="muted" role="status">Loading…</p>}</section>

  const names = new Map(data.people.map(person => [person.id, person.name]))
  const teamName = new Map([...data.teams, ...data.otherTeams].map(team => [team.id, team.name]))
  const mine = new Set(data.teams.map(team => team.id))
  const nameOf = id => names.get(id) || 'Someone no longer in the directory'

  return <section className="stack lead">
    <h2>{data.manager ? 'Teams you schedule' : 'Teams you lead'}</h2>
    {message && <p className={message.kind === 'error' ? 'error' : 'lead__notice'} role={message.kind === 'error' ? 'alert' : 'status'}>{message.text}</p>}
    {data.services.length === 0 && <p className="card muted">Your teams are not serving in the next eight weeks.</p>}
    {data.services.map(service => <LeadService key={service.key} service={service} data={data} open={open === service.key} busy={busy}
      onToggle={() => setOpen(open === service.key ? null : service.key)} act={act} send={send} link={link}
      nameOf={nameOf} teamName={teamName} mine={mine} />)}
    <TeamMembers data={data} busy={busy} act={act} nameOf={nameOf} link={link} />
  </section>
}

function LeadService({ service, data, open, busy, onToggle, act, send, link, nameOf, teamName, mine }) {
  const [picking, setPicking] = useState(null)
  const myTeams = data.teams.filter(team => service.teams.includes(team.id))
  const others = service.teams.filter(id => !mine.has(id)).map(id => teamName.get(id))
  const needed = myTeams.reduce((sum, team) => sum + team.positions.reduce((n, position) => n + position.needed, 0), 0)
  const filled = myTeams.reduce((sum, team) => sum + team.positions.reduce((n, position) => n + Math.min(position.needed,
    service.assignments.filter(row => row.team === team.id && row.positionId === position.id && row.status !== 'declined').length), 0), 0)
  const declined = service.assignments.filter(row => row.status === 'declined').length
  const unasked = new Set(service.assignments.filter(row => row.status === 'pending' && !row.asked).map(row => row.person)).size
  const stray = service.assignments.filter(row => !service.teams.includes(row.team))

  return <article className={`card lead__service${open ? ' lead__service--open' : ''}`}>
    <button type="button" className="lead__summary" aria-expanded={open} onClick={onToggle}>
      <span className="serving__when">{formatDay(service.date, service.timeZone)} · {formatTime(service.startsAt, service.timeZone)}</span>
      <strong>{service.title}</strong>
      <span className="muted">{service.teams.length ? service.teams.map(id => teamName.get(id)).join(', ') : 'No teams'}{service.changed ? ' · changed for this date' : ''}</span>
      {needed > 0 && <span className={filled >= needed ? 'lead__fill lead__fill--full' : 'lead__fill'}>{filled} of {needed} filled{declined ? ` · ${declined} declined` : ''}</span>}
    </button>
    {open && <div className="stack lead__details">
      <div className="lead__date-teams">
        {picking === null ? <>
          <span className="serving__actions">
            <button type="button" className="button" disabled={busy} onClick={() => setPicking(service.teams)}>Change teams for this date</button>
            {service.mayReset && <button type="button" className="button" disabled={busy}
              onClick={() => void act({ action: 'date-teams', service: service.key, teams: service.usual }, 'Back to the usual teams.')}>Back to the usual teams</button>}
          </span>
          {others.length > 0 && <p className="muted">Also serving: {others.join(', ')}</p>}
        </> : <fieldset className="lead__picker">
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

      {myTeams.map(team => <div key={team.id} className="lead__team">
        <h3>{team.name}</h3>
        {team.positions.map(position => {
          const rows = service.assignments.filter(row => row.team === team.id && row.positionId === position.id)
          const taken = new Set(rows.map(row => row.person))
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
              <span className={rows.filter(row => row.status !== 'declined').length >= position.needed ? 'lead__fill lead__fill--full' : 'lead__fill'}>
                {rows.filter(row => row.status !== 'declined').length} of {position.needed}</span></p>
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
              <option value="">{rows.length >= position.needed ? '+ Add another person…' : '+ Add someone…'}</option>
              {members.length > 0 && <optgroup label="Team members">{members.map(id => <option key={id} value={id}>{nameOf(id)}{hint(id) ? ` — ${hint(id)}` : ''}</option>)}</optgroup>}
              {everyone.length > 0 && <optgroup label="Everyone else">{everyone.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</optgroup>}
            </select>
          </div>
        })}
      </div>)}

      {stray.length > 0 && <div className="lead__team">
        <h3>Scheduled, but their team is not serving on this date</h3>
        {stray.map(row => <div key={row.id} className="lead__person">
          <span><strong>{nameOf(row.person)}</strong><small>{teamName.get(row.team)} — {row.position}</small></span>
          <button type="button" className="button" disabled={busy} onClick={() => void act({ action: 'remove', assignmentId: row.id })}>Remove</button>
        </div>)}
      </div>}

      {myTeams.length > 0 && <button type="button" className="button button--primary" disabled={busy || unasked === 0} onClick={() => void send(service)}>
        {unasked ? `Ask ${unasked} ${unasked === 1 ? 'person' : 'people'}` : 'Everyone has been asked'}</button>}
      {!data.emailEnabled && myTeams.length > 0 && <p className="muted">Email is not set up on the church server, so use Share link for each person.</p>}
    </div>}
  </article>
}

function TeamMembers({ data, busy, act, nameOf, link }) {
  if (!data.teams.length) return null
  return <details className="card lead__members">
    <summary><strong>Who is on your teams</strong></summary>
    {data.teams.map(team => <div key={team.id} className="lead__team">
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
  </details>
}
