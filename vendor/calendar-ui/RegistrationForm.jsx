'use client'
// The event sign-up form, shared by the church website and the libre.church app. Both pass
// their own `api` (the website calls its own server; the app calls the church's server with
// the member's sign-in), so the form, its wording and its pricing stay the same everywhere.
import { useEffect, useRef, useState } from 'react'
import { partyTotalCents, priceFor } from './registrationPricing.js'
import { PeopleCount, QuestionInput, resizePeople } from './RegistrationQuestions.jsx'
import { formSections, localizedForm, questionAsked, questionsBySection, sectionShown } from './registrationLogic.js'
import { publicText, usePublicLanguage } from './registrationText.js'
import './calendar.css'

/** The website's way to call its own server: same origin, under /api. */
export async function websiteApi(path, { method = 'GET', body } = {}) {
  const response = await fetch(`/api/${path.replace(/^\/+/, '')}`, {
    method, credentials: 'same-origin', cache: 'no-store',
    ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  })
  return { ok: response.ok, status: response.status, data: await response.json().catch(() => ({})) }
}

const openInPlace = url => { window.location.href = url }
const form0 = loaded => loaded?.form ?? { questions: [] }

/** Consecutive questions grouped by whether they are asked once or for each person. */
const runsOf = questions => questions.reduce((runs, question) => {
  const last = runs[runs.length - 1]
  if (last && last.perPerson === question.perPerson) last.questions.push(question)
  else runs.push({ perPerson: question.perPerson, questions: [question] })
  return runs
}, [])

