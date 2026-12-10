'use client'

import { useDocumentInfo, useFormFields } from '@payloadcms/ui'
import { Fragment, useCallback, useEffect, useState } from 'react'
import { QuestionInput, resizePeople } from '../../packages/calendar-ui/RegistrationQuestions.jsx'
import {
  answerText, formatMoney, personSummary, registrationAmountCents, registrationReference, storedRegistrationSettings,
  type RegistrationAnswer, type RegistrationPerson, type RegistrationSettings, type RegistrationStatus,
} from '../lib/eventRegistration'
import { useWorkspaceText } from './useWorkspaceText'

type Row = {
  id: number; status: RegistrationStatus; name: string; email?: string | null; phone?: string | null; partySize: number
  amountDueCents?: number | null; paid?: boolean | null; paidNote?: string | null; answers?: RegistrationAnswer[] | null
  people?: RegistrationPerson[] | null; zeffyPaymentId?: string | null; createdAt: string
}
type Answers = Record<string, unknown>

const STATUS_LABELS: Record<RegistrationStatus, string> = { confirmed: 'Confirmed', waitlisted: 'Waitlist', cancelled: 'Cancelled' }

// Organizer view on the event's edit page: who signed up, who paid, export.
export default function EventRegistrationsPanel() {
  const t = useWorkspaceText()
  const { id, savedDocumentData } = useDocumentInfo()
  const settings = useFormFields(([fields]) => fields.registration?.value) as { enabled?: boolean; capacity?: number | null; currency?: string } | null
  const zeffyUrl = useFormFields(([fields]) => fields.zeffyUrl?.value) as string | null
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState<number | null>(null)
  // The server reads the saved form link, so a changed, unsaved link has to be saved first.
  const modified = (zeffyUrl || null) !== ((savedDocumentData?.zeffyUrl as string | null | undefined) || null)
  const [importing, setImporting] = useState(false)
  const [imported, setImported] = useState('')
  // Adding someone by hand ('new') or fixing a sign-up (its id); the server checks against the saved form.
  const [editing, setEditing] = useState<'new' | number | null>(null)
  const saved = storedRegistrationSettings(savedDocumentData?.registration)

  const load = useCallback(async () => {
    if (!id) return
    setError('')
    try {
      const response = await fetch(`/api/event-registrations?where[event][equals]=${encodeURIComponent(String(id))}&limit=1000&sort=createdAt&depth=0`, { credentials: 'same-origin', cache: 'no-store' })
      const result = await response.json()
      if (!response.ok) throw new Error(result.errors?.[0]?.message || 'Could not load sign-ups.')
      setRows(result.docs)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load sign-ups.') }
  }, [id])
  useEffect(() => { void load() }, [load])

  const change = async (row: Row, data: Partial<Row>) => {
    setRows(current => current?.map(item => item.id === row.id ? { ...item, ...data } : item) ?? null)
    const response = await fetch(`/api/event-registrations/${row.id}`, { method: 'PATCH', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
    if (!response.ok) { setError(t('Could not save. Reloading the list.')); void load() }
  }

  // Orders placed before Zeffy was connected (or a notification that never came) are fetched from Zeffy.
  const importZeffy = async () => {
    setImporting(true); setImported(''); setError('')
    try {
      const response = await fetch(`/api/community/zeffy/events/${encodeURIComponent(String(id))}/import`, { method: 'POST', credentials: 'same-origin', cache: 'no-store' })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result.error || t('Could not reach Zeffy. Try again in a few minutes.'))
      setImported(result.total
        ? t('From Zeffy: {created} added, {updated} already here, {skipped} not added (cancelled, failed or without an email).', result)
        : t('Zeffy has no orders for this form yet.'))
      await load()
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) } finally { setImporting(false) }
  }

  // Zeffy orders land here too, so the list shows for an event with a Zeffy form even without our own form.
  if (!id || (!settings?.enabled && !zeffyUrl)) return null
  const currency = settings?.currency || 'USD'
  const active = rows?.filter(row => row.status !== 'cancelled') ?? []
  const confirmedPeople = active.filter(row => row.status === 'confirmed').reduce((sum, row) => sum + Number(row.partySize), 0)
  const waitlistPeople = active.filter(row => row.status === 'waitlisted').reduce((sum, row) => sum + Number(row.partySize), 0)
  const dueCents = active.filter(row => row.status === 'confirmed' && !row.paid).reduce((sum, row) => sum + Number(row.amountDueCents || 0), 0)

  return <div className="field-type heritage-registrations-panel">
    <h3>{t('Sign-ups')}</h3>
    <p>
      {t('{count} people registered', { count: confirmedPeople })}{settings?.capacity ? ` / ${settings.capacity}` : ''}
      {waitlistPeople ? ` · ${t('{count} on the waitlist', { count: waitlistPeople })}` : ''}
      {dueCents ? ` · ${t('{amount} not yet marked paid', { amount: formatMoney(dueCents, currency) })}` : ''}
    </p>
    <p className="heritage-registrations-panel__actions">
      <a href={`/api/community/calendar/events/${encodeURIComponent(String(id))}/registrations.csv`}>{t('Download spreadsheet (CSV)')}</a>
      {saved?.questions.some(question => question.perPerson) && <>{' · '}
        <a href={`/api/community/calendar/events/${encodeURIComponent(String(id))}/registrations.csv?view=people`}>{t('Download roster: one row per person (CSV)')}</a></>}
      {saved?.enabled && <>{' · '}<button type="button" onClick={() => setEditing('new')}>{t('Add a sign-up')}</button></>}
      {' · '}<a href={`/events/${encodeURIComponent(String(id))}`} target="_blank" rel="noopener noreferrer">{t('Open the public sign-up page')}</a>
      {' · '}<button type="button" onClick={() => void load()}>{t('Refresh')}</button>
      {zeffyUrl && <>{' · '}<button type="button" disabled={importing || modified} onClick={() => void importZeffy()}
        title={modified ? t('Save the event first.') : undefined}>{importing ? t('Asking Zeffy…') : t('Bring in Zeffy orders')}</button></>}
    </p>
    {zeffyUrl && modified && <p className="heritage-registration-settings__hint">{t('Save the event before bringing in Zeffy orders.')}</p>}
    {imported && <p role="status" className="heritage-registration-settings__hint">{imported}</p>}
    {error && <p role="alert" className="heritage-registration-settings__error">{error}</p>}
    {editing === 'new' && saved && <SignupEditor eventId={id} settings={saved} onDone={() => { setEditing(null); void load() }} />}
    {rows === null && !error && <p>{t('Loading…')}</p>}
    {rows?.length === 0 && <p>{t('No one has signed up yet.')}</p>}
    {rows && rows.length > 0 && <div className="heritage-registrations-panel__table"><table>
      <thead><tr><th>{t('Reference')}</th><th>{t('Name')}</th><th>{t('Contact')}</th><th>{t('People')}</th><th>{t('Status')}</th><th>{t('Due')}</th><th>{t('Paid')}</th><th>{t('Payment note')}</th></tr></thead>
      <tbody>{rows.map(row => <Fragment key={row.id}>
        <tr className={row.status === 'cancelled' ? 'is-cancelled' : undefined}>
          <td><button type="button" className="heritage-registrations-panel__link" onClick={() => setOpen(open === row.id ? null : row.id)}
            aria-expanded={open === row.id}>{registrationReference(row.id)}</button></td>
          <td>{row.name}</td>
          <td>{row.email ? <a href={`mailto:${row.email}`}>{row.email}</a> : '—'}{row.phone ? <><br />{row.phone}</> : null}</td>
          <td>{row.partySize}</td>
          <td><select aria-label={t('Status')} value={row.status} onChange={event => void change(row, { status: event.target.value as RegistrationStatus })}>
            {(Object.keys(STATUS_LABELS) as RegistrationStatus[]).map(status => <option key={status} value={status}>{t(STATUS_LABELS[status])}</option>)}
          </select></td>
          <td>{row.amountDueCents ? formatMoney(row.amountDueCents, currency) : '—'}</td>
          <td><input type="checkbox" aria-label={t('Paid')} checked={Boolean(row.paid)} onChange={event => void change(row, { paid: event.target.checked })} /></td>
          <td><input aria-label={t('Payment note')} defaultValue={row.paidNote || ''} maxLength={200}
            onBlur={event => { if (event.target.value !== (row.paidNote || '')) void change(row, { paidNote: event.target.value }) }} /></td>
        </tr>
        {open === row.id && <tr className="heritage-registrations-panel__answers"><td colSpan={8}>
          {editing === row.id && saved ? <SignupEditor eventId={id} settings={saved} row={row} onDone={() => { setEditing(null); void load() }} /> : <>
            {(row.people ?? []).length > 0 && <ol className="heritage-registrations-panel__people">
              {row.people!.map((person, index) => <li key={index}>{personSummary(person) || '—'}</li>)}</ol>}
            {(row.answers ?? []).length ? <dl>{row.answers!.map(answer => <div key={answer.id}><dt>{answer.label}</dt><dd>{answerText(answer.value)}</dd></div>)}</dl>
              : !(row.people ?? []).length && <p>{t('No answers to extra questions.')}</p>}
            <small>{t('Signed up {date}', { date: new Date(row.createdAt).toLocaleString() })}</small>
            {saved && !row.zeffyPaymentId && <p><button type="button" onClick={() => setEditing(row.id)}>{t('Edit this sign-up')}</button></p>}
          </>}
        </td></tr>}
      </Fragment>)}</tbody>
    </table></div>}
  </div>
}

/**
 * Add someone by hand (signed up in person or by phone), or fix a sign-up's details. Email and
 * answers are optional here; the amount due follows the event's price and family pricing.
 */
function SignupEditor({ eventId, settings, row, onDone }: { eventId: string | number; settings: RegistrationSettings; row?: Row; onDone: () => void }) {
  const t = useWorkspaceText()
  const answersOf = (list: RegistrationAnswer[] | null | undefined): Answers => Object.fromEntries((list ?? []).map(answer => [answer.id, answer.value]))
  const [name, setName] = useState(row?.name ?? '')
  const [email, setEmail] = useState(row?.email ?? '')
  const [phone, setPhone] = useState(row?.phone ?? '')
  const [partySize, setPartySize] = useState(row?.partySize ?? 1)
  const [answers, setAnswers] = useState<Answers>(answersOf(row?.answers))
  const [people, setPeople] = useState<Answers[]>((row?.people ?? []).map(person => answersOf(person.answers)))
  const [status, setStatus] = useState<'confirmed' | 'waitlisted'>('confirmed')
  const [paid, setPaid] = useState(false)
  const [paidNote, setPaidNote] = useState('')
  const [sendEmail, setSendEmail] = useState(true)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ message: string; field?: string } | null>(null)
  const signupQuestions = settings.questions.filter(question => !question.perPerson)
  const personQuestions = settings.questions.filter(question => question.perPerson)
  const fieldMessage = (field: string) => problem?.field === field ? problem.message : null
  const due = settings.priceCents ? formatMoney(registrationAmountCents(settings, partySize), settings.currency) : ''

  const save = async () => {
    setBusy(true); setProblem(null)
    const body = { name, email, phone, partySize, answers, people: resizePeople(people, partySize),
      ...(row ? {} : { status, paid, paidNote, sendEmail: sendEmail && Boolean(email.trim()) }) }
    try {
      const response = await fetch(row ? `/api/community/registrations/${row.id}` : `/api/community/calendar/events/${encodeURIComponent(String(eventId))}/registrations`, {
        method: row ? 'PATCH' : 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) { setProblem({ message: result.error || t('Could not save. Please try again.'), field: result.field }); return }
      onDone()
    } catch { setProblem({ message: t('Could not save. Please try again.') }) } finally { setBusy(false) }
  }

  return <div className="heritage-registration-settings heritage-registrations-panel__editor church-signup-fields">
    <h4>{row ? t('Edit sign-up {reference}', { reference: registrationReference(row.id) }) : t('Add a sign-up')}</h4>
    <div className="heritage-registration-settings__grid">
      <label>{t('Name')} *<input value={name} maxLength={120} onChange={event => setName(event.target.value)} />
        {fieldMessage('name') && <span className="heritage-registration-settings__error">{fieldMessage('name')}</span>}</label>
      <label>{t('Email (optional)')}<input type="email" value={email} maxLength={254} onChange={event => setEmail(event.target.value)} />
        {fieldMessage('email') && <span className="heritage-registration-settings__error">{fieldMessage('email')}</span>}</label>
      <label>{t('Phone (optional)')}<input type="tel" value={phone} maxLength={40} onChange={event => setPhone(event.target.value)} /></label>
      <label>{t('People')}<input type="number" min={1} max={20} value={partySize}
        onChange={event => setPartySize(Math.max(1, Math.min(20, Number(event.target.value) || 1)))} />
        {due && <small>{t('Amount due: {amount}', { amount: due })}</small>}</label>
    </div>
    {signupQuestions.map(question => <QuestionInput key={question.id} question={{ ...question, required: false }} value={answers[question.id]}
      onChange={value => setAnswers(current => ({ ...current, [question.id]: value }))} error={fieldMessage(question.id)} />)}
    {personQuestions.length > 0 && resizePeople(people, partySize).map((person, index) => <fieldset key={index} className="heritage-registrations-panel__person">
      <legend>{t('Person {number}', { number: index + 1 })}</legend>
      {personQuestions.map(question => <QuestionInput key={question.id} question={{ ...question, required: false }} name={`edit-${row?.id ?? 'new'}-${index}-${question.id}`}
        value={person[question.id]} error={fieldMessage(`people.${index}.${question.id}`)}
        onChange={value => setPeople(current => resizePeople(current, Math.max(current.length, index + 1)).map((item, at) => at === index ? { ...item, [question.id]: value } : item))} />)}
    </fieldset>)}
    {!row && <div className="heritage-registration-settings__grid">
      <label>{t('Status')}<select value={status} onChange={event => setStatus(event.target.value as 'confirmed' | 'waitlisted')}>
        <option value="confirmed">{t('Confirmed')}</option><option value="waitlisted">{t('Waitlist')}</option></select></label>
      <label className="heritage-registration-settings__toggle"><input type="checkbox" checked={paid} onChange={event => setPaid(event.target.checked)} />{t('Paid')}</label>
      <label>{t('Payment note')}<input value={paidNote} maxLength={200} onChange={event => setPaidNote(event.target.value)} placeholder={t('For example: cash at the door')} /></label>
      <label className="heritage-registration-settings__toggle"><input type="checkbox" checked={sendEmail && Boolean(email.trim())} disabled={!email.trim()}
        onChange={event => setSendEmail(event.target.checked)} />{t('Email them a confirmation')}</label>
    </div>}
    {problem && !['name', 'email'].includes(problem.field || '') && <p role="alert" className="heritage-registration-settings__error">{problem.message}</p>}
    <p className="heritage-registration-settings__row">
      <button type="button" disabled={busy || !name.trim()} onClick={() => void save()}>{busy ? t('Saving…') : row ? t('Save changes') : t('Add sign-up')}</button>
      <button type="button" disabled={busy} onClick={onDone}>{t('Cancel')}</button>
    </p>
  </div>
}
