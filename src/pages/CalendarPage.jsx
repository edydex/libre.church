import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import CalendarBrowser from '../../vendor/calendar-ui/CalendarBrowser.jsx'
import EventDetails from '../../vendor/calendar-ui/EventDetails.jsx'
import RegistrationForm from '../../vendor/calendar-ui/RegistrationForm.jsx'
import { monthDays } from '../../vendor/calendar-core/index.js'
import { churchApi, currentSession } from '../lib/church.js'
import { cacheKey, cached, onPullRefresh, peek, refresh, subscribe, useOnReturn } from '../lib/cache.js'
import { useChurchState } from '../ChurchContext.jsx'

const FRESH_FOR = 2 * 60_000
const monthPath = month => { const days = monthDays(month); return `community/calendar?from=${days[0]}&to=${days.at(-1)}` }

/** The months either side of a month's calendar request ("YYYY-MM"), so they can load ahead. */
export function neighbourMonths(path) {
  const match = /^community\/calendar\?from=(\d{4}-\d{2}-\d{2})&to=/.exec(path)
  if (!match) return []
  // A month's grid starts at most six days before the 1st, so a week in is always inside the month.
  const inside = new Date(`${match[1]}T00:00:00Z`)
  inside.setUTCDate(inside.getUTCDate() + 7)
  return [-1, 1].map(step => new Date(Date.UTC(inside.getUTCFullYear(), inside.getUTCMonth() + step, 1)).toISOString().slice(0, 7))
}

/** Signed in, members-only events show too; if the session has ended, public events still do.
    Saved copies show at once; a newer copy, when it differs, replaces them. */
function useCalendarLoad() {
  const { session, refresh: refreshChurch } = useChurchState()
  const [generation, setGeneration] = useState(0)
  const watching = useRef(new Map())
  const lastAsked = useRef(Date.now())
  const shown = useRef(null)
  useEffect(() => () => { for (const stop of watching.current.values()) stop(); watching.current.clear() }, [])
  const fetchPath = useCallback(async path => {
    try { return await churchApi(path, { signedIn: Boolean(session) }) } catch (error) {
      if (session && (error.status === 401 || error.status === 403)) { refreshChurch(); return churchApi(path, { signedIn: false }) }
      throw error
    }
  }, [session, refreshChurch])
  // Pulling down reloads what is on screen (the month, or the event), then shows it.
  useEffect(() => onPullRefresh(async () => {
    const path = shown.current
    if (path) await refresh(cacheKey(path), () => fetchPath(path))
    setGeneration(value => value + 1)
  }), [fetchPath])
  // Back on the screen after a while: ask again (the saved copy stays up meanwhile).
  useOnReturn(() => { if (Date.now() - lastAsked.current > FRESH_FOR) { lastAsked.current = Date.now(); setGeneration(value => value + 1) } })
  // A new `load` makes the calendar ask again, which is how a newer copy reaches the screen.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useCallback(path => {
    shown.current = path
    const key = cacheKey(path)
    if (peek(key) && !watching.current.has(key)) watching.current.set(key, subscribe(key, () => setGeneration(value => value + 1)))
    const result = cached(key, () => fetchPath(path), { maxAge: FRESH_FOR })
    result.then(() => {
      for (const month of neighbourMonths(path)) {
        const next = monthPath(month)
        if (!peek(cacheKey(next))) refresh(cacheKey(next), () => fetchPath(next)).catch(() => { /* it loads when opened */ })
      }
    }, () => {})
    return result
  }, [fetchPath, generation])
}

/** On a phone the day boxes are narrow, so they show event names; wider screens add times. */
function useWide() {
  const query = '(min-width: 700px)'
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches)
  useEffect(() => {
    const list = window.matchMedia(query)
    const update = () => setWide(list.matches)
    list.addEventListener('change', update)
    return () => list.removeEventListener('change', update)
  }, [])
  return wide
}

/** The calendar's load, also noting what the server says this person may do (Add, Edit, Sign-ups). */
function useNoting(load, pick) {
  const [noted, setNoted] = useState(null)
  const noting = useCallback(path => {
    const result = load(path)
    result.then(data => setNoted(pick(data)), () => {})
    return result
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load])
  return [noting, noted]
}

export function CalendarPage() {
  const [load, canAdd] = useNoting(useCalendarLoad(), data => Boolean(data?.canAdd))
  const wide = useWide()
  // New event sits in the calendar's own row of buttons (beside the title on a phone).
  return <section className="stack">
    <CalendarBrowser load={load} showTimes={wide}
      actions={canAdd ? <Link className="button button--primary" to="/events/new">New event</Link> : null} />
  </section>
}

/**
 * The sign-up form's way to reach the church: as the signed-in member (so the form fills in
 * their name and email, and the sign-up is theirs), or as a visitor once that session has ended.
 */
export async function signUpApi(path, { method = 'GET', body } = {}) {
  const ask = signedIn => churchApi(path, { method, body, signedIn })
  try {
    return { ok: true, status: 200, data: await ask(Boolean(currentSession())) }
  } catch (error) {
    if (error.status === 401 && method === 'GET') {
      try { return { ok: true, status: 200, data: await ask(false) } } catch (retry) { error = retry }
    }
    return { ok: false, status: error.status || 0, data: { error: error.message, field: error.field } }
  }
}

// Payment pages (Stripe, Cash App, …) open outside the app.
const openOutside = url => { window.open(url, '_blank', 'noopener') }

export function EventPage() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const [load, can] = useNoting(useCalendarLoad(), data => data?.can ?? null)
  // Organizers change the event and see who signed up; "Events" changes any event.
  // Drawn like the card's own Get directions, so they read on every page theme, light or dark.
  // Sign-ups appears once the event takes them; until then there is only the form to add.
  // A church server that does not say who chooses leaders yet: whoever changes the event finds out on that page.
  const leaders = can?.organizers ?? can?.edit
  const manage = event => (can?.edit || can?.signups || can?.team || leaders) && <div className="event-manage">
    {can.edit && <Link className="church-event__directions" to={`/events/${encodeURIComponent(event.id)}/edit`}>Edit event</Link>}
    {can.form && <Link className="church-event__directions" to={`/events/${encodeURIComponent(event.id)}/form`}>{can.form === 'add' ? 'Add a sign-up form' : 'Sign-up form'}</Link>}
    {can.signups && <Link className="church-event__directions" to={`/events/${encodeURIComponent(event.id)}/sign-ups`}>Sign-ups</Link>}
    {leaders && <Link className="church-event__directions" to={`/events/${encodeURIComponent(event.id)}/leaders`}>Leaders</Link>}
    {can.team && <Link className="church-event__directions" to={`/events/${encodeURIComponent(event.id)}/my-team`}>My team</Link>}
  </div>
  // Zeffy forms open on zeffy.com from the app; the website shows them inside the page.
  // Events with the church's own sign-up show the same form as the website.
  return <EventDetails eventId={id} date={params.get('date')} load={load} backHref="/calendar"
    renderActions={event => <>
      {manage(event)}
      {event.cancelled || event.recurring || event.zeffyUrl ? null : <RegistrationForm eventId={event.id} api={signUpApi} openUrl={openOutside} />}
    </>} />
}
