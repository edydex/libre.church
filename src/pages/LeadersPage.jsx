import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { clearCache, useOnPull } from '../lib/cache.js'
import { churchApi } from '../lib/church.js'
import { afterChanges, useOptimistic } from '../lib/optimistic.js'
import { teamTakes } from '../lib/teams.js'
import { failureText } from '../lib/toast.js'
import { EVERY_PAGE } from './EventPeopleNav.jsx'

// Who runs an event: its organizers, and the leaders of its teams. Each choice shows at once and is
// saved by itself; one that does not go through is undone, with a message.
// The teams themselves (whom each takes, and what leaders see) are set up on the Teams page.

const ROLES = [['organizer', 'Organizer'], ['signups', 'Sign-ups only']]

function AddPerson({ label, hidden = false, people, chosen, onAdd }) {
  const others = people.filter(person => !chosen.some(item => Number(item.id) === Number(person.id)))
  if (!others.length) return null
  return <label className="field leaders__add"><span className={hidden ? 'sr-only' : undefined}>{label}</span>
    <select value="" onChange={event => { const person = others.find(item => String(item.id) === event.target.value); if (person) onAdd(person) }}>
      <option value="">{hidden ? 'Add a leader…' : 'Choose a person…'}</option>
      {others.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
    </select></label>
}

/** What leading a team opens, with the pages this event uses. */
const leadersDo = pages => {
  const more = [pages.includes('check-in') && 'check them in and out', pages.includes('messages') && 'write to their families'].filter(Boolean)
  return `Each leader sees only the people in their own team${more.length ? `, and can ${more.join(' and ')}` : ''}. They find it under “My team” on the event page.`
}

function TeamLeaders({ id, view, teams, people, lead }) {
  const page = `/events/${encodeURIComponent(id)}`, pages = view.pages ?? EVERY_PAGE.organizer
  if (!pages.length) return <>
    <p>Leaders are chosen for teams, and teams are made from the people who sign up. This event has no sign-ups yet.</p>
    {view.can.edit && <div><Link className="button" to={`${page}/form`}>{view.form ? 'Open the sign-up form' : 'Add a sign-up form'}</Link></div>}
  </>
  if (!pages.includes('teams')) return <>
    <p>Leaders are chosen for teams, and this event does not use teams.</p>
    {view.can.edit && <div><Link className="button" to={`${page}/form${view.form?.enabled ? '/settings' : ''}`}>Turn on Teams in Form settings</Link></div>}
  </>
  if (!teams?.teams.length) return <>
    <p>This event has no teams yet. Make them first, then choose who leads each one.</p>
    <div><Link className="button" to={`${page}/teams`}>Set up teams</Link></div>
  </>
  return <>
    <p className="muted editor__hint">{leadersDo(pages)}</p>
    {teams.teams.map(team => <section key={team.id} className="leaders__team" aria-label={team.name}>
      <div className="team__head"><h3>{team.name}</h3><Link to={`${page}/my-team?team=${team.id}`}>What leaders see</Link></div>
      <p className="muted team__about">{teamTakes(team)} · {team.members.length} {team.members.length === 1 ? 'person' : 'people'}{team.leaders.length === 0 && ' · No leader yet'}</p>
      {team.leaders.length > 0 && <ul className="editor__people editor__people--plain">{team.leaders.map(person => <li key={person.id}><span>{person.name}</span>
        <button type="button" className="button editor__remove" aria-label={`Remove ${person.name} as a leader of ${team.name}`}
          onClick={() => window.confirm(`Remove ${person.name} as a leader of ${team.name}?`) && lead(team, person, false)}>Remove</button></li>)}</ul>}
      <AddPerson hidden label={`Add a leader to ${team.name}`} people={people} chosen={team.leaders} onAdd={person => lead(team, person, true)} />
    </section>)}
    <div><Link className="button" to={`${page}/teams`}>Open Teams</Link></div>
  </>
}

export default function LeadersPage() {
  const { id } = useParams()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(0)
  const [saved, setSaved] = useState(false)
  const path = `community/manage/events/${encodeURIComponent(id)}`
  const load = useCallback(() => afterChanges(async () => {
    const view = await churchApi(path), chooses = view.can.organizers
    const [people, teams] = await Promise.all([
      chooses ? churchApi('community/manage/people').then(result => result.people) : [],
      chooses && (view.pages ?? EVERY_PAGE.organizer).includes('teams') ? churchApi(`${path}/teams`) : null])
    return { view, people, teams }
  }), [path])
  useEffect(() => {
    let live = true
    load().then(result => live && setData(result), reason => live && setError(failureText(reason)))
    return () => { live = false }
  }, [load])
  const optimistic = useOptimistic({ data, keep: setData, reload: () => load().then(value => optimistic.arrived(value), () => {}) })
  useOnPull(load, { setData: optimistic.arrived, setError })

  const save = async (change, send, failed) => {
    setSending(count => count + 1); setSaved(false)
    const { ok } = await optimistic(change, send, { lane: 'leaders', failed })
    // The event page's buttons follow what each person may do.
    if (ok) clearCache()
    setSaved(ok); setSending(count => count - 1)
  }
  // Each change is sent as a change to the list as the church has it now, so two people choosing at once do not undo each other.
  const organize = (change, failed) => save(value => ({ ...value, view: { ...value.view, organizers: change(value.view.organizers) } }), async signal => {
    const { organizers } = await churchApi(path, { signal })
    const view = await churchApi(path, { method: 'PATCH', signal, body: { organizers: change(organizers).map(row => ({ person: row.id, role: row.role })) } })
    return value => ({ ...value, view })
  }, failed)
  const lead = (team, person, add) => {
    const id = Number(person.id), change = leaders => [...leaders.filter(item => Number(item.id) !== id), ...(add ? [person] : [])]
    const all = list => list.map(item => item.id === team.id ? { ...item, leaders: change(item.leaders) } : item)
    return save(value => ({ ...value, teams: { ...value.teams, teams: all(value.teams.teams) } }), async signal => {
      const now = await churchApi(`${path}/teams`, { signal })
      const teams = all(now.teams).map(({ members: _members, leaders, ...item }) => ({ ...item, leaders: leaders.map(leader => Number(leader.id)) }))
      const result = await churchApi(`${path}/teams`, { method: 'PUT', signal, body: { settings: now.settings, teams } })
      return value => ({ ...value, teams: result })
    }, `${add ? 'Adding' : 'Removing'} ${person.name} as a leader of ${team.name} didn’t go through`)
  }

  const back = <Link to={`/events/${id}`}>← Back to the event</Link>
  if (error) return <section className="stack">{back}<p className="error" role="alert">{error}</p></section>
  if (!data) return <section className="stack">{back}<p className="muted">Loading…</p></section>
  const { view, people, teams } = data, { organizers } = view, chooses = view.can.organizers
  const others = row => list => list.filter(item => item.id !== row.id)
  return <section className="stack editor">
    {back}
    <div><h1 className="signups__title">Leaders</h1><p className="muted signups__summary">{view.event.title} <span role="status">{sending ? '· Saving…' : saved ? '· Saved' : ''}</span></p></div>
    <fieldset className="editor__group">
      <legend>Organizers</legend>
      <p className="muted editor__hint">Organizers change this event, see its sign-ups and choose its leaders. “Sign-ups only” see and manage the sign-ups. Administrators can always do all of this.</p>
      {organizers.length === 0 && <p>No organizers yet.</p>}
      {organizers.length > 0 && <ul className={`editor__people${chooses ? '' : ' editor__people--plain'}`}>
        {organizers.map(row => <li key={row.id}>
          <span>{row.name}</span>
          {chooses ? <>
            <select aria-label={`What ${row.name} can do`} value={row.role} onChange={event => { const role = event.target.value; void organize(list => list.map(item => item.id === row.id ? { ...item, role } : item), `Changing what ${row.name} can do didn’t go through`) }}>
              {ROLES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
            <button type="button" className="button editor__remove" aria-label={`Remove ${row.name}`}
              onClick={() => window.confirm(`Remove ${row.name} from this event’s organizers?`) && organize(others(row), `Removing ${row.name} didn’t go through`)}>Remove</button>
          </> : <span className="muted">{ROLES.find(([value]) => value === row.role)?.[1]}</span>}
        </li>)}
      </ul>}
      {chooses ? <AddPerson label="Add an organizer" people={people} chosen={organizers} onAdd={person => organize(list => [...others(person)(list), { id: person.id, name: person.name, role: 'organizer' }], `Adding ${person.name} didn’t go through`)} />
        : <p className="muted editor__hint">Administrators, people with “All sign-ups” and this event’s organizers choose them.</p>}
    </fieldset>
    {chooses && view.event.recurrence === 'none' && <fieldset className="editor__group">
      <legend>Team leaders</legend>
      <TeamLeaders id={id} view={view} teams={teams} people={people} lead={lead} />
    </fieldset>}
    {chooses && <p className="muted editor__hint">Only people who have joined your church in the app are listed.</p>}
  </section>
}
