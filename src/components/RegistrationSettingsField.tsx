'use client'

import { useField, useFormFields } from '@payloadcms/ui'
import type { JSONFieldClientProps } from 'payload'
import { useEffect, useMemo, useState } from 'react'
import {
  emptyRegistrationSettings, LIMITS, PAYMENT_KINDS, QUESTION_TYPES, validateRegistrationField,
  type PaymentKind, type QuestionType, type RegistrationQuestion, type RegistrationSettings,
} from '../lib/eventRegistration'
import { useWorkspaceText } from './useWorkspaceText'

const QUESTION_LABELS: Record<QuestionType, string> = {
  text: 'Short answer', paragraph: 'Long answer', choice: 'One choice', choices: 'Several choices', checkbox: 'Checkbox (yes/no)', number: 'Number',
}
const PAYMENT_LABELS: Record<PaymentKind, string> = { stripe: 'Pay online with Stripe (card or bank)', zelle: 'Zelle', cashapp: 'Cash App', venmo: 'Venmo', paypal: 'PayPal', other: 'Other' }
const PAYMENT_HINTS: Record<PaymentKind, string> = {
  stripe: 'Uses the Stripe account connected in Church settings', zelle: 'Email or phone registered with Zelle', cashapp: '$cashtag', venmo: '@username', paypal: 'PayPal.Me name', other: 'Details or an https:// link',
}

// datetime-local works in the browser's time zone; store an exact instant.
const toLocalInput = (iso: string | null) => {
  if (!iso) return ''
  const date = new Date(iso)
  const offset = date.getTimezoneOffset() * 60000
  return new Date(date.getTime() - offset).toISOString().slice(0, 16)
}
const fromLocalInput = (value: string) => value ? new Date(value).toISOString() : null
const newId = () => `q_${Math.random().toString(36).slice(2, 10)}`

