import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { churchApi } from '../lib/church.js'
import { useOnPull } from '../lib/cache.js'
import { formatShortDay, formatTime } from '../lib/format.js'
import { afterChanges, useOptimistic, useSettle } from '../lib/optimistic.js'
import { failureText, showToast } from '../lib/toast.js'
import EventPeopleNav, { EVERY_PAGE } from './EventPeopleNav.jsx'

// Who is here today: check people in at the door, and write down who picked each one up. Several
// people can do this at once on their own phones; the list catches up every few seconds. At a day camp
// each day starts over; where people stay overnight (data.stays), they are here until they are picked up.

const REFRESH = 15_000
export const checkInState = person => !person.mark ? 'away' : person.mark.outAt ? 'gone' : 'here'

/** Someone's mark once this is done, before the church has answered. */
export function marked(mark, action, day, { pickedUpBy = null } = {}, now = new Date().toISOString()) {
  if (action === 'in') return { day, inAt: now, inBy: '', outAt: null, outBy: null, pickedUpBy: null, outDay: null }
  if (action === 'out') return { ...mark, outAt: now, pickedUpBy, outDay: day }
  return mark?.outAt ? { ...mark, outAt: null, outBy: null, pickedUpBy: null, outDay: null } : null
}

/** What the line under a name says. */
function whereNow(person, day, zone, about) {
  const { mark } = person, state = checkInState(person)
  if (state === 'away') return about
  if (state === 'gone') return `Picked up${mark.pickedUpBy ? ` by ${mark.pickedUpBy}` : ''} at ${formatTime(mark.outAt, zone)}`
  const since = mark.day && mark.day !== day ? formatShortDay(mark.day) : formatTime(mark.inAt, zone)
  return `Here since ${since}${mark.leftOn ? `, picked up ${formatShortDay(mark.leftOn)}` : ''}`
}

