import { useMemo, useState } from 'react'
import { PeopleCount, QuestionInput, resizePeople } from '../../vendor/calendar-ui/RegistrationQuestions.jsx'
import { questionAsked } from '../../vendor/calendar-ui/registrationLogic.js'
import { partyTotalCents, priceFor } from '../../vendor/calendar-ui/registrationPricing.js'
import '../../vendor/calendar-ui/calendar.css'
import { churchApi } from '../lib/church.js'
import { money } from '../lib/format.js'
import { failureText } from '../lib/toast.js'

// An organizer corrects one sign-up: a missing last name, a wrong answer, one person more. Nothing
// but the name has to be filled in, and what the sign-up owes follows its answers, as on the form.

const MOST_PEOPLE = 20

/** The form's questions, with the choices these people picked before the organizer reworded them. */
export function questionsFor(form, entry) {
  const given = [entry.answers, ...entry.people]
  return form.questions.map(question => {
    if (question.type !== 'choice' && question.type !== 'choices') return { ...question, required: false }
    const earlier = given.flatMap(answers => answers[question.id] ?? []).filter(value => typeof value === 'string' && value && !question.options.includes(value))
    return { ...question, required: false, options: [...question.options, ...new Set(earlier)] }
  })
}

/** What a sign-up with these answers owes, in cents. */
export const amountDue = (form, answers, partySize) => partyTotalCents(priceFor(form, answers), partySize)

export default function SignupEdit({ row, form, currency, onSaved, onCancel }) {
  const [details, setDetails] = useState({ name: row.name, email: row.email || '', phone: row.phone || '' })
  const [partySize, setPartySize] = useState(row.partySize)
  const [answers, setAnswers] = useState(row.entry.answers)
  const [people, setPeople] = useState(row.entry.people)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState(null)
  const questions = useMemo(() => questionsFor(form, row.entry), [form, row.entry])
  const party = resizePeople(people, partySize)
  const once = questions.filter(question => !question.perPerson && questionAsked(question, form, answers))
  const each = questions.filter(question => question.perPerson)
  const due = amountDue(form, answers, partySize)
  const before = Number(row.amountDueCents) || 0
  const wrong = field => problem?.field === field ? problem.message : null
  const placed = problem?.field && (['name', 'email', 'phone'].includes(problem.field) || once.some(question => question.id === problem.field) || problem.field.startsWith('people.'))

  const save = async event => {
    event.preventDefault()
    setSaving(true); setProblem(null)
    try {
      await churchApi(`community/registrations/${encodeURIComponent(row.id)}`, { method: 'PATCH', body: { ...details, partySize, answers, people: party } })
      await onSaved()
    } catch (reason) { setProblem({ message: failureText(reason), field: reason?.field }); setSaving(false) }
  }
  const detail = (key, label, props) => <label className="field"><span>{label}</span>
    <input value={details[key]} onChange={event => setDetails({ ...details, [key]: event.target.value })} {...props} />
    {wrong(key) && <span className="error" role="alert">{wrong(key)}</span>}</label>

  return <form className="signup-edit" aria-label={`Edit ${row.name}’s sign-up`} onSubmit={save}>
    {detail('name', 'Name', { required: true, maxLength: 120, autoComplete: 'off' })}
    {detail('email', 'Email', { type: 'email', maxLength: 254, autoComplete: 'off' })}
    {detail('phone', 'Phone', { type: 'tel', maxLength: 40, autoComplete: 'off' })}
    <div className="church-signup signup-edit__questions">
      {(form.maxPartySize > 1 || row.partySize > 1) && <PeopleCount value={partySize} max={MOST_PEOPLE} onChange={setPartySize} label="People" />}
      {each.length > 0 && party.map((person, index) => <fieldset key={index} className="signup-edit__person">
        <legend>Person {index + 1}</legend>
        {each.filter(question => questionAsked(question, form, answers, person)).map(question => <QuestionInput key={question.id} question={question}
          name={`edit-${row.id}-${index}-${question.id}`} value={person[question.id]} error={wrong(`people.${index}.${question.id}`)}
          onChange={value => setPeople(party.map((item, at) => at === index ? { ...item, [question.id]: value } : item))} />)}
      </fieldset>)}
      {once.map(question => <QuestionInput key={question.id} question={question} name={`edit-${row.id}-${question.id}`} value={answers[question.id]}
        error={wrong(question.id)} onChange={value => setAnswers({ ...answers, [question.id]: value })} />)}
    </div>
    {(due > 0 || before > 0) && <p className="signup-edit__due" role="status">Amount due: {money(due, currency)}
      {due !== before && <span className="muted"> (was {money(before, currency)}{row.paid ? ', marked paid' : ''})</span>}</p>}
    {problem && !placed && <p className="error" role="alert">{problem.message}</p>}
    <div className="signup__actions">
      <button type="submit" className="button button--primary" disabled={saving || !details.name.trim()}>{saving ? 'Saving…' : 'Save'}</button>
      <button type="button" className="button" disabled={saving} onClick={onCancel}>Cancel</button>
    </div>
  </form>
}