export default function RegistrationSettingsField({ path, readOnly }: JSONFieldClientProps) {
  const t = useWorkspaceText()
  const { value, setValue } = useField<RegistrationSettings | null>({ path })
  const recurrence = useFormFields(([fields]) => fields.recurrence?.value) as string | undefined
  const settings = value && typeof value === 'object' ? { ...emptyRegistrationSettings(), ...value } : null
  const problem = useMemo(() => {
    const result = validateRegistrationField(value, recurrence)
    return result === true ? '' : result
  }, [value, recurrence])

  const update = (patch: Partial<RegistrationSettings>) => setValue({ ...(settings || emptyRegistrationSettings()), ...patch })
  // Whether "Pay online with Stripe" is live yet (null until known, or when this person cannot ask).
  const [stripe, setStripe] = useState<boolean | null>(null)
  const wantsStripe = Boolean(settings?.paymentMethods.some(method => method.kind === 'stripe'))
  useEffect(() => {
    if (!wantsStripe) return undefined
    let active = true
    fetch('/api/community/stripe/status', { credentials: 'same-origin', cache: 'no-store' })
      .then(response => response.ok ? response.json() : null).then(result => { if (active && result) setStripe(Boolean(result.connected)) }).catch(() => {})
    return () => { active = false }
  }, [wantsStripe])
  const updateQuestion = (index: number, patch: Partial<RegistrationQuestion>) =>
    update({ questions: settings!.questions.map((question, i) => i === index ? { ...question, ...patch } : question) })
  const moveQuestion = (index: number, offset: number) => {
    const questions = [...settings!.questions]
    const [item] = questions.splice(index, 1)
    questions.splice(index + offset, 0, item)
    update({ questions })
  }

  return <div className="field-type heritage-registration-settings">
    <h3>{t('Sign-up form')}</h3>
    <label className="heritage-registration-settings__toggle">
      <input type="checkbox" disabled={readOnly} checked={Boolean(settings?.enabled)}
        onChange={event => event.target.checked ? update({ enabled: true }) : setValue(settings ? { ...settings, enabled: false } : null)} />
      {' '}{t('Take sign-ups on this event’s page')}
    </label>
    {settings?.enabled && recurrence && recurrence !== 'none' && <p className="heritage-registration-settings__error">
      {t('Sign-up forms work only on events that do not repeat. Create a separate event for each date.')}</p>}
    {settings?.enabled && <fieldset disabled={readOnly} className="heritage-registration-settings__body">
      <div className="heritage-registration-settings__grid">
        <label>{t('Opens (optional)')}<input type="datetime-local" value={toLocalInput(settings.opensAt)} onChange={event => update({ opensAt: fromLocalInput(event.target.value) })} /></label>
        <label>{t('Closes (optional — default: when the event starts)')}<input type="datetime-local" value={toLocalInput(settings.closesAt)} onChange={event => update({ closesAt: fromLocalInput(event.target.value) })} /></label>
        <label>{t('Capacity — total people (blank = no limit)')}<input type="number" min={1} max={LIMITS.capacity} value={settings.capacity ?? ''}
          onChange={event => update({ capacity: event.target.value ? Number(event.target.value) : null })} /></label>
        <label>{t('Most people per sign-up')}<input type="number" min={1} max={LIMITS.maxPartySize} value={settings.maxPartySize}
          onChange={event => update({ maxPartySize: Number(event.target.value) || 1 })} /></label>
        <label>{t('Phone number')}<select value={settings.phone} onChange={event => update({ phone: event.target.value as RegistrationSettings['phone'] })}>
          <option value="off">{t('Do not ask')}</option><option value="optional">{t('Optional')}</option><option value="required">{t('Required')}</option>
        </select></label>
        <label className="heritage-registration-settings__inline"><input type="checkbox" checked={settings.waitlist} onChange={event => update({ waitlist: event.target.checked })} />
          {' '}{t('Keep a waitlist when full')}</label>
      </div>

      <h4>{t('Questions')}</h4>
      <p className="heritage-registration-settings__hint">{t('Name and email are always asked. Add anything else you need, such as T-shirt size or allergies. A question asked “for each person” repeats for everyone in the sign-up, such as each child’s name and age.')}</p>
      {settings.questions.map((question, index) => <div key={question.id} className="heritage-registration-settings__question">
        <div className="heritage-registration-settings__row">
          <input aria-label={t('Question')} placeholder={t('Question')} value={question.label} maxLength={LIMITS.label}
            onChange={event => updateQuestion(index, { label: event.target.value })} />
          <select aria-label={t('Answer type')} value={question.type} onChange={event => updateQuestion(index, { type: event.target.value as QuestionType })}>
            {QUESTION_TYPES.map(type => <option key={type} value={type}>{t(QUESTION_LABELS[type])}</option>)}
          </select>
          <select aria-label={t('Asked')} value={question.perPerson ? 'person' : 'signup'} onChange={event => updateQuestion(index, { perPerson: event.target.value === 'person' })}>
            <option value="signup">{t('Once per sign-up')}</option>
            <option value="person">{t('For each person')}</option>
          </select>
          <label className="heritage-registration-settings__inline"><input type="checkbox" checked={question.required}
            onChange={event => updateQuestion(index, { required: event.target.checked })} />{' '}{t('Required')}</label>
          <button type="button" aria-label={t('Move up')} disabled={index === 0} onClick={() => moveQuestion(index, -1)}>↑</button>
          <button type="button" aria-label={t('Move down')} disabled={index === settings.questions.length - 1} onClick={() => moveQuestion(index, 1)}>↓</button>
          <button type="button" onClick={() => update({ questions: settings.questions.filter((_, i) => i !== index) })}>{t('Remove')}</button>
        </div>
        {(question.type === 'choice' || question.type === 'choices') && <label>{t('Choices — one per line')}
          <textarea rows={3} value={question.options.join('\n')} onChange={event => updateQuestion(index, { options: event.target.value.split('\n') })} /></label>}
        <input aria-label={t('Help text (optional)')} placeholder={t('Help text (optional)')} value={question.help} maxLength={LIMITS.help}
          onChange={event => updateQuestion(index, { help: event.target.value })} />
      </div>)}
      {settings.questions.length < LIMITS.questions && <p className="heritage-registration-settings__row">
        <button type="button" onClick={() =>
          update({ questions: [...settings.questions, { id: newId(), label: '', type: 'text', required: false, options: [], help: '', perPerson: false }] })}>{t('Add question')}</button>
        {settings.questions.length <= LIMITS.questions - 3 && <button type="button" onClick={() => update({
          questions: [...settings.questions,
            { id: newId(), label: t('Name'), type: 'text', required: true, options: [], help: '', perPerson: true },
            { id: newId(), label: t('Age'), type: 'number', required: true, options: [], help: '', perPerson: true },
            { id: newId(), label: t('Gender'), type: 'choice', required: true, options: [t('Male'), t('Female')], help: '', perPerson: true }],
          ...(settings.maxPartySize < 2 ? { maxPartySize: 6 } : {}),
        })}>{t('Add name, age and gender for each person')}</button>}
      </p>}

      <h4>{t('Price and payment')}</h4>
      <p className="heritage-registration-settings__hint">{t('People see how to pay you and a reference to put in the payment note; you mark each sign-up as paid. “Pay online with Stripe” marks it paid by itself, once Stripe is connected.')}</p>
      <div className="heritage-registration-settings__grid">
        <label>{t('Price per person (blank = free)')}<input type="number" min={0} step="0.01" value={settings.priceCents ? settings.priceCents / 100 : ''}
          onChange={event => update({ priceCents: event.target.value ? Math.round(Number(event.target.value) * 100) : null })} /></label>
        <label>{t('Currency')}<input value={settings.currency} maxLength={3} onChange={event => update({ currency: event.target.value.toUpperCase() })} /></label>
      </div>
      {Boolean(settings.priceCents) && <FamilyPricing settings={settings} update={update} />}
      {settings.paymentMethods.map((method, index) => <div key={index} className="heritage-registration-settings__row">
        <select aria-label={t('Payment type')} value={method.kind} onChange={event => update({ paymentMethods: settings.paymentMethods.map((item, i) => i === index ? { ...item, kind: event.target.value as PaymentKind } : item) })}>
          {PAYMENT_KINDS.map(kind => <option key={kind} value={kind}>{PAYMENT_LABELS[kind]}</option>)}
        </select>
        {method.kind === 'stripe' ? <small className={stripe === false ? 'heritage-registration-settings__warning' : 'heritage-registration-settings__hint'}>
          {stripe === false ? t('Stripe is not connected yet, so people do not see this option. It turns on by itself once an administrator connects Stripe in Church settings.') : t(PAYMENT_HINTS.stripe)}</small>
          : <input aria-label={t(PAYMENT_HINTS[method.kind])} placeholder={t(PAYMENT_HINTS[method.kind])} value={method.handle} maxLength={LIMITS.handle}
          onChange={event => update({ paymentMethods: settings.paymentMethods.map((item, i) => i === index ? { ...item, handle: event.target.value } : item) })} />}
        <input aria-label={t('Name shown (optional)')} placeholder={method.kind === 'other' ? t('Name, such as “Cash at the door”') : t('Name shown (optional)')}
          value={method.label} maxLength={LIMITS.methodLabel}
          onChange={event => update({ paymentMethods: settings.paymentMethods.map((item, i) => i === index ? { ...item, label: event.target.value } : item) })} />
        <button type="button" onClick={() => update({ paymentMethods: settings.paymentMethods.filter((_, i) => i !== index) })}>{t('Remove')}</button>
      </div>)}
      {settings.paymentMethods.length < LIMITS.paymentMethods && <button type="button"
        onClick={() => update({ paymentMethods: [...settings.paymentMethods, { kind: 'zelle', handle: '', label: '' }] })}>{t('Add payment option')}</button>}
      <label>{t('Payment instructions (optional)')}<textarea rows={3} maxLength={LIMITS.instructions} value={settings.paymentInstructions}
        onChange={event => update({ paymentInstructions: event.target.value })} /></label>

      <h4>{t('After signing up')}</h4>
      <label>{t('Message shown and emailed after sign-up (optional)')}<textarea rows={3} maxLength={LIMITS.confirmation} value={settings.confirmationMessage}
        onChange={event => update({ confirmationMessage: event.target.value })} /></label>
    </fieldset>}
    {problem && settings?.enabled && <p className="heritage-registration-settings__error" role="alert">{problem}</p>}
  </div>
}

