import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { churchApi } from '../lib/church.js'
import { useCached, useOnReturn } from '../lib/cache.js'
import { useOptimistic } from '../lib/optimistic.js'
import { initialsOf } from '../lib/profile.js'
import Avatar from '../components/Avatar.jsx'
import InviteForm, { inviteMessage } from '../components/InviteForm.jsx'
import StatusMark from '../components/StatusMark.jsx'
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

let saving = 0
const FAILED = { assign: 'Couldn’t schedule them', remove: 'Couldn’t remove them', answer: 'Couldn’t change the answer',
  'date-teams': 'Couldn’t change the teams for this date', members: 'Couldn’t change the team' }

/** A leader's change, as it will look once the church has it, so it can show at once. */
export function applyLead(data, body) {
  const services = data.services.map(service => {
    switch (body.action) {
      case 'assign': {
        if (service.key !== body.service) return service
        const position = data.teams.find(team => team.id === body.teamId)?.positions.find(item => item.id === body.positionId)
        return { ...service, assignments: [...service.assignments, { id: `saving-${++saving}`, team: body.teamId, positionId: body.positionId,
          position: position?.name || '', person: body.personId, status: 'pending', asked: false, saving: true }] }
      }
      case 'remove': return { ...service, assignments: service.assignments.filter(row => row.id !== body.assignmentId) }
      case 'answer': return { ...service, assignments: service.assignments.map(row => (row.id === body.assignmentId ? { ...row, status: body.status } : row)) }
      case 'date-teams': {
        if (service.key !== body.service) return service
        const usual = body.teams.length === service.usual.length && body.teams.every(id => service.usual.includes(id))
        return { ...service, teams: body.teams, changed: !usual, mayReset: !usual }
      }
      default: return service
    }
  })
  const teams = body.action === 'members' ? data.teams.map(team => (team.id === body.teamId ? { ...team, members: body.members } : team)) : data.teams
  return { ...data, services, teams }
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
  const optimistic = useOptimistic(saved)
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
    // Scheduling changes show at once; one the church refuses is undone, with a message at the top.
    act: async (body, done) => {
      setMessage(null)
      const outcome = await optimistic(data => applyLead(data, body), signal => churchApi(LEAD_PATH, { method: 'POST', body, signal }), { failed: FAILED[body.action] })
      if (outcome.ok && done) setMessage({ kind: 'ok', text: done })
      return outcome
    },
    reload: () => saved.reload(),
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
  return <div className="stack lead" onTouchStart={swipeStart} onTouchEnd={swipeEnd}>
    <header className="service__head">
      <button type="button" className="lead__arrow" aria-label="Previous service date" disabled={index === 0} onClick={() => go(-1)}>‹</button>
      <label className="service__title lead__pick">
        <span className="service__when">{formatDay(service.date, service.timeZone)} · {formatTime(service.startsAt, service.timeZone)}</span>
        <strong className="lead__title">{service.title}</strong>
        <small className="muted">Date {index + 1} of {services.length} · tap to choose</small>
        <select aria-label="Choose a service date" value={service.key} onChange={event => setKey(event.target.value)}>
          {services.map(item => <option key={item.key} value={item.key}>{formatShortDay(item.date, item.timeZone)} · {item.title}</option>)}
        </select>
      </label>
      <button type="button" className="lead__arrow" aria-label="Next service date" disabled={index === services.length - 1} onClick={() => go(1)}>›</button>
    </header>
    <LeadMessage lead={lead} />
    <Link className="link-button lead__plan" to={`/serving/${encodeURIComponent(service.key)}`}>Order of service and all teams ›</Link>
    <ServiceDetails key={service.key} service={service} lead={lead} />
  </div>
}

const ANSWERS = [['accepted', 'Accepted'], ['pending', 'Waiting'], ['declined', 'Declined']]

/** Someone scheduled: their picture or initials, name and answer; tap for answer, link and remove. */
function PersonRow({ name, row, lead, service, onRemove }) {
  const [open, setOpen] = useState(false)
  const { act, link } = lead
  // A row the church has not saved yet has nothing to change for a moment.
  const busy = lead.busy || Boolean(row.saving)
  return <div className={`team__entry${open ? ' team__entry--open' : ''}`}>
    <button type="button" className="team__person team__person--button" aria-expanded={open} onClick={() => setOpen(!open)}>
      <Avatar name={name} initials={initialsOf(name)} size={36} />
      <span className="team__name">{name}<small className="muted">{statusOf(row)}{row.note ? ` · “${row.note}”` : ''}</small></span>
      <StatusMark status={row.status} />
    </button>
    {open && <div className="team__actions">
      <div className="segments segments--small" role="radiogroup" aria-label={`Answer for ${name}`}>
        {ANSWERS.map(([value, label]) => <button key={value} type="button" role="radio" aria-checked={row.status === value} disabled={busy}
          className={row.status === value ? 'segments__item segments__item--on' : 'segments__item'}
          onClick={() => row.status !== value && void act({ action: 'answer', assignmentId: row.id, status: value })}>{label}</button>)}
      </div>
      <span className="team__buttons">
        <button type="button" className="link-button" disabled={busy} onClick={() => void link(row.person, service, name)}>Share link</button>
        <button type="button" className="link-button team__remove" disabled={busy} onClick={onRemove}>Remove</button>
      </span>
    </div>}
  </div>
}

