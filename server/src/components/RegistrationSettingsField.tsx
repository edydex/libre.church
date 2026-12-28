'use client'

import { useField, useFormFields } from '@payloadcms/ui'
import type { JSONFieldClientProps } from 'payload'
import { useMemo, useState } from 'react'
import SignupFormBuilder from './SignupFormBuilder'
import ZeffyFormField from './ZeffyFormField'
import { explicitForm } from '../../packages/calendar-ui/formEditing.js'
import { emptyRegistrationSettings, validateRegistrationField, type RegistrationSettings } from '../lib/eventRegistration'
import { useWorkspaceText } from './useWorkspaceText'

type Mode = 'none' | 'form' | 'zeffy'

export default function RegistrationSettingsField({ path, readOnly }: JSONFieldClientProps) {
  const t = useWorkspaceText()
  const { value, setValue } = useField<RegistrationSettings | null>({ path })
  const { value: zeffyUrl, setValue: setZeffyUrl } = useField<string | null>({ path: 'zeffyUrl' })
  const recurrence = useFormFields(([fields]) => fields.recurrence?.value) as string | undefined
  // A saved form without sections keeps them unset, so it keeps the layout it always had.
  const settings = value && typeof value === 'object' ? { ...emptyRegistrationSettings(), ...value, sections: value.sections ?? [] } : null
  const problem = useMemo(() => {
    const result = validateRegistrationField(value, recurrence)
    return result === true ? '' : result
  }, [value, recurrence])
  // "A Zeffy form" can be chosen before its link is pasted.
  const [zeffyChosen, setZeffyChosen] = useState(false)
  const mode: Mode = settings?.enabled ? 'form' : zeffyUrl || zeffyChosen ? 'zeffy' : 'none'
  const choose = (next: Mode) => {
    // A new form is written in the organizer's language.
    if (next === 'form') { setValue({ ...(settings || emptyRegistrationSettings(t.language === 'ru' ? 'ru' : 'en')), enabled: true }); setZeffyUrl(null) }
    else {
      if (settings?.enabled) setValue({ ...settings, enabled: false })
      if (next === 'none') setZeffyUrl(null)
    }
    setZeffyChosen(next === 'zeffy')
  }

  const [building, setBuilding] = useState(false)
  const shown = settings ? explicitForm(settings) : null
  const money = (cents: number) => {
    try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: shown?.currency || 'USD' }).format(cents / 100) }
    catch { return (cents / 100).toFixed(2) }
  }

  return <div className="field-type heritage-registration-settings">
    <h3>{t('How do people sign up?')}</h3>
    <div className="heritage-registration-settings__modes" role="radiogroup" aria-label={t('How do people sign up?')}>
      {([['none', t('No sign-up'), t('The event is just on the calendar.')],
        ['form', t('This church’s sign-up form'), t('Your questions, prices and payment instructions. Sign-ups appear on the Sign-ups page.')],
        ['zeffy', t('A Zeffy form'), t('People sign up and pay by card on Zeffy; orders come into Sign-ups.')]] as Array<[Mode, string, string]>)
        .map(([option, label, hint]) => <label key={option} className="heritage-registration-settings__mode">
          <input type="radio" name="signup-mode" disabled={readOnly} checked={mode === option} onChange={() => choose(option)} />
          <span><strong>{label}</strong><small>{hint}</small></span>
        </label>)}
    </div>
    {mode === 'zeffy' && <ZeffyFormField {...({ path: 'zeffyUrl', readOnly } as unknown as Parameters<typeof ZeffyFormField>[0])} />}
    {mode === 'form' && settings && recurrence && recurrence !== 'none' && <p className="heritage-registration-settings__error">
      {t('Sign-up forms work only on events that do not repeat. Create a separate event for each date.')}</p>}
    {mode === 'form' && shown && <div className="heritage-registration-settings__summary">
      <p>
        <strong>{t('{sections} sections, {questions} questions', { sections: shown.sections.length, questions: shown.questions.length })}</strong>
        {' · '}{shown.priceCents ? t('{price} per person', { price: money(shown.priceCents) }) : shown.priceBy ? t('price depends on an answer') : t('Free')}
        {shown.priceCents && shown.priceBy ? ` (${t('price depends on an answer')})` : ''}
        {' · '}{shown.maxPartySize > 1 ? t('up to {count} people in one sign-up', { count: shown.maxPartySize }) : t('each person signs up on their own')}
      </p>
      <p className="heritage-registration-settings__hint">{shown.sections.map((section, index) => `${index + 1}. ${section.title || t(({ about: 'About you', people: 'Who’s coming', stay: 'Stay', payment: 'Payment', custom: 'Questions' } as const)[section.kind])}`).join('   ')}</p>
      <button type="button" className="heritage-registration-settings__open" disabled={readOnly} onClick={() => setBuilding(true)}>{t('Open the form builder')}</button>
      <small className="heritage-registration-settings__hint">{t('Edit the form right on the event page, on its theme. Save the event to keep your changes.')}</small>
    </div>}
    {building && <SignupFormBuilder path={path} onClose={() => setBuilding(false)} />}
    {problem && mode === 'form' && <p className="heritage-registration-settings__error" role="alert">{problem}</p>}
  </div>
}

