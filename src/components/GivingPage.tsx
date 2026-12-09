'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { usePublicLanguage } from './eventRegistrationText'

type Giving = { enabled: boolean; church: string; funds: string[]; test: boolean; portalUrl: string | null }

const TEXT = {
  en: {
    languageName: 'English', title: 'Give', closed: 'Online giving is not open right now.',
    intro: (church: string) => `Give to ${church || 'the church'} by card or bank account. Payment happens on Stripe’s secure page.`,
    amount: 'Amount (USD)', oneTime: 'One time', monthly: 'Monthly', fund: 'Fund', email: 'Email for your receipt (optional)',
    give: (amount: string, monthly: boolean) => monthly ? `Give ${amount} every month` : `Give ${amount}`, giveNoAmount: 'Give',
    starting: 'Opening the secure page…', failed: 'Giving could not start. Please try again in a moment.',
    badAmount: 'Choose an amount from $1 to $50,000.', thanks: 'Thank you for your gift! Stripe emails a receipt. A bank payment can take a few business days to clear.',
    manage: 'Change or cancel a monthly gift', test: 'Test mode: use Stripe’s test card 4242 4242 4242 4242. No real money moves.',
    bankNote: 'Paying from a bank account costs the church less than a card.',
  },
  ru: {
    languageName: 'Русский', title: 'Пожертвование', closed: 'Пожертвования онлайн сейчас не принимаются.',
    intro: (church: string) => `Пожертвование для ${church || 'церкви'} картой или с банковского счёта. Оплата проходит на защищённой странице Stripe.`,
    amount: 'Сумма (USD)', oneTime: 'Однократно', monthly: 'Ежемесячно', fund: 'Фонд', email: 'Эл. почта для квитанции (необязательно)',
    give: (amount: string, monthly: boolean) => monthly ? `Жертвовать ${amount} ежемесячно` : `Пожертвовать ${amount}`, giveNoAmount: 'Пожертвовать',
    starting: 'Открываем защищённую страницу…', failed: 'Не удалось начать. Попробуйте ещё раз через минуту.',
    badAmount: 'Выберите сумму от $1 до $50 000.', thanks: 'Спасибо за пожертвование! Stripe пришлёт квитанцию на почту. Платёж с банковского счёта может идти несколько рабочих дней.',
    manage: 'Изменить или отменить ежемесячное пожертвование', test: 'Тестовый режим: используйте тестовую карту Stripe 4242 4242 4242 4242. Настоящие деньги не списываются.',
    bankNote: 'Оплата с банковского счёта обходится церкви дешевле, чем картой.',
  },
}
const PRESETS = [25, 50, 100, 250]

export default function GivingPage() {
  const [language, setLanguage, languages] = usePublicLanguage()
  const text = TEXT[language === 'ru' ? 'ru' : 'en']
  const [giving, setGiving] = useState<Giving | null>(null)
  const [amount, setAmount] = useState('50')
  const [monthly, setMonthly] = useState(false)
  const [fund, setFund] = useState('')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [thanks, setThanks] = useState(false)

  useEffect(() => {
    setThanks(new URLSearchParams(window.location.search).get('gift') === 'thanks')
    fetch('/api/community/giving', { cache: 'no-store', credentials: 'same-origin' })
      .then(response => response.json()).then((result: Giving) => { setGiving(result); setFund(result.funds[0] || '') })
      .catch(() => setGiving({ enabled: false, church: '', funds: [], test: false, portalUrl: null }))
  }, [])

  const cents = Math.round(Number(amount.replace(/[$,\s]/g, '')) * 100)
  const valid = Number.isSafeInteger(cents) && cents >= 100 && cents <= 5_000_000
  const shown = valid ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100) : ''
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!valid) { setError(text.badAmount); return }
    setBusy(true); setError('')
    try {
      const response = await fetch('/api/community/giving/checkout', { method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amountCents: cents, frequency: monthly ? 'monthly' : 'one-time', fund, email: email.trim() }) })
      const result = await response.json().catch(() => ({}))
      if (!response.ok || !result.url) throw new Error()
      window.location.href = result.url
    } catch { setError(text.failed); setBusy(false) }
  }

  const languageSwitch = languages.length > 1 && <p className="church-signup__languages">{languages.map(code =>
    <button key={code} type="button" aria-pressed={code === language} onClick={() => setLanguage(code)}>{TEXT[code === 'ru' ? 'ru' : 'en'].languageName}</button>)}</p>

  return <section className="church-giving" aria-labelledby="church-giving-title">
    {languageSwitch}
    <h1 id="church-giving-title">{text.title}</h1>
    {thanks && <p className="church-giving__thanks" role="status">{text.thanks}</p>}
    {giving && !giving.enabled && <p>{text.closed}</p>}
    {giving?.enabled && <form onSubmit={event => void submit(event)}>
      <p>{text.intro(giving.church)}</p>
      {giving.test && <p className="church-giving__test">{text.test}</p>}
      <fieldset className="church-giving__frequency">
        <button type="button" aria-pressed={!monthly} onClick={() => setMonthly(false)}>{text.oneTime}</button>
        <button type="button" aria-pressed={monthly} onClick={() => setMonthly(true)}>{text.monthly}</button>
      </fieldset>
      <div className="church-giving__presets">{PRESETS.map(preset =>
        <button key={preset} type="button" aria-pressed={amount === String(preset)} onClick={() => setAmount(String(preset))}>${preset}</button>)}</div>
      <label>{text.amount}<input inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} required /></label>
      {giving.funds.length > 0 && <label>{text.fund}
        <select value={fund} onChange={event => setFund(event.target.value)}>{giving.funds.map(name => <option key={name} value={name}>{name}</option>)}</select>
      </label>}
      <label>{text.email}<input type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} /></label>
      <button type="submit" className="button button--primary" disabled={busy}>{busy ? text.starting : shown ? text.give(shown, monthly) : text.giveNoAmount}</button>
      <small>{text.bankNote}</small>
      {error && <p role="alert" className="church-signup__error">{error}</p>}
    </form>}
    {giving?.enabled && giving.portalUrl && <p><a href={giving.portalUrl} rel="noopener">{text.manage}</a></p>}
  </section>
}