/** Family pricing: the 2nd, 3rd, … person signed up together pays a percent of the price; the last line covers everyone after. */
function FamilyPricing({ settings, update }: { settings: RegistrationSettings; update: (patch: Partial<RegistrationSettings>) => void }) {
  const t = useWorkspaceText()
  const steps = settings.groupPricing ?? []
  const money = (cents: number) => {
    try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: settings.currency || 'USD' }).format(cents / 100) }
    catch { return (cents / 100).toFixed(2) }
  }
  const price = settings.priceCents || 0
  const setStep = (index: number, value: string) => {
    const percent = Math.max(0, Math.min(100, Math.round(Number(value) || 0)))
    update({ groupPricing: steps.map((step, i) => i === index ? percent : step) })
  }
  return <div className="heritage-registration-settings__family">
    <label className="heritage-registration-settings__toggle">
      <input type="checkbox" checked={steps.length > 0} onChange={event => update({ groupPricing: event.target.checked ? [80, 50, 0] : [] })} />
      {t('Lower prices for families (people signed up together)')}
    </label>
    {steps.length > 0 && <>
      <p className="heritage-registration-settings__hint">{t('The first person pays the full price; each next person pays the percent you set. The last line applies to everyone after it. Families get it by signing up together in one sign-up.')}</p>
      <table className="heritage-registration-settings__steps"><tbody>
        <tr><td>{t('Person {number}', { number: 1 })}</td><td>100%</td><td>{money(price)}</td><td /></tr>
        {steps.map((percent, index) => <tr key={index}>
          <td>{index === steps.length - 1 ? t('Person {number} and after', { number: index + 2 }) : t('Person {number}', { number: index + 2 })}</td>
          <td><input type="number" min={0} max={100} step={1} aria-label={t('Percent of the price for person {number}', { number: index + 2 })}
            value={percent} onChange={event => setStep(index, event.target.value)} />%</td>
          <td>{percent === 0 ? t('Free') : money(Math.round(price * percent / 100))}</td>
          <td>{steps.length > 1 && <button type="button" onClick={() => update({ groupPricing: steps.filter((_, i) => i !== index) })}>{t('Remove')}</button>}</td>
        </tr>)}
      </tbody></table>
      {steps.length < LIMITS.groupPricing && <button type="button" onClick={() => update({ groupPricing: [...steps, steps.at(-1) ?? 100] })}>{t('Add a person')}</button>}
      {settings.maxPartySize < 2 && <p className="heritage-registration-settings__warning">{t('Set “Most people per sign-up” above 1 so families can sign up together.')}</p>}
    </>}
  </div>
}
