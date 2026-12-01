'use client'
import { useEffect, useState } from 'react'
import { canonicalTimeZone, formatEventDate, formatEventTime, localDate, safeEventUrl, zeffyForm } from '../calendar-core/index.js'
import LocationLink from './LocationLink.jsx'
import ZeffyEmbed from './ZeffyEmbed.jsx'
import './calendar.css'

async function defaultLoad(path) {
  const response = await fetch(`/api/${path}`, { cache: 'no-store', credentials: 'same-origin' })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Could not load this event.')
  return result
}
/** The last day of a multi-day all-day event (its stored end is the midnight after it), or null. */
function lastDay(event) {
  if (!event.endsAt) return null
  const last = Date.parse(event.endsAt) - 1
  return localDate(last, event.timeZone) > localDate(event.startsAt, event.timeZone) ? new Date(last).toISOString() : null
}

/** embedForms shows a Zeffy form inside the page; otherwise (e.g. in the app) it opens on zeffy.com. */
export default function EventDetails({ eventId, date, load = defaultLoad, backHref = '/calendar', renderActions, embedForms = false }) {
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    setResult(null); setError('')
    const query = date ? `?date=${encodeURIComponent(date)}` : ''
    load(`community/calendar/events/${encodeURIComponent(eventId)}${query}`)
      .then(value => { if (active) setResult(value) })
      .catch(reason => { if (active) setError(reason.message || 'Could not load this event.') })
    return () => { active = false }
  }, [eventId, date, load])
  const event = result?.event
  return <section className="church-event" aria-label="Event details">
    <a className="church-event__back" href={backHref}>← Back to calendar</a>
    {!event && !error && <p role="status">Loading event…</p>}
    {error && <div role="alert"><h1>Event unavailable</h1><p>{error}</p><p>Church members can open Heritage Community to check their sign-in.</p></div>}
    {event && <article>
      <p className="church-event__eyebrow">{event.cancelled ? 'Cancelled' : event.recurring ? 'Recurring church event' : 'Church event'}</p>
      <h1>{event.title}</h1>
      {event.cancelled && <p className="church-event__notice" role="status">This date is cancelled.{event.note ? ` ${event.note}` : ''}</p>}
      {!event.cancelled && event.note && <p className="church-event__notice">{event.note}</p>}
      <dl>
        {event.allDay ? <>
          <div><dt>{lastDay(event) ? 'From' : 'Date'}</dt><dd>{formatEventDate(event.startsAt, event.timeZone)}</dd></div>
          {lastDay(event) && <div><dt>Until</dt><dd>{formatEventDate(lastDay(event), event.timeZone)}</dd></div>}
        </> : <>
          <div><dt>Starts</dt><dd>{formatEventTime(event.startsAt, event.timeZone)}</dd></div>
          {event.endsAt && <div><dt>Ends</dt><dd>{formatEventTime(event.endsAt, event.timeZone)}</dd></div>}
          <div><dt>Time zone</dt><dd>{(canonicalTimeZone(event.timeZone) || 'UTC').replaceAll('_', ' ')}</dd></div>
        </>}
        {(event.location || event.address) && <div><dt>Location</dt><dd><LocationLink location={event.location} address={event.address} /></dd></div>}
      </dl>
      {event.description && <p className="church-event__description">{event.description}</p>}
      {safeEventUrl(event.url) && <a className="church-event__website" href={safeEventUrl(event.url)} target="_blank" rel="noopener noreferrer">Registration or event website ↗</a>}
      {!event.cancelled && zeffyForm(event.zeffyUrl) && (embedForms ? <ZeffyEmbed link={event.zeffyUrl} />
        : <a className="church-event__website" href={zeffyForm(event.zeffyUrl).url} target="_blank" rel="noopener noreferrer">Sign up and pay on Zeffy ↗</a>)}
      {renderActions?.(event)}
    </article>}
  </section>
}