/** "+ Add someone": a quiet row that opens the phone's own list of people. */
function AddRow({ label, children, onPick, busy }) {
  return <label className="team__add">
    <span>+ {label}</span>
    <select value="" disabled={busy} aria-label={label} onChange={event => onPick(event.target.value)}>
      <option value="">{label}…</option>
      {children}
    </select>
  </label>
}

function ServiceDetails({ service, lead }) {
  const { data, busy, act, send, teamName, mine } = lead
  const nameOf = id => lead.nameOf(id)
  const [picking, setPicking] = useState(null)
  const myTeams = data.teams.filter(team => service.teams.includes(team.id))
  const others = service.teams.filter(id => !mine.has(id)).map(id => teamName.get(id))
  const needed = myTeams.reduce((sum, team) => sum + team.positions.reduce((n, position) => n + position.needed, 0), 0)
  const filled = myTeams.reduce((sum, team) => sum + team.positions.reduce((n, position) => n + Math.min(position.needed,
    service.assignments.filter(row => row.team === team.id && row.positionId === position.id && row.status !== 'declined').length), 0), 0)
  const unasked = new Set(service.assignments.filter(row => row.status === 'pending' && !row.asked).map(row => row.person)).size
  const stray = service.assignments.filter(row => !service.teams.includes(row.team))
  const remove = (row, from) => { if (!row.asked || window.confirm(`Remove ${nameOf(row.person)} from ${from}? They were already asked, so let them know.`)) void act({ action: 'remove', assignmentId: row.id }) }

  return <div className="stack">
    <div className="lead__overview">
      <span><strong>{service.teams.length ? service.teams.map(id => teamName.get(id)).join(', ') : 'No teams on this date'}</strong>
        {service.changed && <span className="muted"> · changed for this date</span>}</span>
      {needed > 0 && <span className={filled >= needed ? 'lead__fill lead__fill--full' : 'lead__fill'}>{filled} of {needed} filled</span>}
      {picking === null && <span className="team__buttons">
        <button type="button" className="link-button" disabled={busy} onClick={() => setPicking(service.teams)}>Change teams</button>
        {service.mayReset && <button type="button" className="link-button" disabled={busy}
          onClick={() => void act({ action: 'date-teams', service: service.key, teams: service.usual })}>Back to usual</button>}
      </span>}
    </div>
    {picking !== null && <fieldset className="card lead__picker">
      <legend>Your teams on this date</legend>
      {data.teams.map(team => <label key={team.id}>
        <input type="checkbox" checked={picking.includes(team.id)} disabled={busy}
          onChange={event => setPicking(event.target.checked ? [...picking, team.id] : picking.filter(id => id !== team.id))} />
        {team.name}{service.usual.includes(team.id) ? ' (usual)' : ''}
      </label>)}
      {others.length > 0 && <p className="muted">Other teams stay as they are: {others.join(', ')}</p>}
      <span className="serving__actions">
        <button type="button" className="button button--primary" disabled={busy}
          onClick={() => { setPicking(null); void act({ action: 'date-teams', service: service.key, teams: [...service.teams.filter(id => !mine.has(id)), ...picking] }) }}>Save</button>
        <button type="button" className="button" disabled={busy} onClick={() => setPicking(null)}>Cancel</button>
      </span>
    </fieldset>}

    {myTeams.map(team => {
      const rows = service.assignments.filter(row => row.team === team.id)
      const count = status => rows.filter(row => row.status === status).length
      return <div key={team.id} className="card team">
        <div className="team__head"><h2>{team.name}</h2>
          <span className="team__counts"><StatusMark status="accepted" />{count('accepted')} <StatusMark status="pending" />{count('pending')} <StatusMark status="declined" />{count('declined')}</span>
        </div>
        {team.positions.map(position => {
          const here = rows.filter(row => row.positionId === position.id)
          const taken = new Set(here.map(row => row.person))
          const filledHere = here.filter(row => row.status !== 'declined').length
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
          return <div key={position.id} className="team__position">
            <p className="team__position-name">{position.name}
              <span className={filledHere >= position.needed ? 'lead__fill lead__fill--full' : 'lead__fill'}>{filledHere} of {position.needed}</span></p>
            {here.map(row => <PersonRow key={row.id} name={nameOf(row.person)} row={row} lead={lead} service={service} onRemove={() => remove(row, position.name)} />)}
            <AddRow label={filledHere >= position.needed ? 'Add another person' : 'Add someone'} busy={busy} onPick={assign}>
              {members.length > 0 && <optgroup label="Team members">{members.map(id => <option key={id} value={id}>{nameOf(id)}{hint(id) ? ` — ${hint(id)}` : ''}</option>)}</optgroup>}
              {everyone.length > 0 && <optgroup label="Everyone else">{everyone.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</optgroup>}
            </AddRow>
          </div>
        })}
      </div>
    })}

    {stray.length > 0 && <div className="card team">
      <div className="team__head"><h2>Their team isn’t serving this date</h2></div>
      {stray.map(row => <PersonRow key={row.id} name={`${nameOf(row.person)} · ${teamName.get(row.team)} — ${row.position}`} row={row} lead={lead} service={service}
        onRemove={() => remove(row, row.position)} />)}
    </div>}

    {others.length > 0 && <p className="muted">Also serving: {others.join(', ')}</p>}
    {myTeams.length > 0 && <button type="button" className="button button--primary" disabled={busy || unasked === 0} onClick={() => void send(service)}>
      {unasked ? `Ask ${unasked} ${unasked === 1 ? 'person' : 'people'}` : 'Everyone has been asked'}</button>}
    {!data.emailEnabled && myTeams.length > 0 && <p className="muted">Email is not set up on the church server, so use Share link for each person.</p>}
  </div>
}

/** Someone on a team: tap for their link, or to take them off the team. */
function MemberRow({ name, onShare, onRemove, busy }) {
  const [open, setOpen] = useState(false)
  return <div className={`team__entry${open ? ' team__entry--open' : ''}`}>
    <button type="button" className="team__person team__person--button" aria-expanded={open} onClick={() => setOpen(!open)}>
      <Avatar name={name} initials={initialsOf(name)} size={36} /><span className="team__name">{name}</span><span className="slot__chevron team__more" aria-hidden="true">⋯</span>
    </button>
    {open && <div className="team__actions"><span className="team__buttons">
      <button type="button" className="link-button" disabled={busy} onClick={onShare}>Share link</button>
      <button type="button" className="link-button team__remove" disabled={busy} onClick={onRemove}>Take off the team</button>
    </span></div>}
  </div>
}

/** Who is on each of the teams this person leads. */
export function LeadMembers({ lead }) {
  const { data, busy, act, link } = lead
  const nameOf = id => lead.nameOf(id)
  // One invitation form at a time, and what came of the last one, shown on that team's card.
  const [inviting, setInviting] = useState(null)
  const [notice, setNotice] = useState(null)
  if (!data.teams.length) return <p className="card muted">You don’t lead a team yet.</p>
  return <div className="stack lead">
    <LeadMessage lead={lead} />
    {data.teams.map(team => <div key={team.id} className="card team">
      <div className="team__head"><h2>{team.name}</h2><span className="muted">{team.members.length} {team.members.length === 1 ? 'person' : 'people'}</span></div>
      {team.members.length === 0 && <p className="muted team__empty">Nobody yet.</p>}
      {[...team.members].sort((a, b) => nameOf(a).localeCompare(nameOf(b))).map(id => <MemberRow key={id} name={nameOf(id)} busy={busy}
        onShare={() => void link(id, null, nameOf(id))}
        onRemove={() => window.confirm(`Take ${nameOf(id)} off ${team.name}?`) && void act({ action: 'members', teamId: team.id, members: team.members.filter(member => member !== id) }, `${nameOf(id)} is off ${team.name}.`)} />)}
      <AddRow label="Add someone to the team" busy={busy}
        onPick={value => { const id = Number(value); if (id) void act({ action: 'members', teamId: team.id, members: [...team.members, id] }, `${nameOf(id)} added to ${team.name}.`) }}>
        {data.people.filter(person => !team.members.includes(person.id)).map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
      </AddRow>
      {/* Older church servers don't say; then the button shows and the church decides. */}
      {inviting === team.id
        ? <InviteForm team={team} onCancel={() => setInviting(null)}
          onDone={result => { setInviting(null); setNotice({ team: team.id, text: inviteMessage(result) }); void lead.reload() }} />
        : team.mayInvite !== false && <button type="button" className="team__add team__invite" disabled={busy} onClick={() => { setInviting(team.id); setNotice(null) }}>+ Invite someone new</button>}
      {notice?.team === team.id && <p className="muted team__notice" role="status">{notice.text}</p>}
    </div>)}
  </div>
}
