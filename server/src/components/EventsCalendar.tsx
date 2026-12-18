'use client'
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import CalendarGrid from '../../packages/calendar-ui/CalendarGrid.jsx'
import { addDays, canonicalTimeZone, localDate, localDateTime, localToInstant, monthDays, monthlyPatternChoices, timeZoneLabel } from '../../packages/calendar-core/index.js'
import { formatServiceDay } from '../lib/serving'
import { durationLabel, loadCalendarDefaults, monthlyRepeatLabel, type CalendarDefaults } from './calendarDefaults'
import EventFilesManager from './EventFilesManager'
import ReminderSelect from './ReminderSelect'
import RepeatPreviewBox from './RepeatPreview'
import TimeZoneSelect from './TimeZoneSelect'
import { useWorkspaceText } from './useWorkspaceText'
import './EventsCalendar.css'

type Draft = {
  id?: number; title: string; allDay: boolean; startDate: string; startTime: string; endDate: string; endTime: string; timeZone: string
  visibility: string; recurrence: string; monthlyPattern: string; repeatInterval: number | string; repeatUntil: string; showWithEvents: boolean; location: string; address: string; description: string; url: string
  rsvpEnabled: boolean; defaultReminderMinutes: number | null; hasSignUp?: boolean
}
type Occurrence = { id: number; date: string; title: string; startsAt: string; endsAt?: string | null; timeZone: string; recurring?: boolean
  cancelled?: boolean; changed?: boolean; allDay?: boolean; location?: string | null; note?: string | null }
type DateChange = { occurrence: Occurrence; cancelled: boolean; startTime: string; endTime: string; title: string; location: string; note: string; existing: boolean }
type Links = { public: { url: string; webcal: string }; members?: { url: string; webcal: string }; leaders?: { url: string; webcal: string } }
type Dialog = { kind: 'event'; draft: Draft } | { kind: 'choose'; occurrence: Occurrence } | { kind: 'date'; change: DateChange } | null

const DURATIONS = [15, 30, 45, 60, 90, 120, 180, 240]

async function api(path: string, options?: RequestInit) {
  const response = await fetch(`/api/${path}`, { cache: 'no-store', credentials: 'same-origin', ...options, headers: { 'Content-Type': 'application/json', ...options?.headers } })
  const value = await response.json()
  if (!response.ok) throw new Error(value.error || value.errors?.[0]?.data?.errors?.map((error: any) => error.message).join(' ') || value.errors?.[0]?.message || 'Could not save the event.')
  return value
}

/** Local date and time of an instant in a time zone. */
function parts(instant: number | string, zone: string) {
  const local = localDateTime(instant, zone)
  return { date: local.slice(0, 10), time: local.slice(11) }
}

/** The dialog's draft as the series the calendar will work dates out from (for the next-dates preview). */
function draftSeries(draft: Draft) {
  let startsAt: string | null = null
  try { startsAt = localToInstant(`${draft.startDate}T${draft.allDay ? '00:00' : draft.startTime || '00:00'}`, draft.timeZone) } catch { /* not a real time yet */ }
  return { startsAt, endsAt: null, timeZone: draft.timeZone, allDay: draft.allDay, recurrence: draft.recurrence, monthlyPattern: draft.monthlyPattern,
    repeatInterval: Number(draft.repeatInterval) || 1, repeatUntil: draft.repeatUntil || null }
}
function instant(date: string, time: string, zone: string) {
  try { return Date.parse(localToInstant(`${date}T${time}`, zone)) } catch { return NaN }
}

async function copy(text: string, prompt: string) {
  try { await navigator.clipboard.writeText(text); return true } catch { window.prompt(prompt, text); return false }
}

