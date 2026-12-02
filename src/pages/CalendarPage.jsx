import { useCallback, useEffect, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import CalendarBrowser from '../../vendor/calendar-ui/CalendarBrowser.jsx'
import EventDetails from '../../vendor/calendar-ui/EventDetails.jsx'
import { churchApi } from '../lib/church.js'
import { useChurchState } from '../ChurchContext.jsx'

/** Signed in, members-only events show too; if the session has ended, public events still do. */
function useCalendarLoad() {
  const { session, refresh } = useChurchState()
  return useCallback(async path => {
    try { return await churchApi(path, { signedIn: Boolean(session) }) } catch (error) {
      if (session && (error.status === 401 || error.status === 403)) { refresh(); return churchApi(path, { signedIn: false }) }
      throw error
    }
  }, [session, refresh])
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

export function CalendarPage() {
  const load = useCalendarLoad()
  const wide = useWide()
  return <section className="stack"><CalendarBrowser load={load} showTimes={wide} /></section>
}

export function EventPage() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const load = useCalendarLoad()
  // Zeffy forms open on zeffy.com from the app; the website shows them inside the page.
  return <EventDetails eventId={id} date={params.get('date')} load={load} backHref="/calendar" />
}
