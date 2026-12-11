'use client'
import { useEffect, useRef, useState } from 'react'
import CalendarGrid from './CalendarGrid.jsx'
import LocationLink from './LocationLink.jsx'
import { localDate, monthDays, eventPagePath, formatEventTime, eventIncludesDate, listedAsRecurring } from '../calendar-core/index.js'

async function defaultLoad(path) {
  const response = await fetch(`/api/${path}`, { cache: 'no-store', credentials: 'same-origin' })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Could not load the calendar.')
  return result
}
export default function CalendarBrowser({ load = defaultLoad, eventHref = eventPagePath, showTimes = false, actions = null }) {
  const [month, setMonth] = useState(() => localDate(Date.now()).slice(0, 7))
  const [result, setResult] = useState({ events: [], timeZone: 'UTC' })
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState(null)
  const [filters, setFilters] = useState({ events: true, recurring: true })
  // Only a failed load offers a retry (failures are never cached); a page reload refreshes everything else.
  const [attempt, setAttempt] = useState(0)
  // Months already loaded stay in memory until the page reloads, so paging back and forth is instant.
  const cache = useRef({ load: null, months: new Map() })
  useEffect(() => {
    if (cache.current.load !== load) cache.current = { load, months: new Map() }
    const months = cache.current.months
    setError(''); setSelected(null)
    if (months.has(month)) { setResult(months.get(month)); setBusy(false); return undefined }
    let active = true
    setBusy(true); setResult(value => ({ ...value, events: [] }))
    const days = monthDays(month)
    load(`community/calendar?from=${days[0]}&to=${days.at(-1)}`)
      .then(value => { months.set(month, value); if (active) setResult(value) })
      .catch(reason => { if (active) setError(reason.message || 'Could not load the calendar.') })
      .finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [month, load, attempt])
  const events = selected ? result.events.filter(event => (listedAsRecurring(event) ? filters.recurring : filters.events)).filter(event => event.instanceId === selected || eventIncludesDate(event, selected, result.timeZone)) : []
  return <div className="church-calendar-browser">
    {/* On a phone the month row is full, so the page's buttons sit beside the title instead. */}
    <div className="church-calendar__toolbar"><h2>Calendar</h2>{actions && <div className="church-calendar__actions church-calendar__actions--title">{actions}</div>}</div>
    <CalendarGrid month={month} onMonthChange={setMonth} events={result.events} timeZone={result.timeZone} busy={busy} showEmpty={!error} onFilterChange={setFilters} selectedDate={selected} onDateSelect={setSelected} eventHref={eventHref} showTimes={showTimes} actions={actions} />
    {error && <p role="alert">{error} <button type="button" onClick={() => setAttempt(value => value + 1)}>Try again</button></p>}
    {!busy && !error && !result.authenticated && <p className="church-calendar__empty">Public events are shown. Church members can sign in through Heritage to see member events.</p>}
    {selected && <div className="church-calendar__details" aria-live="polite">
      {!events.length && <p>No events on this date.</p>}
      {events.map(event => <article key={event.instanceId}>
        <h3><a href={eventHref(event)}>{event.title} →</a></h3>
        <p>{formatEventTime(event.startsAt, event.timeZone)}</p>
        {(event.location || event.address) && <p><LocationLink location={event.location} address={event.address} /></p>}
      </article>)}
    </div>}
  </div>
}
