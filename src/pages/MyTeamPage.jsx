import { useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { churchApi } from '../lib/church.js'
import { afterChanges } from '../lib/optimistic.js'
import { useOnPull } from '../lib/cache.js'
import { teamTakes } from '../lib/teams.js'
import { failureText } from '../lib/toast.js'
import EventPeopleNav, { EVERY_PAGE } from './EventPeopleNav.jsx'

// A team leader's people: only their own team, and only what the event's organizers chose to show.
// An organizer opens the same page for any team to see exactly that. Not kept on the device.

const Member = ({ member }) => <li className="member">
  <h3>{member.name}{member.age !== null && <span className="muted">, {member.age}</span>}</h3>
  <dl className="signup__answers">
    {member.details.map(item => <div key={item.id}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}
    {member.contact.name !== member.name && <div><dt>Signed up by</dt><dd>{member.contact.name}</dd></div>}
    {member.contact.phone && <div><dt>Phone</dt><dd><a href={`tel:${member.contact.phone}`}>{member.contact.phone}</a></dd></div>}
    {member.contact.email && <div><dt>Email</dt><dd><a href={`mailto:${member.contact.email}`}>{member.contact.email}</a></dd></div>}
  </dl>
</li>

export default function MyTeamPage() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const team = params.get('team')
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const load = () => afterChanges(() => churchApi(`community/events/${encodeURIComponent(id)}/my-teams${team ? `?team=${encodeURIComponent(team)}` : ''}`))
  useEffect(() => {
    let live = true
    setData(null); setError('')
    load().then(result => live && setData(result), reason => live && setError(failureText(reason)))
    return () => { live = false }
  }, [id, team])
  useOnPull(load, { setData, setError })
  const back = team ? <Link to={`/events/${id}/teams`}>← Back to teams</Link> : <Link to={`/events/${id}`}>← Back to the event</Link>
  if (error) return <section className="stack">{back}<p className="error" role="alert">{error}</p></section>
  if (!data) return <section className="stack">{back}<p className="muted">Loading…</p></section>
  return <section className="stack">
    {back}
    <h1 className="signups__title">{data.event.title}</h1>
    {data.preview ? <p className="muted signups__summary">This is what the team’s leaders see.</p> : !team && <EventPeopleNav id={id} pages={data.pages ?? EVERY_PAGE.leader} />}
    {data.teams.map(item => <section key={item.id} className="team">
      <h2>{item.name} <span className="muted">{item.members.length}</span></h2>
      <p className="muted team__about">{teamTakes(item)}{item.leaders.length > 0 && ` · Led by ${item.leaders.join(', ')}`}</p>
      {item.members.length ? <ul className="members">{item.members.map(member => <Member key={`${member.registration}:${member.person}`} member={member} />)}</ul>
        : <p className="muted">No one yet. People appear here as they sign up.</p>}
    </section>)}
  </section>
}
