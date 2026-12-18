'use client'

import { useState } from 'react'
import { PeopleCount, QuestionInput, resizePeople } from '../../packages/calendar-ui/RegistrationQuestions.jsx'
import {
  amountDueCents, formatMoney, questionAsked, registrationReference,
  type RegistrationAnswer, type RegistrationPerson, type RegistrationSettings, type RegistrationStatus,
} from '../lib/eventRegistration'
import { useWorkspaceText } from './useWorkspaceText'

export type SignupRow = {
  id: number; status: RegistrationStatus; name: string; email?: string | null; phone?: string | null; partySize: number
  amountDueCents?: number | null; paid?: boolean | null; paidNote?: string | null; answers?: RegistrationAnswer[] | null
  people?: RegistrationPerson[] | null; zeffyPaymentId?: string | null; createdAt: string
}
type Answers = Record<string, unknown>

/**
 * Add someone by hand (signed up in person or by phone), or fix a sign-up's details. Email and
 * answers are optional here; the amount due follows the event's price and family pricing.
 */
export default function SignupEditor({ eventId, settings, row, onDone }: { eventId: string | number; settings: RegistrationSettings; row?: SignupRow; onDone: () => void }) {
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
  // Questions in a section these answers hide, and follow-ups not asked, are left out (the server drops their answers).
  const signupQuestions = settings.questions.filter(question => !question.perPerson && questionAsked(question, settings, answers))
  const personQuestions = settings.questions.filter(question => question.perPerson)
  const askedOf = (person: Answers) => personQuestions.filter(question => questionAsked(question, settings, answers, person))
  const fieldMessage = (field: string) => problem?.field === field ? problem.message : null
  const dueCents = amountDueCents(settings, answers, partySize)
  const due = dueCents ? formatMoney(dueCents, settings.currency) : ''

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
      <PeopleCount value={partySize} max={20} onChange={setPartySize} label={t('People')} className="heritage-signup-editor__count"
        hint={due ? <small>{t('Amount due: {amount}', { amount: due })}</small> : null} />
    </div>
    {signupQuestions.map(question => <QuestionInput key={question.id} question={{ ...question, required: false }} value={answers[question.id]}
      onChange={value => setAnswers(current => ({ ...current, [question.id]: value }))} error={fieldMessage(question.id)} />)}
    {personQuestions.length > 0 && resizePeople(people, partySize).map((person, index) => <fieldset key={index} className="heritage-registrations-panel__person">
      <legend>{t('Person {number}', { number: index + 1 })}</legend>
      {askedOf(person).map(question => <QuestionInput key={question.id} question={{ ...question, required: false }} name={`edit-${row?.id ?? 'new'}-${index}-${question.id}`}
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
