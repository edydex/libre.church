'use client'

import { SetStepNav } from '@payloadcms/ui'
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import {
  answerText, formatMoney, personSummary, registrationReference,
  type RegistrationSettings, type RegistrationStatus,
} from '../lib/eventRegistration'
import SignupEditor, { type SignupRow } from './SignupEditor'
import { useRefreshed } from './useRefreshed'
import { useWorkspaceText } from './useWorkspaceText'

export type SignupEvent = {
  id: number; title: string; startsAt: string | null; cancelled: boolean
  /** form: the church's own sign-up form; zeffy: a Zeffy form; off: sign-up turned off, but people signed up earlier. */
  mode: 'form' | 'zeffy' | 'off'
  settings: RegistrationSettings | null
  count: number
}
type View = 'signups' | 'people'
type StatusFilter = 'active' | RegistrationStatus | 'all'
type PaidFilter = 'all' | 'paid' | 'unpaid'

const STATUS_LABELS: Record<RegistrationStatus, string> = { confirmed: 'Confirmed', waitlisted: 'Waitlist', cancelled: 'Cancelled' }

/** One row per person, for the people view (ages, genders, …) and its sorting. */
type PersonRow = { key: string; row: SignupRow; index: number; values: Record<string, unknown> }

export default function SignupsWorkspace({ events, initialEvent }: { events: SignupEvent[]; initialEvent: number | null }) {
  const t = useWorkspaceText()
  const [eventId, setEventId] = useState<number | null>(initialEvent)
  const event = events.find(item => item.id === eventId) ?? null
  const settings = event?.settings ?? null
  const currency = settings?.currency || 'USD'
  const [rows, setRows] = useState<SignupRow[] | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [view, setView] = useState<View>('signups')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active')
  const [paidFilter, setPaidFilter] = useState<PaidFilter>('all')
  const [open, setOpen] = useState<number | null>(null)
  const [editing, setEditing] = useState<'new' | number | null>(null)
  const [sort, setSort] = useState<{ key: string; descending: boolean } | null>(null)
  const [importing, setImporting] = useState(false)

  const load = useCallback(async () => {
    if (!eventId) return
    setError('')
    try {
      const response = await fetch(`/api/event-registrations?where[event][equals]=${eventId}&limit=2000&sort=createdAt&depth=0`, { credentials: 'same-origin', cache: 'no-store' })
      const result = await response.json()
      if (!response.ok) throw new Error(result.errors?.[0]?.message || t('Could not load sign-ups.'))
      setRows(result.docs)
    } catch (reason) { setError(reason instanceof Error ? reason.message : t('Could not load sign-ups.')) }
  }, [eventId, t])
  useEffect(() => {
    setRows(null); setOpen(null); setEditing(null); setNotice(''); setSort(null)
    void load()
    // Keep the chosen event in the address, so a refresh or a shared link opens it again.
    if (eventId) window.history.replaceState(null, '', `?event=${eventId}`)
  }, [eventId, load])
  useRefreshed(load)

  const change = async (row: SignupRow, data: Partial<SignupRow>) => {
    setRows(current => current?.map(item => item.id === row.id ? { ...item, ...data } : item) ?? null)
    // The list shows the change at once; without an answer within five seconds it shows what was saved instead.
    const saved = await fetch(`/api/event-registrations/${row.id}`, { method: 'PATCH', credentials: 'same-origin', signal: AbortSignal.timeout(5000),
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }).then(response => response.ok, () => false)
    if (!saved) { await load(); setError(t('Could not save. Reloading the list.')) }
  }
  const remove = async (row: SignupRow) => {
    if (!window.confirm(t('Delete {name}’s sign-up for good? To keep a record, set its status to Cancelled instead.', { name: row.name }))) return
    const response = await fetch(`/api/event-registrations/${row.id}`, { method: 'DELETE', credentials: 'same-origin' })
    if (!response.ok) { setError(t('Could not delete. Reloading the list.')); void load(); return }
    setRows(current => current?.filter(item => item.id !== row.id) ?? null)
    setNotice(t('Deleted {name}’s sign-up.', { name: row.name }))
  }
  const importZeffy = async () => {
    if (!eventId) return
    setImporting(true); setNotice(''); setError('')
    try {
      const response = await fetch(`/api/community/zeffy/events/${eventId}/import`, { method: 'POST', credentials: 'same-origin', cache: 'no-store' })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result.error || t('Could not reach Zeffy. Try again in a few minutes.'))
      setNotice(result.total
        ? t('From Zeffy: {created} added, {updated} already here, {skipped} not added (cancelled, failed or without an email).', result)
        : t('Zeffy has no orders for this form yet.'))
      await load()
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) } finally { setImporting(false) }
  }

  const perPerson = useMemo(() => (settings?.questions ?? []).filter(question => question.perPerson), [settings])
  const needle = search.trim().toLocaleLowerCase()
  const shown = useMemo(() => (rows ?? []).filter(row => {
    if (statusFilter === 'active' ? row.status === 'cancelled' : statusFilter !== 'all' && row.status !== statusFilter) return false
    if (paidFilter === 'paid' && !row.paid) return false
    if (paidFilter === 'unpaid' && row.paid) return false
    if (!needle) return true
    const text = [registrationReference(row.id), row.name, row.email, row.phone, row.paidNote,
      ...(row.answers ?? []).map(answer => answerText(answer.value)), ...(row.people ?? []).map(person => personSummary(person))].join(' ').toLocaleLowerCase()
    return text.includes(needle)
  }), [rows, statusFilter, paidFilter, needle])
  const people = useMemo(() => {
    const list: PersonRow[] = shown.flatMap(row => Array.from({ length: Math.max(1, Number(row.partySize) || 1) }, (_, index) => ({
      key: `${row.id}-${index}`, row, index,
      values: Object.fromEntries((row.people?.[index]?.answers ?? []).map(answer => [answer.id, answer.value])),
    })))
    if (!sort) return list
    const value = (person: PersonRow) => sort.key === '#signed-up-by' ? person.row.name : person.values[sort.key]
    return [...list].sort((a, b) => {
      const [x, y] = [value(a), value(b)]
      const order = typeof x === 'number' && typeof y === 'number' ? x - y
        : x === undefined || x === null || x === '' ? 1 : y === undefined || y === null || y === '' ? -1
        : answerText(x as never).localeCompare(answerText(y as never), undefined, { numeric: true })
      return sort.descending ? -order : order
    })
  }, [shown, sort])

  const all = rows ?? []
  const active = all.filter(row => row.status !== 'cancelled')
  const confirmedPeople = active.filter(row => row.status === 'confirmed').reduce((sum, row) => sum + Number(row.partySize), 0)
  const waitlistPeople = active.filter(row => row.status === 'waitlisted').reduce((sum, row) => sum + Number(row.partySize), 0)
  const collectedCents = active.filter(row => row.status === 'confirmed' && row.paid).reduce((sum, row) => sum + Number(row.amountDueCents || 0), 0)
  const dueCents = active.filter(row => row.status === 'confirmed' && !row.paid).reduce((sum, row) => sum + Number(row.amountDueCents || 0), 0)
  const when = (iso: string | null) => iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : ''
  const sortBy = (key: string) => setSort(current => current?.key === key ? { key, descending: !current.descending } : { key, descending: false })
  const arrow = (key: string) => sort?.key === key ? (sort.descending ? ' ↓' : ' ↑') : ''
  const statusSelect = (row: SignupRow) => <select aria-label={t('Status')} value={row.status}
    onChange={changeEvent => void change(row, { status: changeEvent.target.value as RegistrationStatus })}>
    {(Object.keys(STATUS_LABELS) as RegistrationStatus[]).map(status => <option key={status} value={status}>{t(STATUS_LABELS[status])}</option>)}
  </select>
  const paidBox = (row: SignupRow) => <input type="checkbox" aria-label={t('Paid')} checked={Boolean(row.paid)} onChange={changeEvent => void change(row, { paid: changeEvent.target.checked })} />

  return <section className="heritage-people heritage-signups">
    <SetStepNav nav={[{ label: t('Sign-ups') }]} />
    <div className="heritage-people__heading">
      <div>
        <h1>{t('Sign-ups')}</h1>
        <p>{t('Who signed up for each event, who paid, and each person’s answers.')}</p>
      </div>
    </div>
    {events.length === 0 ? <p>{t('No event takes sign-ups yet. Open an event, go to its Sign-ups tab, and choose how people sign up.')}</p> : <>
      <div className="heritage-signups__bar">
        <label>{t('Event')}
          <select value={eventId ?? ''} onChange={changeEvent => setEventId(Number(changeEvent.target.value) || null)}>
            {events.map(item => <option key={item.id} value={item.id}>
              {item.title}{item.startsAt ? ` · ${when(item.startsAt)}` : ''}{item.mode === 'zeffy' ? ' · Zeffy' : item.mode === 'off' ? ` · ${t('sign-up off')}` : ''}{item.cancelled ? ` · ${t('Cancelled')}` : ''}
            </option>)}
          </select>
        </label>
        {event && <a href={`/admin/collections/events/${event.id}`}>{t('Edit the event and its form')}</a>}
        {event && <a href={`/events/${event.id}`} target="_blank" rel="noopener noreferrer">{t('Open the public sign-up page')}</a>}
      </div>
      {event && rows && <dl className="heritage-signups__totals">
        <div><dt>{t('People signed up')}</dt><dd>{confirmedPeople}{settings?.capacity ? ` / ${settings.capacity}` : ''}</dd></div>
        {waitlistPeople > 0 && <div><dt>{t('On the waitlist')}</dt><dd>{waitlistPeople}</dd></div>}
        {(collectedCents > 0 || dueCents > 0) && <div><dt>{t('Marked paid')}</dt><dd>{formatMoney(collectedCents, currency)}</dd></div>}
        {dueCents > 0 && <div><dt>{t('Not yet paid')}</dt><dd>{formatMoney(dueCents, currency)}</dd></div>}
      </dl>}
      {event && <div className="heritage-signups__tools">
        <div className="heritage-signups__views" role="tablist">
          <button type="button" role="tab" aria-selected={view === 'signups'} onClick={() => setView('signups')}>{t('Sign-ups')}</button>
          <button type="button" role="tab" aria-selected={view === 'people'} onClick={() => setView('people')}>{t('Each person')}</button>
        </div>
        <input type="search" aria-label={t('Search')} placeholder={t('Search names, emails, answers…')} value={search} onChange={changeEvent => setSearch(changeEvent.target.value)} />
        <select aria-label={t('Status')} value={statusFilter} onChange={changeEvent => setStatusFilter(changeEvent.target.value as StatusFilter)}>
          <option value="active">{t('Confirmed and waitlist')}</option><option value="confirmed">{t('Confirmed')}</option>
          <option value="waitlisted">{t('Waitlist')}</option><option value="cancelled">{t('Cancelled')}</option><option value="all">{t('Everyone')}</option>
        </select>
        <select aria-label={t('Paid')} value={paidFilter} onChange={changeEvent => setPaidFilter(changeEvent.target.value as PaidFilter)}>
          <option value="all">{t('Paid or not')}</option><option value="paid">{t('Paid')}</option><option value="unpaid">{t('Not paid')}</option>
        </select>
        <span className="heritage-signups__spacer" />
        {settings && event.mode !== 'zeffy' && <button type="button" onClick={() => { setEditing('new'); setOpen(null) }}>{t('Add a sign-up')}</button>}
        {event.mode === 'zeffy' && <button type="button" disabled={importing} onClick={() => void importZeffy()}>{importing ? t('Asking Zeffy…') : t('Bring in Zeffy orders')}</button>}
        <a href={`/api/community/calendar/events/${event.id}/registrations.csv`}>{t('Spreadsheet')}</a>
        <a href={`/api/community/calendar/events/${event.id}/registrations.csv?view=people`}>{t('Roster (one row per person)')}</a>
      </div>}
      {notice && <p role="status" className="heritage-registration-settings__hint">{notice}</p>}
      {error && <p role="alert" className="heritage-registration-settings__error">{error}</p>}
      {editing === 'new' && settings && event && <SignupEditor eventId={event.id} settings={settings} onDone={() => { setEditing(null); void load() }} />}
      {event && rows === null && !error && <p>{t('Loading…')}</p>}
      {rows && rows.length === 0 && <p>{t('No one has signed up yet.')}</p>}
      {rows && rows.length > 0 && shown.length === 0 && <p>{t('No sign-ups match.')}</p>}

      {rows && shown.length > 0 && view === 'signups' && <div className="heritage-registrations-panel heritage-registrations-panel__table"><table>
        <thead><tr><th>{t('Reference')}</th><th>{t('Name')}</th><th>{t('Contact')}</th><th>{t('People')}</th><th>{t('Status')}</th>
          <th>{t('Due')}</th><th>{t('Paid')}</th><th>{t('Payment note')}</th><th /></tr></thead>
        <tbody>{shown.map(row => <Fragment key={row.id}>
          <tr className={row.status === 'cancelled' ? 'is-cancelled' : undefined}>
            <td><button type="button" className="heritage-registrations-panel__link" aria-expanded={open === row.id}
              onClick={() => { setOpen(open === row.id ? null : row.id); setEditing(null) }}>{registrationReference(row.id)}</button></td>
            <td>{row.name}{(row.people ?? []).length > 0 && <small className="heritage-signups__people">
              {(row.people ?? []).map(person => personSummary(person)).filter(Boolean).join(' / ')}</small>}</td>
            <td>{row.email ? <a href={`mailto:${row.email}`}>{row.email}</a> : '—'}{row.phone ? <><br />{row.phone}</> : null}</td>
            <td>{row.partySize}</td>
            <td>{statusSelect(row)}</td>
            <td>{row.amountDueCents ? formatMoney(row.amountDueCents, currency) : '—'}</td>
            <td>{paidBox(row)}</td>
            <td><input key={row.paidNote || ''} aria-label={t('Payment note')} defaultValue={row.paidNote || ''} maxLength={200}
              onBlur={blurEvent => { if (blurEvent.target.value !== (row.paidNote || '')) void change(row, { paidNote: blurEvent.target.value }) }} /></td>
            <td className="heritage-signups__actions">
              {settings && !row.zeffyPaymentId && <button type="button" onClick={() => { setOpen(row.id); setEditing(row.id) }}>{t('Edit')}</button>}
              <button type="button" onClick={() => void remove(row)}>{t('Delete')}</button>
            </td>
          </tr>
          {open === row.id && <tr className="heritage-registrations-panel__answers"><td colSpan={9}>
            {editing === row.id && settings ? <SignupEditor eventId={event!.id} settings={settings} row={row} onDone={() => { setEditing(null); void load() }} /> : <>
              {(row.people ?? []).length > 0 && <ol className="heritage-registrations-panel__people">
                {row.people!.map((person, index) => <li key={index}>{personSummary(person) || '—'}</li>)}</ol>}
              {(row.answers ?? []).length > 0 && <dl>{row.answers!.map(answer => <div key={answer.id}><dt>{answer.label}</dt><dd>{answerText(answer.value)}</dd></div>)}</dl>}
              <small>{t('Signed up {date}', { date: new Date(row.createdAt).toLocaleString() })}{row.zeffyPaymentId ? ` · ${t('From Zeffy')}` : ''}</small>
            </>}
          </td></tr>}
        </Fragment>)}</tbody>
      </table></div>}

      {rows && shown.length > 0 && view === 'people' && <div className="heritage-registrations-panel heritage-registrations-panel__table"><table>
        <thead><tr><th>#</th>
          {perPerson.map(question => <th key={question.id}><button type="button" className="heritage-registrations-panel__link" onClick={() => sortBy(question.id)}>
            {question.label}{arrow(question.id)}</button></th>)}
          <th><button type="button" className="heritage-registrations-panel__link" onClick={() => sortBy('#signed-up-by')}>{t('Signed up by')}{arrow('#signed-up-by')}</button></th>
          <th>{t('Reference')}</th><th>{t('Status')}</th><th>{t('Paid')}</th></tr></thead>
        <tbody>{people.map((person, position) => <tr key={person.key} className={person.row.status === 'cancelled' ? 'is-cancelled' : undefined}>
          <td>{position + 1}</td>
          {perPerson.map(question => <td key={question.id}>{answerText(person.values[question.id] as never) || '—'}</td>)}
          <td>{person.row.name}{Number(person.row.partySize) > 1 ? <small> · {t('person {number} of {count}', { number: person.index + 1, count: person.row.partySize })}</small> : null}</td>
          <td>{registrationReference(person.row.id)}</td>
          <td>{t(STATUS_LABELS[person.row.status])}</td>
          <td>{person.row.paid ? '✓' : '—'}</td>
        </tr>)}</tbody>
      </table>
      {perPerson.length === 0 && <p className="heritage-registration-settings__hint">{t('This form asks nothing for each person. Add questions asked “for each person” (such as name and age) to see them here.')}</p>}
      </div>}
    </>}
  </section>
}
