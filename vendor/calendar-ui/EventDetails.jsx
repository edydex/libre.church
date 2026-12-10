'use client'
import { useEffect, useState } from 'react'
import { canonicalTimeZone, eventAddress, formatEventDate, formatEventShort, formatEventSpan, localDate, mapLinks, safeEventUrl, timeZoneLabel, zeffyForm } from '../calendar-core/index.js'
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

const fileSize = bytes => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(bytes >= 10485760 ? 0 : 1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`

/** Files the server chose for this viewer and date; each link expires, so they are never cached here. */
function EventFiles({ files }) {
  if (!Array.isArray(files) || !files.length) return null
  return <section className="church-event__files" aria-label="Files">
    <h2>Files</h2>
    <ul>{files.map(file => <li key={file.id}>
      <a href={file.url} download rel="noopener">{file.title || file.filename}</a>
      <small>{[fileSize(Number(file.size) || 0), file.visibility === 'members' ? 'Members only' : file.visibility === 'leaders' ? 'Leaders only' : file.visibility === 'private' ? 'Private' : null].filter(Boolean).join(' · ')}</small>
    </li>)}</ul>
  </section>
}

/** embedForms shows a Zeffy form inside the page; otherwise (e.g. in the app) it opens on zeffy.com. */
/** The date, then the times; the time zone is named only for someone whose own clock differs. */
function When({ event }) {
  const span = formatEventSpan(event)
  const zone = canonicalTimeZone(event.timeZone) || 'UTC'
  const [elsewhere, setElsewhere] = useState(false)
  useEffect(() => {
    try { setElsewhere(Intl.DateTimeFormat().resolvedOptions().timeZone !== zone) } catch { /* keep it simple */ }
  }, [zone])
  return <>{span.date}<br />{span.time}{elsewhere && <small className="church-event__zone"> · {timeZoneLabel(zone)}</small>}</>
}

/** The place's name (with its address menu), its address written out, and directions in the phone's maps app. */
function Where({ event }) {
  const place = eventAddress(event)
  const address = String(event.address || '').trim()
  const showAddress = address && address.toLowerCase() !== String(event.location || '').trim().toLowerCase()
  const [apple, setApple] = useState(false)
  useEffect(() => { setApple(/iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent || '')) }, [])
  const maps = mapLinks(place)
  return <>
    {event.location ? <LocationLink location={event.location} address={event.address} /> : <span>{address}</span>}
    {event.location && showAddress && <span className="church-event__address">{address}</span>}
    {place && <a className="church-event__directions" href={apple ? maps.apple : maps.google} target="_blank" rel="noopener noreferrer">Get directions ↗</a>}
  </>
}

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
  // A page theme: the whole page sits on it, the event in a glass card; without a cover picture
  // the title stands on the theme above the card.
  const themed = Boolean(event?.theme && event?.themeImage)
  const titleOnTheme = themed && !event.coverImage
  return <section className={`church-event${themed ? ` church-event--themed church-event--${event.theme}` : ''}`} aria-label="Event details">
    {themed && <div className="church-event__theme" style={{ backgroundImage: `url("${event.themeImage}")` }} aria-hidden="true" />}
    <a className="church-event__back" href={backHref}>← Back to calendar</a>
    {!event && !error && <p role="status">Loading event…</p>}
    {error && <div role="alert"><h1>Event unavailable</h1><p>{error}</p><p>Church members can open Heritage Community to check their sign-in.</p></div>}
    {event && titleOnTheme && <header className="church-event__intro">
      {(event.cancelled || event.recurring) && <p className="church-event__eyebrow">{event.cancelled ? 'Cancelled' : 'Repeats'}</p>}
      {!event.cancelled && !event.recurring && formatEventShort(event) && <p className="church-event__chip">{formatEventShort(event)}</p>}
      <h1>{event.title}</h1>
    </header>}
    {event && <article>
      {event.coverImage && event.coverStyle !== 'above' ? <header className="church-event__hero">
        <img className="church-event__cover" src={event.coverImage} alt="" />
        <div className="church-event__hero-text">
          {(event.cancelled || event.recurring) && <p className="church-event__eyebrow">{event.cancelled ? 'Cancelled' : 'Repeats'}</p>}
          <h1>{event.title}</h1>
        </div>
      </header> : <>
        {event.coverImage && <img className="church-event__cover" src={event.coverImage} alt="" />}
        {!titleOnTheme && (event.cancelled || event.recurring) && <p className="church-event__eyebrow">{event.cancelled ? 'Cancelled' : 'Repeats'}</p>}
        {!titleOnTheme && <h1>{event.title}</h1>}
      </>}
      {event.cancelled && <p className="church-event__notice" role="status">This date is cancelled.{event.note ? ` ${event.note}` : ''}</p>}
      {!event.cancelled && event.note && <p className="church-event__notice">{event.note}</p>}
      <dl>
        {event.allDay ? <>
          <div><dt>{lastDay(event) ? 'From' : 'Date'}</dt><dd>{formatEventDate(event.startsAt, event.timeZone)}</dd></div>
          {lastDay(event) && <div><dt>Until</dt><dd>{formatEventDate(lastDay(event), event.timeZone)}</dd></div>}
        </> : <>
          <div><dt>When</dt><dd><When event={event} /></dd></div>
        </>}
        {(event.location || event.address) && <div><dt>Where</dt><dd className="church-event__where"><Where event={event} /></dd></div>}
      </dl>
      {event.description && <p className="church-event__description">{event.description}</p>}
      {!event.cancelled && <EventFiles files={event.files} />}
      {safeEventUrl(event.url) && <a className="church-event__website" href={safeEventUrl(event.url)} target="_blank" rel="noopener noreferrer">Registration or event website ↗</a>}
      {!event.cancelled && zeffyForm(event.zeffyUrl) && (embedForms ? <ZeffyEmbed link={event.zeffyUrl} />
        : <a className="church-event__website" href={zeffyForm(event.zeffyUrl).url} target="_blank" rel="noopener noreferrer">Sign up and pay on Zeffy ↗</a>)}
      {renderActions?.(event)}
    </article>}
  </section>
}