/** A per-person question that simply asks the person's name ("Name", "Имя"), not someone else's ("Child’s name"). */
const isOwnNameQuestion = question => question.perPerson && question.type === 'text'
  && /^\s*((your|full|first)\s+)?name\s*$|^\s*(ваше\s+)?имя\s*$|^\s*(ваше\s+)?ім['’ʼ]?я\s*$/i.test(question.label)

const money = (cents, currency) => {
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD' }).format(cents / 100) }
  catch { return (cents / 100).toFixed(2) }
}


/** "Pay online": straight to the Checkout page just opened, or (from the private link) a new one. */
function PayOnline({ payment, token, text, api, openUrl }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const start = async () => {
    if (payment.checkoutUrl) { openUrl(payment.checkoutUrl); return }
    setBusy(true); setFailed(false)
    try {
      const result = await api('community/registrations/pay', { method: 'POST', body: { token } })
      if (!result.ok || !result.data.url) throw new Error(result.data.error)
      openUrl(result.data.url)
    } catch { setFailed(true) } finally { setBusy(false) }
  }
  if (!payment.checkoutUrl && !token) return null
  return <div className="church-signup__online">
    <button type="button" className="church-signup__pay" disabled={busy} onClick={() => void start()}>{text.payOnline(payment.amount)}</button>
    <small>{text.payOnlineHint}</small>
    {payment.testMode && <p className="church-signup__notice">{text.testPayment}</p>}
    {failed && <p role="alert" className="church-signup__field-error">{text.payOnlineFailed}</p>}
  </div>
}

export function PaymentBox({ payment, text, token, api = websiteApi, openUrl = openInPlace }) {
  const others = payment.options.filter(option => option.kind !== 'stripe')
  const online = payment.online && (payment.checkoutUrl || token)
  return <div className="church-signup__payment">
    <p className="church-signup__amount">{text.amountDue(payment.amount)}{payment.breakdown ? <small> ({payment.breakdown})</small> : null}</p>
    {online && <PayOnline payment={payment} token={token} text={text} api={api} openUrl={openUrl} />}
    {online && others.length > 0 && <p>{text.orPayAnotherWay}</p>}
    {others.length > 0 && <ul>{others.map((option, index) => <li key={index}>
      <strong>{option.label}</strong>{' '}
      {option.url ? <a href={option.url} target="_blank" rel="noopener noreferrer">{option.handle}</a> : <span>{option.handle}</span>}
      {option.kind === 'zelle' && <small> — {text.zelleHint}</small>}
      {option.kind === 'venmo' && <small> — {text.enterAmount(payment.amount)}</small>}
    </li>)}</ul>}
    {payment.instructions && <p className="church-signup__instructions">{payment.instructions}</p>}
    {(others.length > 0 || online) && <p>{text.paymentNote(payment.reference)}</p>}
  </div>
}

function PriceLine({ price, text }) {
  if (!price) return null
  const people = price.people || []
  const varies = people.length > 1 && people.some(step => step.cents !== people[0].cents)
  return <p className="church-signup__price">{varies
    ? text.priceSteps(people.map(step => ({ amount: step.amount, free: step.cents === 0 })))
    : text.price(price.amount)}</p>
}

/**
 * The sign-up form for one event. `api(path, { method, body })` resolves to { ok, status, data };
 * `openUrl` opens payment pages (the app opens them outside itself).
 */
export default function RegistrationForm({ eventId, api = websiteApi, openUrl = openInPlace }) {
  const [language, setLanguage, languages] = usePublicLanguage()
  const text = publicText(language)
  const [loaded, setLoaded] = useState(null)
  const [missing, setMissing] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [partySize, setPartySize] = useState(1)
  const [answers, setAnswers] = useState({})
  // One answers object per person, for the questions asked about each person.
  const [people, setPeople] = useState([{}])
  const [website, setWebsite] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [result, setResult] = useState(null)
  const done = useRef(null)
  // Person 1's "Name" follows "Your name" until someone types a different one there.
  const followed = useRef('')
  const ownName = loaded?.form.questions.find(isOwnNameQuestion) ?? null
  useEffect(() => {
    if (!ownName) return
    const current = people[0]?.[ownName.id] ?? ''
    if (current !== followed.current) return
    followed.current = name
    if (current !== name) setPeople(list => [{ ...(list[0] || {}), [ownName.id]: name }, ...list.slice(1)])
    // Only "Your name" changing should copy it over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, ownName])
  // On a phone the form is long: show the confirmation from its top.
  useEffect(() => { if (result) done.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }) }, [result])
  // Back from Stripe's payment page (?payment=done or ?payment=cancelled).
  const [returned, setReturned] = useState(null)
  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get('payment')
    if (value === 'done' || value === 'cancelled') setReturned(value)
  }, [])

  const path = `community/calendar/events/${encodeURIComponent(String(eventId))}/registration`
  useEffect(() => {
    let active = true
    api(path).then(response => {
      if (!active) return
      if (response.status === 404) { setMissing(true); return }
      if (!response.ok) throw new Error(response.data.error)
      setLoaded(response.data)
      const prefill = response.data.prefill
      if (prefill) { setName(current => current || prefill.name); setEmail(current => current || prefill.email) }
    }).catch(() => { if (active) setError({ message: text.loadFailed }) })
    return () => { active = false }
    // The form depends on neither the display language nor a new `api` function from the same caller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path])

  if (missing) return null
  if (!loaded) return error ? <p role="alert">{error.message}</p> : null
  const { availability } = loaded
  // The organizer's questions in the visitor's language, where they wrote it.
  const form = localizedForm(loaded.form, language)
  const accepting = availability.state === 'open' || availability.state === 'waitlist'

  const submit = async event => {
    event.preventDefault()
    setBusy(true); setError(null)
    try {
      const body = { name, email, phone, partySize, answers, people: resizePeople(people, partySize), language, website }
      const response = await api(path, { method: 'POST', body })
      if (!response.ok) { setError({ message: response.data.error || text.submitFailed, field: response.data.field }); return }
      setResult(response.data)
    } catch {
      setError({ message: text.submitFailed })
    } finally { setBusy(false) }
  }

  const languageSwitch = languages.length > 1 && <p className="church-signup__languages">{languages.map(code =>
    <button key={code} type="button" aria-pressed={code === language} onClick={() => setLanguage(code)}>{publicText(code).languageName}</button>)}</p>

  if (result) {
    const firstText = form0(loaded).questions.find(question => question.perPerson && question.type === 'text')
    const coming = firstText ? resizePeople(people, result.partySize).map(person => String(person[firstText.id] || '').trim()).filter(Boolean) : []
    const waitlisted = result.status === 'waitlisted'
    return <section className={`church-signup church-signup--done${waitlisted ? ' is-waitlisted' : ''}`} aria-live="polite" ref={done}>
    {languageSwitch}
    <div className="church-signup__done-mark" aria-hidden="true">{waitlisted ? '…' : '✓'}</div>
    <h2>{waitlisted ? text.waitlistedTitle : text.confirmedTitle}</h2>
    <p>{waitlisted ? text.waitlistedBody : text.confirmedBody(result.name, result.partySize)}</p>
    <dl className="church-signup__summary">
      <div><dt>{text.reference}</dt><dd><strong>{result.reference}</strong></dd></div>
      {coming.length > 0 && <div><dt>{text.coming}</dt><dd>{coming.join(', ')}</dd></div>}
    </dl>
    {result.payment && <PaymentBox payment={result.payment} text={text} token={result.manageUrl.split('#')[1]} api={api} openUrl={openUrl} />}
    {result.confirmationMessage && <p className="church-signup__instructions">{result.confirmationMessage}</p>}
    <p>{result.emailSent ? text.emailSent : text.noEmail}</p>
    {!result.emailSent && <p><a href={result.manageUrl} target="_blank" rel="noopener">{text.saveLink}</a></p>}
  </section>
  }

  const fieldMessage = field => error?.field === field ? error.message : null
  const fieldError = field => fieldMessage(field) ? <span className="church-signup__field-error" role="alert">{error.message}</span> : null
  const setAnswer = (id, value) => setAnswers(current => ({ ...current, [id]: value }))
  const setPersonAnswer = (index, id, value) => setPeople(current => resizePeople(current, Math.max(current.length, index + 1))
    .map((person, at) => at === index ? { ...person, [id]: value } : person))
  // Follow-up questions appear once their earlier question has the right answer; a section with an
  // "only show if" rule, once the answer it waits for is given.
  const signupQuestions = form.questions.filter(question => !question.perPerson && questionAsked(question, form, answers))
  const personQuestions = form.questions.filter(question => question.perPerson)
  // What this sign-up pays: nothing while its answers hide the Payment section; a price for some answers.
  const due = priceFor(form, answers)
  // With family pricing, each person's section shows what they pay.
  const steps = due?.people || []
  const varies = steps.length > 1 && steps.some(step => step.cents !== steps[0].cents)
  const personPrice = index => varies ? ` · ${steps[Math.min(index, steps.length - 1)].cents === 0 ? text.free : steps[Math.min(index, steps.length - 1)].amount}` : ''
  const knownFields = ['name', 'email', 'phone', 'partySize', ...signupQuestions.map(question => question.id),
    ...resizePeople(people, partySize).flatMap((_, index) => personQuestions.map(question => `people.${index}.${question.id}`))]
  // The organizer's sections; forms saved before sections get the layout they always had.
  const sections = formSections(form)
  const placed = questionsBySection(form.questions, sections)
  const sectionName = kind => ({ about: text.aboutYou, people: text.whoComing, stay: text.stay, payment: text.payment })[kind] || text.questionsTitle
  const shownSections = sections.map(section => ({ section, questions: placed.filter(question => question.section === section.id) }))
    .filter(({ section }) => sectionShown(section, form, answers))
    .filter(({ section, questions }) => section.kind === 'about' || questions.length > 0
      || (section.kind === 'people' && form.maxPartySize > 1) || (section.kind === 'payment' && due))
  // With teams at the event: what their leaders will see, said before anything is sent.
  const seen = loaded.leadersSee ? [
    ...(loaded.leadersSee.phone && form.phone !== 'off' ? [text.phone] : []), ...(loaded.leadersSee.email ? [text.email] : []),
    ...form.questions.filter(question => loaded.leadersSee.questions.includes(question.id)).map(question => question.label.replace(/[\s:?*.]+$/, '')),
  ].join('; ') : ''
  // The price up front only when everyone pays the same way; otherwise the Payment section shows it once it applies.
  const payment = sections.find(section => section.kind === 'payment')
  const upFront = form.price && !form.price.byAnswer && !payment?.showIf ? form.price : null

  const paymentNotice = returned && <p className="church-signup__notice" role="status">{returned === 'done' ? text.paymentDone : text.paymentCancelled}</p>
  if (paymentNotice) return <section className="church-signup" aria-live="polite">{languageSwitch}{paymentNotice}</section>
  return <section className="church-signup" aria-labelledby="church-signup-title">
    {languageSwitch}
    <h2 id="church-signup-title">{text.title}</h2>
    <PriceLine price={upFront} text={text} />
    {availability.spotsLeft !== null && accepting && availability.state === 'open' && <p>{text.spotsLeft(availability.spotsLeft)}</p>}
    {availability.state === 'waitlist' && <p className="church-signup__notice">{text.waitlistNotice}</p>}
    {availability.state === 'full' && <p className="church-signup__notice">{text.full}</p>}
    {availability.state === 'closed' && <p className="church-signup__notice">{text.closed}</p>}
    {availability.state === 'cancelled' && <p className="church-signup__notice">{text.cancelled}</p>}
    {availability.state === 'not-open-yet' && availability.opensAt && <p className="church-signup__notice">{text.opensAt(new Date(availability.opensAt).toLocaleString(language))}</p>}
    {accepting && <form onSubmit={submit}>
      {/* The organizer's sections, numbered and divided by thin lines. A section with nothing to show is left out. */}
      {shownSections.map(({ section, questions }, number) => <section key={section.id} className="church-signup__section">
        <h3><span className="church-signup__num" aria-hidden="true">{number + 1}</span>{section.title || sectionName(section.kind)}</h3>
        {section.kind === 'about' && <>
          <label>{text.name}<input required autoComplete="name" maxLength={120} value={name} onChange={event => setName(event.target.value)} />{fieldError('name')}</label>
          <div className="church-signup__pair">
            <label>{text.email}<input required type="email" autoComplete="email" maxLength={254} value={email} onChange={event => setEmail(event.target.value)} />{fieldError('email')}</label>
            {form.phone !== 'off' && <label><span>{form.phone === 'required' ? text.phone : text.phoneOptional}</span>
              <input type="tel" autoComplete="tel" required={form.phone === 'required'} maxLength={40} value={phone} onChange={event => setPhone(event.target.value)} />{fieldError('phone')}</label>}
          </div>
        </>}
        {section.kind === 'people' && form.maxPartySize > 1 && <PeopleCount value={partySize} max={form.maxPartySize} onChange={setPartySize} label={text.partySize}
          error={fieldError('partySize')} />}
        {section.kind === 'payment' && due && <div className="church-signup__due">
          <p className="church-signup__amount">{text.total(money(partyTotalCents(due, partySize), due.currency), partySize)}</p>
          {form.hasPaymentOptions && <small>{text.payLater}</small>}
        </div>}
        {runsOf(questions).map((run, runIndex) => !run.perPerson
          ? run.questions.filter(question => questionAsked(question, form, answers)).map(question => <QuestionInput key={question.id} question={question}
            value={answers[question.id]} onChange={value => setAnswer(question.id, value)} error={fieldMessage(question.id)} />)
          // "Person 1" is a plain title, not a legend: Safari draws a legend on the box's border.
          : resizePeople(people, partySize).map((person, index) => <fieldset key={`${runIndex}-${index}`} className="church-signup__person"
            aria-labelledby={form.maxPartySize > 1 ? `church-signup-person-${runIndex}-${index}` : undefined}>
            {form.maxPartySize > 1 && <p className="church-signup__person-title" id={`church-signup-person-${runIndex}-${index}`}>{text.person(index + 1)}{personPrice(index)}</p>}
            {run.questions.filter(question => questionAsked(question, form, answers, person)).map(question => <QuestionInput key={question.id} question={question}
              name={`person-${index}-${question.id}`} value={person[question.id]} onChange={value => setPersonAnswer(index, question.id, value)}
              error={fieldMessage(`people.${index}.${question.id}`)} />)}
          </fieldset>))}
      </section>)}
      {/* Spam trap: hidden from people and screen readers. */}
      <div className="church-signup__trap" aria-hidden="true">
        <label>Website<input tabIndex={-1} autoComplete="off" value={website} onChange={event => setWebsite(event.target.value)} /></label>
      </div>
      {error && !error.field && <p role="alert" className="church-signup__field-error">{error.message}</p>}
      {error?.field && !knownFields.includes(error.field) &&
        <p role="alert" className="church-signup__field-error">{error.message}</p>}
      {seen && <p className="church-signup__privacy">{text.leadersSee(seen)}</p>}
      <button type="submit" className="church-signup__submit" disabled={busy}>{busy ? text.sending : availability.state === 'waitlist' ? text.joinWaitlist : text.submit}</button>
      {form.price && form.hasPaymentOptions && !sections.some(section => section.kind === 'payment') && <p><small>{text.payLater}</small></p>}
    </form>}
  </section>
}
