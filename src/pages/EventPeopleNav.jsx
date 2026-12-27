import { NavLink } from 'react-router-dom'

const ORGANIZER = [['sign-ups', 'Sign-ups'], ['teams', 'Teams'], ['check-in', 'Check-in'], ['messages', 'Messages']]
const LEADER = [['my-team', 'My team'], ['check-in', 'Check-in'], ['messages', 'Messages']]

/** Between the pages about an event's people: all of them for organizers, a leader's own team otherwise. */
export default function EventPeopleNav({ id, organizer }) {
  return <nav className="segments people-nav" aria-label="People at this event">
    {(organizer ? ORGANIZER : LEADER).map(([path, label]) => <NavLink key={path} to={`/events/${encodeURIComponent(id)}/${path}`}
      className={({ isActive }) => `segments__item${isActive ? ' segments__item--on' : ''}`}>{label}</NavLink>)}
  </nav>
}
