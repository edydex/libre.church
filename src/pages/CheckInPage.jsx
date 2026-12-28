import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { churchApi } from '../lib/church.js'
import { useOnPull } from '../lib/cache.js'
import { formatShortDay, formatTime } from '../lib/format.js'
import { failureText, showToast } from '../lib/toast.js'
import EventPeopleNav, { EVERY_PAGE } from './EventPeopleNav.jsx'

// Who is here today: check people in at the door, and write down who picked each one up. Several
// people can do this at once on their own phones; the list catches up every few seconds.

const REFRESH = 15_000
export const checkInState = person => !person.mark ? 'away' : person.mark.outAt ? 'gone' : 'here'

function Row({ person, zone, asksPickup, onAct }) {
  const [leaving, setLeaving] = useState(false)
  const [by, setBy] = useState('')
  const [busy, setBusy] = useState(false)
  const state = checkInState(person)
  const act = async (action, extra) => {
    setBusy(true)
    if (await onAct(person, action, extra)) { setLeaving(false); setBy('') }
    setBusy(false)
  }
  const about = [person.age !== null && `Age ${person.age}`, person.team].filter(Boolean).join(' · ')
  return <li className="checkin">
    <div className="checkin__row">
      <span><span className="team__name">{person.name}</span>
        <small className="muted">{state === 'away' ? about : state === 'here' ? `Here since ${formatTime(person.mark.inAt, zone)}`
          : `Picked up${person.mark.pickedUpBy ? ` by ${person.mark.pickedUpBy}` : ''} at ${formatTime(person.mark.outAt, zone)}`}</small></span>
      <span className="checkin__actions">
        {state !== 'away' && !leaving && <button type="button" className="export__link" disabled={busy} aria-label={`Undo for ${person.name}`} onClick={() => act('undo')}>Undo</button>}
        {state === 'away' && <button type="button" className="button button--primary" disabled={busy} aria-label={`Check in ${person.name}`} onClick={() => act('in')}>Check in</button>}
        {state === 'here' && !leaving && <button type="button" className="button" disabled={busy} aria-label={`Pick up ${person.name}`}
          onClick={() => asksPickup ? setLeaving(true) : act('out')}>Pick up</button>}
      </span>
    </div>
    {leaving && <form className="checkin__pickup" onSubmit={event => { event.preventDefault(); void act('out', { pickedUpBy: by }) }}>
      <p>{person.pickup ? <><span className="muted">May pick up:</span> <strong>{person.pickup}</strong></> : <span className="muted">The parent did not write who may pick up.</span>}
        <br /><span className="muted">Signed up by</span> {person.parent.name}{person.parent.phone && <>, <a href={`tel:${person.parent.phone}`}>{person.parent.phone}</a></>}</p>
      <label className="field"><span>Who is picking {person.name} up?</span><input value={by} maxLength={120} autoFocus required onChange={event => setBy(event.target.value)} /></label>
      <div className="signup__actions">
        <button type="submit" className="button button--primary" disabled={busy || !by.trim()}>Picked up</button>
        <button type="button" className="button" disabled={busy} onClick={() => setLeaving(false)}>Cancel</button>
      </div>
    </form>}
  </li>
}

export default function CheckInPage() {
  const { id } = useParams()
  const [day, setDay] = useState('')
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const path = `community/events/${encodeURIComponent(id)}/check-in`
  const load = useCallback(() => churchApi(`${path}${day ? `?day=${day}` : ''}`), [path, day])
  useEffect(() => {
    let live = true
    load().then(result => { if (live) { setData(result); setError('') } }, reason => live && setError(failureText(reason)))
    // Someone else at another door may be checking people in too. A missed refresh is made up by the next.
    const timer = setInterval(() => { if (!document.hidden) load().then(result => live && setData(result), () => {}) }, REFRESH)
    return () => { live = false; clearInterval(timer) }
  }, [load])
  useOnPull(load, { setData, setError })
  const shown = useMemo(() => {
    const words = search.trim().toLowerCase()
    return (data?.people ?? []).filter(person => !words || [person.name, person.parent.name, person.team].some(value => value?.toLowerCase().includes(words)))
  }, [data, search])
  const act = async (person, action, extra = {}) => {
    try {
      const { mark } = await churchApi(path, { method: 'POST', body: { registration: person.registration, person: person.person, day: data.day, action, ...extra } })
      setData(current => ({ ...current, people: current.people.map(item => item.registration === person.registration && item.person === person.person ? { ...item, mark } : item) }))
      return true
    } catch (reason) { showToast(failureText(reason)); return false }
  }
  const back = <Link to={`/events/${id}`}>← Back to the event</Link>
  if (error && !data) return <section className="stack">{back}<p className="error" role="alert">{error}</p></section>
  if (!data) return <section className="stack">{back}<p className="muted">Loading…</p></section>
  const count = state => data.people.filter(person => checkInState(person) === state).length
  return <section className="stack">
    {back}
    <h1 className="signups__title">{data.event.title}</h1>
    <EventPeopleNav id={id} pages={data.pages ?? EVERY_PAGE[data.all ? 'organizer' : 'leader']} />
    {error && <p className="error" role="alert">{error}</p>}
    <div className="checkin__top">
      {data.days.length > 1 ? <label><span className="sr-only">Day</span>
        <select value={data.day} onChange={event => setDay(event.target.value)}>{data.days.map(item => <option key={item} value={item}>{formatShortDay(item)}</option>)}</select></label>
        : <strong>{formatShortDay(data.day)}</strong>}
      <p className="muted signups__summary" role="status">{count('here')} here · {count('away')} not here{count('gone') > 0 && ` · ${count('gone')} picked up`}</p>
    </div>
    {data.people.length > 8 && <label className="field"><span className="sr-only">Find someone</span>
      <input type="search" placeholder="Find by child, parent or team" value={search} onChange={event => setSearch(event.target.value)} /></label>}
    {shown.length ? <ul className="team__people checkins">{shown.map(person => <Row key={`${data.day}:${person.registration}:${person.person}`} person={person} zone={data.event.timeZone} asksPickup={data.asksPickup} onAct={act} />)}</ul>
      : <p className="muted">{search ? 'No one matches.' : 'No one has signed up yet.'}</p>}
  </section>
}
