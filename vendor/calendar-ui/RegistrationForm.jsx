'use client'
// The event sign-up form, shared by the church website and the libre.church app. Both pass
// their own `api` (the website calls its own server; the app calls the church's server with
// the member's sign-in), so the form, its wording and its pricing stay the same everywhere.
import { useEffect, useState } from 'react'
import { partyTotalCents } from './registrationPricing.js'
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
  const [website, setWebsite] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [result, setResult] = useState(null)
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
  const { form, availability } = loaded
  const accepting = availability.state === 'open' || availability.state === 'waitlist'

  const submit = async event => {
    event.preventDefault()
    setBusy(true); setError(null)
    try {
      const response = await api(path, { method: 'POST', body: { name, email, phone, partySize, answers, language, website } })
      if (!response.ok) { setError({ message: response.data.error || text.submitFailed, field: response.data.field }); return }
      setResult(response.data)
    } catch {
      setError({ message: text.submitFailed })
    } finally { setBusy(false) }
  }

  const languageSwitch = languages.length > 1 && <p className="church-signup__languages">{languages.map(code =>
    <button key={code} type="button" aria-pressed={code === language} onClick={() => setLanguage(code)}>{publicText(code).languageName}</button>)}</p>

  if (result) return <section className="church-signup" aria-live="polite">
    {languageSwitch}
    <h2>{result.status === 'waitlisted' ? text.waitlistedTitle : text.confirmedTitle}</h2>
    <p>{result.status === 'waitlisted' ? text.waitlistedBody : text.confirmedBody(result.name, result.partySize)}</p>
    <p>{text.reference}: <strong>{result.reference}</strong></p>
    {result.payment && <PaymentBox payment={result.payment} text={text} token={result.manageUrl.split('#')[1]} api={api} openUrl={openUrl} />}
    {result.confirmationMessage && <p className="church-signup__instructions">{result.confirmationMessage}</p>}
    <p>{result.emailSent ? text.emailSent : text.noEmail}</p>
    {!result.emailSent && <p><a href={result.manageUrl} target="_blank" rel="noopener">{text.saveLink}</a></p>}
  </section>

  const fieldError = field => error?.field === field ? <span className="church-signup__field-error" role="alert">{error.message}</span> : null
  const setAnswer = (id, value) => setAnswers(current => ({ ...current, [id]: value }))
  const total = form.price && partySize > 1 ? money(partyTotalCents(form.price, partySize), form.price.currency) : ''

  const paymentNotice = returned && <p className="church-signup__notice" role="status">{returned === 'done' ? text.paymentDone : text.paymentCancelled}</p>
  if (paymentNotice) return <section className="church-signup" aria-live="polite">{languageSwitch}{paymentNotice}</section>
  return <section className="church-signup" aria-labelledby="church-signup-title">
    {languageSwitch}
    <h2 id="church-signup-title">{text.title}</h2>
    <PriceLine price={form.price} text={text} />
    {availability.spotsLeft !== null && accepting && availability.state === 'open' && <p>{text.spotsLeft(availability.spotsLeft)}</p>}
    {availability.state === 'waitlist' && <p className="church-signup__notice">{text.waitlistNotice}</p>}
    {availability.state === 'full' && <p className="church-signup__notice">{text.full}</p>}
    {availability.state === 'closed' && <p className="church-signup__notice">{text.closed}</p>}
    {availability.state === 'cancelled' && <p className="church-signup__notice">{text.cancelled}</p>}
    {availability.state === 'not-open-yet' && availability.opensAt && <p className="church-signup__notice">{text.opensAt(new Date(availability.opensAt).toLocaleString(language))}</p>}
    {accepting && <form onSubmit={submit}>
      <label>{text.name}<input required autoComplete="name" maxLength={120} value={name} onChange={event => setName(event.target.value)} />{fieldError('name')}</label>
      <label>{text.email}<input required type="email" autoComplete="email" maxLength={254} value={email} onChange={event => setEmail(event.target.value)} />{fieldError('email')}</label>
      {form.phone !== 'off' && <label>{form.phone === 'required' ? text.phone : text.phoneOptional}
        <input type="tel" autoComplete="tel" required={form.phone === 'required'} maxLength={40} value={phone} onChange={event => setPhone(event.target.value)} />{fieldError('phone')}</label>}
      {form.maxPartySize > 1 && <label>{text.partySize}
        <input type="number" min={1} max={form.maxPartySize} required value={partySize}
          onChange={event => setPartySize(Math.max(1, Math.min(form.maxPartySize, Number(event.target.value) || 1)))} />
        {total && <small className="church-signup__total">{text.total(total, partySize)}</small>}
        {fieldError('partySize')}</label>}
      {form.questions.map(question => {
        const label = <>{question.label}{question.required && question.type !== 'checkbox' ? ' *' : ''}</>
        const help = question.help ? <small>{question.help}</small> : null
        const value = answers[question.id]
        if (question.type === 'checkbox') return <label key={question.id} className="church-signup__check">
          <input type="checkbox" required={question.required} checked={value === true} onChange={event => setAnswer(question.id, event.target.checked)} />
          <span>{question.label}{help}</span>{fieldError(question.id)}</label>
        if (question.type === 'choice') return <fieldset key={question.id}><legend>{label}</legend>{help}
          {question.options.map(option => <label key={option} className="church-signup__check">
            <input type="radio" name={question.id} value={option} required={question.required} checked={value === option} onChange={() => setAnswer(question.id, option)} /><span>{option}</span></label>)}
          {fieldError(question.id)}</fieldset>
        if (question.type === 'choices') {
          const selected = Array.isArray(value) ? value : []
          return <fieldset key={question.id}><legend>{label}</legend>{help}
            {question.options.map(option => <label key={option} className="church-signup__check">
              <input type="checkbox" value={option} checked={selected.includes(option)}
                onChange={event => setAnswer(question.id, event.target.checked ? [...selected, option] : selected.filter(item => item !== option))} /><span>{option}</span></label>)}
            {fieldError(question.id)}</fieldset>
        }
        if (question.type === 'paragraph') return <label key={question.id}>{label}{help}
          <textarea rows={4} required={question.required} maxLength={4000} value={typeof value === 'string' ? value : ''} onChange={event => setAnswer(question.id, event.target.value)} />{fieldError(question.id)}</label>
        return <label key={question.id}>{label}{help}
          <input type={question.type === 'number' ? 'number' : 'text'} required={question.required} maxLength={500}
            value={typeof value === 'string' ? value : ''} onChange={event => setAnswer(question.id, event.target.value)} />{fieldError(question.id)}</label>
      })}
      {/* Spam trap: hidden from people and screen readers. */}
      <div className="church-signup__trap" aria-hidden="true">
        <label>Website<input tabIndex={-1} autoComplete="off" value={website} onChange={event => setWebsite(event.target.value)} /></label>
      </div>
      {error && !error.field && <p role="alert" className="church-signup__field-error">{error.message}</p>}
      {error?.field && !['name', 'email', 'phone', 'partySize', ...form.questions.map(question => question.id)].includes(error.field) &&
        <p role="alert" className="church-signup__field-error">{error.message}</p>}
      <button type="submit" className="church-signup__submit" disabled={busy}>{busy ? text.sending : availability.state === 'waitlist' ? text.joinWaitlist : text.submit}</button>
      {form.price && form.hasPaymentOptions && <p><small>{text.payLater}</small></p>}
    </form>}
  </section>
}