function Row({ person, day, zone, asksPickup, onAct, onClose }) {
  const [leaving, setLeaving] = useState(false)
  const [by, setBy] = useState('')
  const [settling, settle] = useSettle()
  const state = checkInState(person), { mark } = person
  // Checked in on an earlier day, or picked up on a later one: that is changed on its own day.
  const elsewhere = state === 'here' && Boolean(mark.leftOn), here = state === 'here' && !leaving && !elsewhere
  const canUndo = !leaving && !elsewhere && (state === 'gone' || (state === 'here' && (!mark.day || mark.day === day)))
  const act = async (action, extra) => {
    settle()
    if (leaving) { setLeaving(false); onClose() }
    // The name stays typed until the pickup is saved.
    if ((await onAct(person, action, extra)).ok) setBy('')
  }
  const about = [person.age !== null && `Age ${person.age}`, person.team].filter(Boolean).join(' · ')
  return <li className="checkin">
    <div className="checkin__row">
      <span><span className="team__name">{person.name}</span>
        <small className="muted">{whereNow(person, day, zone, about)}</small></span>
      <span className={`checkin__actions${settling ? ' is-settling' : ''}`}>
        {canUndo && <button type="button" className="export__link" aria-label={`Undo for ${person.name}`} onClick={() => act('undo')}>Undo</button>}
        {state === 'away' && <button type="button" className="button button--primary" aria-label={`Check in ${person.name}`} onClick={() => act('in')}>Check in</button>}
        {here && <button type="button" className="button" aria-label={`Pick up ${person.name}`}
          onClick={() => asksPickup ? setLeaving(true) : act('out')}>Pick up</button>}
      </span>
    </div>
    {leaving && <form className="checkin__pickup" onSubmit={event => { event.preventDefault(); void act('out', { pickedUpBy: by }) }}>
      <p>{person.pickup ? <><span className="muted">May pick up:</span> <strong>{person.pickup}</strong></> : <span className="muted">The parent did not write who may pick up.</span>}
        <br /><span className="muted">Signed up by</span> {person.parent.name}{person.parent.phone && <>, <a href={`tel:${person.parent.phone}`}>{person.parent.phone}</a></>}</p>
      <label className="field"><span>Who is picking {person.name} up?</span><input value={by} maxLength={120} autoFocus required onChange={event => setBy(event.target.value)} /></label>
      <div className="signup__actions">
        <button type="submit" className="button button--primary" disabled={!by.trim()}>Picked up</button>
        <button type="button" className="button" onClick={() => { setLeaving(false); onClose() }}>Cancel</button>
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
  // Closing the pickup form moves the rows below up, under the finger.
  const [settling, settle] = useSettle()
  const shownDay = useRef('')
  shownDay.current = data?.day ?? ''
  const path = `community/events/${encodeURIComponent(id)}/check-in`
  const load = useCallback(() => afterChanges(() => churchApi(`${path}${day ? `?day=${day}` : ''}`)), [path, day])
  const optimistic = useOptimistic({ data, keep: setData, reload: () => load().then(value => optimistic.arrived(value), () => {}) })
  useEffect(() => {
    let live = true
    load().then(result => { if (live) { optimistic.arrived(result); setError('') } }, reason => {
      if (!live) return
      // Another day that could not be opened: the one before stays.
      if (shownDay.current) { showToast(failureText(reason)); setDay(shownDay.current) } else setError(failureText(reason))
    })
    // Someone else at another door may be checking people in too. A missed refresh is made up by the next.
    const timer = setInterval(() => {
      const since = optimistic.now()
      if (!document.hidden) load().then(result => { if (live) optimistic.arrived(result, since) }, () => {})
    }, REFRESH)
    return () => { live = false; clearInterval(timer) }
  }, [load, optimistic])
  useOnPull(load, { setData: optimistic.arrived, setError })
  const shown = useMemo(() => {
    const words = search.trim().toLowerCase()
    return (data?.people ?? []).filter(person => !words || [person.name, person.parent.name, person.team].some(value => value?.toLowerCase().includes(words)))
  }, [data, search])
  const act = (person, action, extra = {}) => {
    const { day: on } = data
    // Only on the day it was done: the list may show another one by the time the church answers.
    const put = next => value => value.day !== on ? value
      : { ...value, people: value.people.map(item => item.registration === person.registration && item.person === person.person ? { ...item, mark: next(item.mark) } : item) }
    return optimistic(put(mark => marked(mark, action, on, extra)), signal => churchApi(path, { method: 'POST', signal,
      body: { registration: person.registration, person: person.person, day: on, action, ...extra } }).then(({ mark }) => put(() => mark)), { lane: `${person.registration}:${person.person}`,
      failed: { in: `Checking in ${person.name} didn’t go through`, out: `Picking up ${person.name} didn’t go through`, undo: `Undo for ${person.name} didn’t go through` }[action] })
  }
  const back = <Link to={`/events/${id}`}>← Back to the event</Link>
  if (error && !data) return <section className="stack">{back}<p className="error" role="alert">{error}</p></section>
  if (!data) return <section className="stack">{back}<p className="muted">Loading…</p></section>
  const count = state => data.people.filter(person => checkInState(person) === state).length
  const opening = Boolean(day) && day !== data.day
  return <section className="stack">
    {back}
    <h1 className="signups__title">{data.event.title}</h1>
    <EventPeopleNav id={id} pages={data.pages ?? EVERY_PAGE[data.all ? 'organizer' : 'leader']} />
    {error && <p className="error" role="alert">{error}</p>}
    <div className="checkin__top">
      {data.days.length > 1 ? <label><span className="sr-only">Day</span>
        <select value={day || data.day} onChange={event => setDay(event.target.value)}>{data.days.map(item => <option key={item} value={item}>{formatShortDay(item)}</option>)}</select></label>
        : <strong>{formatShortDay(data.day)}</strong>}
      <p className="muted signups__summary" role="status">{opening ? 'Loading…' : <>{count('here')} here · {count('away')} not here{count('gone') > 0 && ` · ${count('gone')} picked up`}</>}</p>
    </div>
    {data.days.length > 1 && data.stays !== undefined && <p className="muted editor__hint">{data.stays ? 'Once checked in, people stay checked in until they are picked up.' : 'Everyone is checked in again each day.'}
      {data.canBuild && <> <Link to={`/events/${encodeURIComponent(id)}/form/settings`}>Change</Link></>}</p>}
    {data.people.length > 8 && <label className="field"><span className="sr-only">Find someone</span>
      <input type="search" placeholder="Find by child, parent or team" value={search} onChange={event => setSearch(event.target.value)} /></label>}
    {opening ? null : shown.length ? <ul className={`team__people checkins${settling ? ' is-settling' : ''}`}>{shown.map(person => <Row key={`${data.day}:${person.registration}:${person.person}`} person={person} day={data.day} zone={data.event.timeZone} asksPickup={data.asksPickup} onAct={act} onClose={settle} />)}</ul>
      : <p className="muted">{search ? 'No one matches.' : 'No one has signed up yet.'}</p>}
  </section>
}