export default function EventsCalendar() {
  const t = useWorkspaceText()
  const router = useRouter()
  const [month, setMonth] = useState(() => localDate(Date.now()).slice(0, 7))
  const [settings, setSettings] = useState<CalendarDefaults | null>(null)
  const [events, setEvents] = useState<Occurrence[]>([])
  const [dialog, setDialog] = useState<Dialog>(null)
  const [panel, setPanel] = useState<'settings' | 'subscribe' | null>(null)
  const [links, setLinks] = useState<Links | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    const days = monthDays(month)
    const result = await api(`community/calendar?from=${days[0]}&to=${days.at(-1)}&includeCancelled=1`)
    setEvents(result.events)
  }, [month])
  useEffect(() => {
    void loadCalendarDefaults(true).then(value => value.communityId ? setSettings(value) : setError(t('Sign in as a church manager to change calendar settings.')))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => { load().catch(reason => setError(reason.message)) }, [load])

  const run = async (work: () => Promise<string | void>) => {
    setBusy(true); setError('')
    try {
      const message = await work()
      if (message) setNotice(message)
      await load()
      router.refresh()
    } catch (reason) { setError(t((reason as Error).message || 'Could not save the event.')) } finally { setBusy(false) }
  }

  // New events start from the church defaults.
  function create(date: string) {
    if (!settings) return
    setError(''); setNotice(''); setPanel(null)
    const zone = settings.timeZone
    const start = instant(date, settings.defaultStartTime, zone)
    const end = Number.isFinite(start) ? parts(start + settings.defaultDurationMinutes * 60000, zone) : { date, time: '' }
    setDialog({ kind: 'event', draft: { title: '', allDay: false, startDate: date, startTime: settings.defaultStartTime, endDate: end.date, endTime: end.time,
      timeZone: zone, visibility: 'inherit', recurrence: 'none', monthlyPattern: 'date', repeatInterval: 1, repeatUntil: '', showWithEvents: false, location: settings.defaultLocation, address: settings.defaultAddress, description: '', url: '',
      rsvpEnabled: true, defaultReminderMinutes: settings.defaultReminderMinutes } })
  }

  async function editSeries(id: number) {
    setBusy(true); setError(''); setNotice('')
    try {
      const doc = await api(`events/${id}?depth=0`)
      const zone = canonicalTimeZone(doc.timeZone) || settings?.timeZone || 'UTC'
      const start = parts(doc.startsAt, zone)
      const end = doc.endsAt ? parts(doc.allDay ? Date.parse(doc.endsAt) - 1 : doc.endsAt, zone) : { date: '', time: '' }
      setDialog({ kind: 'event', draft: { id: doc.id, title: doc.title, allDay: Boolean(doc.allDay), startDate: start.date, startTime: start.time,
        endDate: end.date, endTime: doc.allDay ? '' : end.time, timeZone: zone, visibility: doc.visibility || 'inherit', recurrence: doc.recurrence || 'none', monthlyPattern: doc.monthlyPattern || 'date',
        repeatInterval: doc.repeatInterval || 1, repeatUntil: doc.repeatUntil || '', showWithEvents: Boolean(doc.showWithEvents), location: doc.location || '', address: doc.address || '', description: doc.description || '',
        url: doc.url || '', rsvpEnabled: Boolean(doc.rsvpEnabled), defaultReminderMinutes: doc.defaultReminderMinutes ?? null,
        hasSignUp: Boolean(doc.registration?.enabled) } })
    } catch (reason) { setError((reason as Error).message) } finally { setBusy(false) }
  }

  function select(event: Occurrence) {
    setError(''); setNotice('')
    if (event.recurring) setDialog({ kind: 'choose', occurrence: event })
    else void editSeries(event.id)
  }

  function updateDraft(change: Partial<Draft>) {
    setDialog(current => {
      if (current?.kind !== 'event') return current
      const before = current.draft
      const next = { ...before, ...change }
      // Moving the start moves the end with it, keeping the event's length.
      if (('startDate' in change || 'startTime' in change) && !before.allDay) {
        const oldStart = instant(before.startDate, before.startTime, before.timeZone)
        const oldEnd = before.endTime ? instant(before.endDate || before.startDate, before.endTime, before.timeZone) : NaN
        const newStart = instant(next.startDate, next.startTime, next.timeZone)
        if (Number.isFinite(oldStart) && Number.isFinite(oldEnd) && Number.isFinite(newStart) && oldEnd > oldStart) {
          const end = parts(newStart + oldEnd - oldStart, next.timeZone)
          next.endDate = end.date; next.endTime = end.time
        }
      }
      if ('startDate' in change && before.allDay && (!next.endDate || next.endDate < next.startDate)) next.endDate = next.startDate
      // "First Friday" only makes sense while the first date is still a first Friday.
      if ('startDate' in change && !monthlyPatternChoices(next.startDate).includes(next.monthlyPattern as 'date')) next.monthlyPattern = 'date'
      // The church's default address belongs to the church's default place: another place clears it, the default place brings it back.
      const home = settings?.defaultLocation?.trim(), homeAddress = settings?.defaultAddress?.trim()
      if ('location' in change && !('address' in change) && home && homeAddress) {
        if (next.location.trim() === home && !before.address.trim()) next.address = homeAddress
        else if (next.location.trim() !== home && before.address.trim() === homeAddress) next.address = ''
      }
      return { kind: 'event', draft: next }
    })
  }

  async function saveEvent(event: FormEvent) {
    event.preventDefault()
    if (dialog?.kind !== 'event') return
    const draft = dialog.draft
    // "All settings" saves the dialog first, so nothing typed here is lost, then opens the event's full page.
    const openAll = ((event.nativeEvent as SubmitEvent).submitter as HTMLElement | null)?.dataset.open === 'all'
    const zone = draft.timeZone
    let startsAt: string, endsAt: string | null
    try {
      startsAt = localToInstant(`${draft.startDate}T${draft.allDay ? '00:00' : draft.startTime}`, zone)
      endsAt = draft.allDay ? localToInstant(`${addDays(draft.endDate && draft.endDate >= draft.startDate ? draft.endDate : draft.startDate, 1)}T00:00`, zone)
        : draft.endTime ? localToInstant(`${draft.endDate || draft.startDate}T${draft.endTime}`, zone) : null
    } catch {
      setError(t('That time does not exist on this date because the clocks change. Choose another time.')); return
    }
    if (endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) { setError(t('The end must be after the start.')); return }
    const data = { title: draft.title, allDay: draft.allDay, startsAt, endsAt, timeZone: zone, visibility: draft.visibility, recurrence: draft.recurrence,
      monthlyPattern: draft.recurrence === 'monthly' ? draft.monthlyPattern : 'date',
      repeatInterval: Number(draft.repeatInterval) || 1, repeatUntil: draft.repeatUntil || null, showWithEvents: draft.recurrence !== 'none' && draft.showWithEvents, location: draft.location, address: draft.address.trim() || null, description: draft.description,
      url: draft.url, rsvpEnabled: draft.rsvpEnabled, defaultReminderMinutes: draft.defaultReminderMinutes,
      ...(draft.id ? {} : { community: settings?.communityId }) }
    await run(async () => {
      const saved = await api(draft.id ? `events/${draft.id}` : 'events', { method: draft.id ? 'PATCH' : 'POST', body: JSON.stringify(data) })
      setDialog(null)
      const id = draft.id ?? saved?.doc?.id
      if (openAll && id) { router.push(`/admin/collections/events/${encodeURIComponent(String(id))}`); return }
      return t('Event saved.')
    })
  }

  async function openDateChange(occurrence: Occurrence) {
    setBusy(true); setError('')
    try {
      const doc = await api(`events/${occurrence.id}?depth=0`)
      const row = (doc.exceptions || []).find((item: { date: string }) => item.date === occurrence.date)
      const start = parts(occurrence.startsAt, occurrence.timeZone)
      const end = occurrence.endsAt ? parts(occurrence.endsAt, occurrence.timeZone) : null
      setDialog({ kind: 'date', change: { occurrence, existing: Boolean(row), cancelled: Boolean(row?.cancelled),
        startTime: row?.startTime || start.time, endTime: row?.endTime || end?.time || '', title: row?.title || '', location: row?.location || '', note: row?.note || '' } })
    } catch (reason) { setError((reason as Error).message) } finally { setBusy(false) }
  }

  /** Replaces (or removes, when row is null) the change saved for one date. */
  const saveDate = (occurrence: Occurrence, row: Record<string, unknown> | null, message: string) => run(async () => {
    const doc = await api(`events/${occurrence.id}?depth=0`)
    const kept = (doc.exceptions || []).filter((item: { date: string }) => item.date !== occurrence.date)
    await api(`events/${occurrence.id}`, { method: 'PATCH', body: JSON.stringify({ exceptions: row ? [...kept, { date: occurrence.date, ...row }] : kept }) })
    setDialog(null)
    return message
  })

  /** Give one date of a repeating event its own one-time event, then open its full page. */
  async function separateDate(occurrence: Occurrence) {
    const day = formatServiceDay(occurrence.date, t.language, true)
    if (!window.confirm(t('Give {date} its own page? It becomes a one-time event where you can add sign-ups, a Zeffy form or anything else just for that date. Files for that date and the people serving that day move with it. {title} will no longer show on {date} (deleting the new event brings the date back).', { date: day, title: occurrence.title }))) return
    setBusy(true); setError('')
    try {
      const response = await fetch(`/api/community/calendar/events/${occurrence.id}/dates/${occurrence.date}/separate`, { method: 'POST', credentials: 'same-origin', cache: 'no-store' })
      const result = await response.json().catch(() => ({}))
      if (response.status === 409 && result.id) { router.push(`/admin/collections/events/${result.id}`); return }
      if (!response.ok) throw new Error(result.error || 'Could not save. Please try again.')
      router.push(`/admin/collections/events/${result.id}`)
    } catch (reason) { setError(t((reason as Error).message)); setBusy(false) }
  }

  async function submitDateChange(event: FormEvent) {
    event.preventDefault()
    if (dialog?.kind !== 'date') return
    const change = dialog.change
    const day = formatServiceDay(change.occurrence.date, t.language, true)
    if (change.endTime && change.startTime && change.endTime <= change.startTime) { setError(t('The end must be after the start.')); return }
    await saveDate(change.occurrence, change.cancelled ? { cancelled: true, note: change.note || null } : {
      cancelled: false, startTime: change.startTime || null, endTime: change.endTime || null,
      title: change.title || null, location: change.location || null, note: change.note || null,
    }, change.cancelled ? t('{date} is cancelled. Every other date stays the same.', { date: day }) : t('{date} was changed. Every other date stays the same.', { date: day }))
  }

  async function saveSettings(event: FormEvent) {
    event.preventDefault()
    if (!settings) return
    await run(async () => {
      setSettings(await api('community/calendar/settings', { method: 'PUT', body: JSON.stringify(settings) }))
      await loadCalendarDefaults(true)
      setPanel(null)
      return t('Calendar defaults saved. Existing events keep their times.')
    })
  }

  async function openSubscribe() {
    setPanel(panel === 'subscribe' ? null : 'subscribe')
    if (!links) try { setLinks(await api('community/calendar/subscribe')) } catch (reason) { setError((reason as Error).message) }
  }

  async function resetMembersLink() {
    if (!window.confirm(t('Make new members’ and leaders’ calendar links? Calendars subscribed with the old links stop updating.'))) return
    await run(async () => {
      const next = await api('community/calendar/subscribe/reset', { method: 'POST', body: '{}' })
      setLinks(next)
      return (await copy(next.members?.url || '', t('Copy this link:'))) ? t('New members’ link copied.') : undefined
    })
  }

  const copyLink = async (url: string) => {
    if (await copy(url, t('Copy this link:'))) setNotice(t('Link copied.'))
  }

  const field = (label: ReactNode, control: ReactNode, hint?: ReactNode) => <label>{label}{control}{hint && <small>{hint}</small>}</label>
  const draft = dialog?.kind === 'event' ? dialog.draft : null
  const change = dialog?.kind === 'date' ? dialog.change : null
  const setChange = (next: Partial<DateChange>) => setDialog(current => current?.kind === 'date' ? { kind: 'date', change: { ...current.change, ...next } } : current)
  const zoneHint = (zone: string) => t('Times are in {zone}.', { zone: timeZoneLabel(zone, t.language) })

  return <section className="heritage-events">
    <div className="church-calendar__toolbar">
      <h2>{t('Church calendar')}</h2>
      <button type="button" className="heritage-events__primary" disabled={!settings || busy} onClick={() => create(localDate(Date.now(), settings?.timeZone))}>{t('New event')}</button>
      <button type="button" disabled={!settings || busy} aria-expanded={panel === 'settings'} onClick={() => setPanel(panel === 'settings' ? null : 'settings')}>{t('Calendar settings')}</button>
      <button type="button" disabled={busy} aria-expanded={panel === 'subscribe'} onClick={() => void openSubscribe()}>{t('Subscribe')}</button>
    </div>
    <p className="heritage-events__hint">{t('Click a date to create an event, or an event to change it. Repeating events can be changed or cancelled for a single date.')}</p>

    {settings && panel === 'settings' && <form onSubmit={saveSettings} className="heritage-events__form heritage-events__panel">
      <h3>{t('Defaults for new events')}</h3>
      {field(t('Time zone'), <TimeZoneSelect value={settings.timeZone} required onChange={zone => setSettings({ ...settings, timeZone: zone })} />)}
      <div className="heritage-events__row">
        {field(t('Start time'), <input type="time" step={300} required value={settings.defaultStartTime} onChange={event => setSettings({ ...settings, defaultStartTime: event.target.value })} />)}
        {field(t('Length'), <select value={settings.defaultDurationMinutes} onChange={event => setSettings({ ...settings, defaultDurationMinutes: Number(event.target.value) })}>
          {[...new Set([...DURATIONS, settings.defaultDurationMinutes])].sort((a, b) => a - b).map(minutes => <option key={minutes} value={minutes}>{durationLabel(minutes, t)}</option>)}
        </select>)}
      </div>
      <div className="heritage-events__row">
        {field(t('Reminder'), <ReminderSelect value={settings.defaultReminderMinutes} onChange={minutes => setSettings({ ...settings, defaultReminderMinutes: minutes })} />)}
        {field(t('Who can see events marked “Church default”'), <select value={settings.defaultVisibility} onChange={event => setSettings({ ...settings, defaultVisibility: event.target.value as CalendarDefaults['defaultVisibility'] })}>
          <option value="members">{t('Members only')}</option><option value="public">{t('Public — everyone')}</option>
        </select>)}
      </div>
      <div className="heritage-events__row">
        {field(t('Location'), <input value={settings.defaultLocation} maxLength={300} placeholder={t('For example: Main church building')} onChange={event => setSettings({ ...settings, defaultLocation: event.target.value })} />)}
        {field(t('Address (for maps)'), <input value={settings.defaultAddress} maxLength={300} placeholder={t('For example: 123 Church St, Seattle, WA 98101')} autoComplete="street-address" onChange={event => setSettings({ ...settings, defaultAddress: event.target.value })} />)}
      </div>
      <p>{t('These apply to new events. Changing who can see “Church default” events applies right away; existing events keep their times.')}</p>
      <div className="heritage-events__actions"><button className="heritage-events__primary" disabled={busy}>{t('Save defaults')}</button>
        <button type="button" onClick={() => setPanel(null)}>{t('Close')}</button></div>
    </form>}

    {panel === 'subscribe' && <section className="heritage-events__panel heritage-events__subscribe">
      <h3>{t('Subscribe in a calendar app')}</h3>
      <p>{t('A subscribed calendar updates by itself: new events, changed times and cancelled dates show up on phones without downloading anything again.')}</p>
      {!links && <p role="status">{t('Loading…')}</p>}
      {links && <>
        <article>
          <h4>{t('Public calendar')}</h4>
          <p>{t('Public events only. Safe to put on the church website or share with anyone.')}</p>
          <div className="heritage-events__actions">
            <a className="heritage-events__primary" href={links.public.webcal}>{t('Open in calendar app')}</a>
            <button type="button" onClick={() => void copyLink(links.public.url)}>{t('Copy link')}</button>
          </div>
        </article>
        {links.members && <article>
          <h4>{t('Members’ calendar')}</h4>
          <p>{t('Every event, including members-only events. Share it only with church members, for example in the members’ group chat.')}</p>
          <div className="heritage-events__actions">
            <button type="button" className="heritage-events__primary" onClick={() => void copyLink(links.members!.url)}>{t('Copy link')}</button>
            <a href={links.members.webcal}>{t('Open in calendar app')}</a>
            <button type="button" disabled={busy} onClick={() => void resetMembersLink()}>{t('Make a new link')}</button>
          </div>
        </article>}
        {links.leaders && <article>
          <h4>{t('Leaders’ calendar')}</h4>
          <p>{t('Every event, including leaders-only events such as the pastoral council. Only for church leaders.')}</p>
          <div className="heritage-events__actions">
            <button type="button" className="heritage-events__primary" onClick={() => void copyLink(links.leaders!.url)}>{t('Copy link')}</button>
            <a href={links.leaders.webcal}>{t('Open in calendar app')}</a>
          </div>
        </article>}
        <p className="heritage-events__hint">{t('Google Calendar: Other calendars → + → From URL, then paste the link. iPhone and Mac: tap Open in calendar app.')}</p>
      </>}
      <div className="heritage-events__actions"><button type="button" onClick={() => setPanel(null)}>{t('Close')}</button></div>
    </section>}

    <CalendarGrid month={month} onMonthChange={setMonth} events={events} timeZone={settings?.timeZone || 'UTC'} onDateSelect={create} onEventSelect={event => select(event as Occurrence)}
      busy={busy} defaultRecurring create showTimes locale={t.language} labels={{ previousMonth: t('Previous month'), nextMonth: t('Next month'), today: t('Today'),
        events: t('One-time events'), recurring: t('Repeating events'), loading: t('Loading…'), empty: t('No events match these filters this month.'),
        createEvent: t('create event'), viewEvents: t('view events'), eventCount: t('events'), cancelled: t('cancelled') }} />
    {notice && <p role="status" className="heritage-events__notice">{notice}</p>}
    {!dialog && error && <p role="alert">{error}</p>}

    {dialog && <div className="heritage-events__backdrop" onKeyDown={event => { if (event.key === 'Escape') setDialog(null) }}>
      <section role="dialog" aria-modal="true" className="heritage-events__dialog"
        aria-label={draft ? (draft.id ? t('Edit event') : t('New event')) : t('Change one date')}>

        {dialog.kind === 'choose' && <div className="heritage-events__form">
          <div className="church-calendar__toolbar"><h2>{dialog.occurrence.title}</h2><button type="button" onClick={() => setDialog(null)}>{t('Close')}</button></div>
          <p><strong>{formatServiceDay(dialog.occurrence.date, t.language, true)}</strong>
            {dialog.occurrence.cancelled ? ` — ${t('cancelled on this date')}` : !dialog.occurrence.allDay ? ` · ${parts(dialog.occurrence.startsAt, dialog.occurrence.timeZone).time}` : ''}</p>
          {dialog.occurrence.note && <p>{dialog.occurrence.note}</p>}
          <p>{t('This event repeats. What do you want to change?')}</p>
          <div className="heritage-events__choices">
            {dialog.occurrence.cancelled
              ? <button type="button" className="heritage-events__primary" disabled={busy} onClick={() => void saveDate(dialog.occurrence, null,
                t('{date} is back on the calendar.', { date: formatServiceDay(dialog.occurrence.date, t.language, true) }))}>{t('Restore this date')}</button>
              : <>
                <button type="button" className="heritage-events__primary" disabled={busy} onClick={() => void openDateChange(dialog.occurrence)}>{t('Change only this date')}</button>
                <button type="button" disabled={busy} onClick={() => {
                  if (window.confirm(t('Cancel {title} on {date} only? Every other date stays.', { title: dialog.occurrence.title, date: formatServiceDay(dialog.occurrence.date, t.language, true) }))) {
                    void saveDate(dialog.occurrence, { cancelled: true }, t('{date} is cancelled. Every other date stays the same.', { date: formatServiceDay(dialog.occurrence.date, t.language, true) }))
                  }
                }}>{t('Cancel only this date')}</button>
              </>}
            <button type="button" disabled={busy} onClick={() => void editSeries(dialog.occurrence.id)}>{t('Edit every date')}</button>
          </div>
          {error && <p role="alert">{error}</p>}
        </div>}

        {change && <form onSubmit={submitDateChange} className="heritage-events__form">
          <div className="church-calendar__toolbar"><h2>{t('Change one date')}</h2><button type="button" onClick={() => setDialog(null)}>{t('Close')}</button></div>
          <p><strong>{change.occurrence.title}</strong> — {formatServiceDay(change.occurrence.date, t.language, true)}. {t('Every other date stays the same.')}</p>
          <label className="heritage-events__check"><input type="checkbox" checked={change.cancelled} onChange={event => setChange({ cancelled: event.target.checked })} /> {t('Cancelled on this date')}</label>
          {!change.cancelled && <>
            {!change.occurrence.allDay && <div className="heritage-events__row">
              {field(t('Start time'), <input type="time" step={300} value={change.startTime} onChange={event => setChange({ startTime: event.target.value })} />)}
              {field(t('End time'), <input type="time" step={300} value={change.endTime} onChange={event => setChange({ endTime: event.target.value })} />)}
            </div>}
            <div className="heritage-events__row">
              {field(t('Different title (optional)'), <input value={change.title} placeholder={change.occurrence.title} onChange={event => setChange({ title: event.target.value })} />)}
              {field(t('Different place (optional)'), <input value={change.location} onChange={event => setChange({ location: event.target.value })} />)}
            </div>
          </>}
          {field(t('Note for this date (optional)'), <input value={change.note} maxLength={300} placeholder={t('For example: Christmas Eve service')} onChange={event => setChange({ note: event.target.value })} />)}
          {!change.occurrence.allDay && <p className="heritage-events__hint">{zoneHint(change.occurrence.timeZone)}</p>}
          {error && <p role="alert">{error}</p>}
          <div className="heritage-events__actions">
            <button className="heritage-events__primary" disabled={busy}>{busy ? t('Saving…') : t('Save this date')}</button>
            {change.existing && <button type="button" disabled={busy} onClick={() => void saveDate(change.occurrence, null, t('{date} is back to the usual time.', { date: formatServiceDay(change.occurrence.date, t.language, true) }))}>{t('Undo the change')}</button>}
          </div>
        </form>}

        {change && !change.cancelled && <div className="heritage-events__form heritage-events__date-extras">
          <h3>{t('Files for this date')}</h3>
          <EventFilesManager eventId={change.occurrence.id} repeats fixedDate={change.occurrence.date} />
          <h3>{t('Sign-ups or more for this date?')}</h3>
          <p className="heritage-events__hint">{t('Give this date its own page to add a sign-up form, a Zeffy form, its own description or anything else that is only for this date.')}</p>
          <div className="heritage-events__actions"><button type="button" disabled={busy} onClick={() => void separateDate(change.occurrence)}>{t('Give this date its own page →')}</button></div>
        </div>}

        {draft && <form onSubmit={saveEvent} className="heritage-events__form">
          <div className="church-calendar__toolbar"><h2>{draft.id ? t('Edit event') : t('New event')}</h2>
            <span className="heritage-events__header-actions">
              <button type="submit" data-open="all" disabled={busy} title={t('Saves this event and opens its full page: sign-ups, Zeffy, reminders and single-date changes.')}>{t('All settings')} →</button>
              <button type="button" disabled={busy} onClick={() => setDialog(null)}>{t('Close')}</button>
            </span></div>
          {draft.id && draft.recurrence !== 'none' && <p className="heritage-events__hint">{t('Changes here apply to every date of this repeating event.')}</p>}
          {field(t('Title'), <input autoFocus required value={draft.title} onChange={event => updateDraft({ title: event.target.value })} />)}
          <label className="heritage-events__check"><input type="checkbox" checked={draft.allDay} onChange={event => updateDraft({ allDay: event.target.checked })} /> {t('All day')}</label>
          <div className="heritage-events__row">
            {field(draft.allDay ? t('First day') : t('Date'), <input type="date" required value={draft.startDate} onChange={event => updateDraft({ startDate: event.target.value })} />)}
            {draft.allDay
              ? field(t('Last day'), <input type="date" min={draft.startDate} value={draft.endDate} onChange={event => updateDraft({ endDate: event.target.value })} />)
              : <div className="heritage-events__row">
                {field(t('Starts'), <input type="time" step={300} required value={draft.startTime} onChange={event => updateDraft({ startTime: event.target.value })} />)}
                {field(t('Ends'), <input type="time" step={300} value={draft.endTime} onChange={event => updateDraft({ endTime: event.target.value })} />)}
              </div>}
          </div>
          {!draft.allDay && draft.endTime && draft.endDate && draft.endDate !== draft.startDate &&
            field(t('Ends on'), <input type="date" min={draft.startDate} value={draft.endDate} onChange={event => updateDraft({ endDate: event.target.value })} />)}
          {!draft.allDay && draft.endTime && draft.endDate === draft.startDate && draft.endTime <= draft.startTime &&
            <button type="button" className="heritage-events__link" onClick={() => updateDraft({ endDate: addDays(draft.startDate, 1) })}>{t('Ends the next day')}</button>}
          {field(t('Time zone'), <TimeZoneSelect value={draft.timeZone} required onChange={zone => updateDraft({ timeZone: zone })} />)}
          <div className="heritage-events__row">
            {field(t('Repeats'), <select value={draft.recurrence === 'monthly' ? `monthly:${draft.monthlyPattern}` : draft.recurrence}
              onChange={event => { const [recurrence, monthlyPattern = 'date'] = event.target.value.split(':'); updateDraft({ recurrence, monthlyPattern }) }}>
              <option value="none">{t('Does not repeat')}</option><option value="weekly">{t('Every week')}</option>
              {monthlyPatternChoices(draft.startDate).map(pattern => <option key={pattern} value={`monthly:${pattern}`}>{monthlyRepeatLabel(pattern, draft.startDate, t.language)}</option>)}
            </select>)}
            {field(t('Who can see it?'), <select value={draft.visibility} onChange={event => updateDraft({ visibility: event.target.value })}>
              <option value="inherit">{t('Church default ({who})', { who: settings?.defaultVisibility === 'public' ? t('Public') : t('Members only') })}</option>
              <option value="public">{t('Public — everyone')}</option><option value="members">{t('Members only')}</option>
              <option value="leaders">{t('Leaders only')}</option>
            </select>)}
          </div>
          {draft.recurrence !== 'none' && <div className="heritage-events__row">
            {field(t('Repeat every'), <span className="heritage-repeat-every__row">
              <input type="number" min="1" max="52" required value={draft.repeatInterval} onWheel={event => event.currentTarget.blur()}
                onChange={event => updateDraft({ repeatInterval: event.target.value })} />
              <span>{t.language === 'ru' ? (draft.recurrence === 'weekly' ? 'нед.' : 'мес.')
                : draft.recurrence === 'weekly' ? (Number(draft.repeatInterval) === 1 ? 'week' : 'weeks') : (Number(draft.repeatInterval) === 1 ? 'month' : 'months')}</span>
            </span>, t(draft.recurrence === 'weekly'
              ? '1 means every week, 2 every other week. It is not a number of times: to stop, set “Repeat until”.'
              : '1 means every month, 2 every other month. It is not a number of times: to stop, set “Repeat until”.'))}
            {field(t('Repeat until (optional)'), <input type="date" min={draft.startDate} value={draft.repeatUntil} onChange={event => updateDraft({ repeatUntil: event.target.value })} />)}
          </div>}
          {draft.recurrence !== 'none' && <RepeatPreviewBox event={draftSeries(draft)} />}
          {draft.recurrence !== 'none' && <label className="heritage-events__check">
            <input type="checkbox" checked={draft.showWithEvents} onChange={event => updateDraft({ showWithEvents: event.target.checked })} />
            {' '}{t('Show with one-time events')}
            <small>{t('The calendar shows it in the one-time events’ colour and under their filter. It still repeats.')}</small>
          </label>}
          <div className="heritage-events__row">
            {field(t('Location'), <input value={draft.location} onChange={event => updateDraft({ location: event.target.value })} />)}
            {field(t('Address (for maps)'), <input value={draft.address} maxLength={300} autoComplete="street-address" onChange={event => updateDraft({ address: event.target.value })} />,
              t('People see the location name. Clicking it shows this address, Copy address and maps.'))}
          </div>
          <div className="heritage-events__row">
            {field(t('Reminder'), <ReminderSelect value={draft.defaultReminderMinutes} onChange={minutes => updateDraft({ defaultReminderMinutes: minutes })} />,
              t('For members who add it to their phone calendar.'))}
          </div>
          <details><summary>{t('Description and options')}</summary>
            {field(t('Description'), <textarea rows={4} value={draft.description} onChange={event => updateDraft({ description: event.target.value })} />)}
            {field(t('Registration or event website (optional)'), <input placeholder="https://…" type="url" value={draft.url} onChange={event => updateDraft({ url: event.target.value })} />)}
            <label className="heritage-events__check"><input type="checkbox" checked={draft.rsvpEnabled} onChange={event => updateDraft({ rsvpEnabled: event.target.checked })} /> {t('Let members RSVP')}</label>
          </details>
          {error && <p role="alert">{error}</p>}
          <div className="heritage-events__actions"><button className="heritage-events__primary" disabled={busy}>{busy ? t('Saving…') : t('Save event')}</button></div>
        </form>}
      </section>
    </div>}
  </section>
}
