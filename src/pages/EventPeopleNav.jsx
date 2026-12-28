import { NavLink } from 'react-router-dom'

const NAMES = { 'sign-ups': 'Sign-ups', 'my-team': 'My team', teams: 'Teams', 'check-in': 'Check-in', messages: 'Messages' }
// A church server from before these could be turned on and off has all of them.
export const EVERY_PAGE = { organizer: ['sign-ups', 'teams', 'check-in', 'messages'], leader: ['my-team', 'check-in', 'messages'] }

/** Between the pages about an event's people: the ones its organizers turned on in Form settings. */
export default function EventPeopleNav({ id, pages }) {
  if (pages.length < 2) return null
  return <nav className="segments people-nav" aria-label="People at this event">
    {pages.map(path => <NavLink key={path} to={`/events/${encodeURIComponent(id)}/${path}`} className={({ isActive }) => `segments__item${isActive ? ' segments__item--on' : ''}`}>{NAMES[path]}</NavLink>)}
  </nav>
}
