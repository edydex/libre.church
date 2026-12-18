'use client'
import { useEffect, useId, useRef, useState } from 'react'
// One sign-up question as a form field, shared by the public sign-up form (website and app) and the
// organizer's "add / edit a sign-up" form. No stylesheet here, so the workspace can use it too.

/** `name` keeps radio groups apart when the same question repeats for each person. */
export function QuestionInput({ question, value, onChange, error, name = question.id }) {
  const label = <>{question.label}{question.required && question.type !== 'checkbox' ? ' *' : ''}</>
  const help = question.help ? <small>{question.help}</small> : null
  const problem = error ? <span className="church-signup__field-error" role="alert">{error}</span> : null
  // An answer in the visitor's language (localizedForm); its value stays as the organizer wrote it.
  const shown = option => question.optionLabels?.[option] || option
  if (question.type === 'checkbox') return <label className="church-signup__check">
    <input type="checkbox" required={question.required} checked={value === true} onChange={event => onChange(event.target.checked)} />
    <span>{question.label}{help}</span>{problem}</label>
  if (question.type === 'choice') return <fieldset><legend>{label}</legend>{help}
    {question.options.map(option => <label key={option} className="church-signup__check">
      <input type="radio" name={name} value={option} required={question.required} checked={value === option} onChange={() => onChange(option)} /><span>{shown(option)}</span></label>)}
    {problem}</fieldset>
  if (question.type === 'choices') {
    const selected = Array.isArray(value) ? value : []
    return <fieldset><legend>{label}</legend>{help}
      {question.options.map(option => <label key={option} className="church-signup__check">
        <input type="checkbox" value={option} checked={selected.includes(option)}
          onChange={event => onChange(event.target.checked ? [...selected, option] : selected.filter(item => item !== option))} /><span>{shown(option)}</span></label>)}
      {problem}</fieldset>
  }
  if (question.type === 'paragraph') return <label>{label}{help}
    <textarea rows={4} required={question.required} maxLength={4000} value={typeof value === 'string' ? value : ''} onChange={event => onChange(event.target.value)} />{problem}</label>
  return <label>{label}{help}
    <input type={question.type === 'number' ? 'number' : 'text'} required={question.required} maxLength={500}
      value={typeof value === 'string' || typeof value === 'number' ? String(value) : ''} onChange={event => onChange(event.target.value)} />{problem}</label>
}

/** Keep one answers object per person as the number of people changes (answers already typed stay). */
export function resizePeople(people, count) {
  return Array.from({ length: Math.max(1, count) }, (_, index) => people[index] || {})
}

/**
 * What a keystroke in the people count means. Up to 10 people, each key is the new number on
 * its own (so a phone's keypad never has to delete the old one): 1–9 as typed, 0 for 10. Larger
 * limits take two digits as typed. Never below 1 or above the limit; empty only while typing.
 */
export function nextPeopleCount(text, max) {
  const digits = String(text ?? '').replace(/\D/g, '')
  if (!digits) return null
  const clamp = number => Math.max(1, Math.min(max, number))
  if (max <= 10) {
    const last = Number(digits.at(-1))
    return clamp(last === 0 ? 10 : last)
  }
  const typed = Number(digits.slice(-2))
  return typed >= 1 && typed <= max ? typed : clamp(Number(digits.at(-1)) || 10)
}

/**
 * The number of people in a sign-up, made for phones: tapping selects the number so the next key
 * replaces it, and − / + step it. `label` and the hint come from the caller's wording.
 */
export function PeopleCount({ value, max, onChange, label, hint, error, className = '' }) {
  const [draft, setDraft] = useState(String(value))
  const field = useRef(null)
  useEffect(() => { setDraft(String(value)) }, [value])
  const selectAll = () => { const input = field.current; if (input) requestAnimationFrame(() => { try { input.select() } catch { /* not focused */ } }) }
  const set = number => { onChange(number); setDraft(String(number)) }
  const id = useId()
  // The label names the number box itself, so tapping the label never lands on − or +.
  return <div className={`church-signup__count ${className}`.trim()}>
    <label htmlFor={id}>{label}</label>
    <span className="church-signup__stepper">
      <button type="button" aria-label="−1" disabled={value <= 1} onClick={() => set(Math.max(1, value - 1))}>−</button>
      <input id={id} ref={field} type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off" enterKeyHint="next" required value={draft}
        onFocus={selectAll} onClick={selectAll}
        onChange={event => {
          const next = nextPeopleCount(event.target.value, max)
          if (next === null) { setDraft(''); return }
          set(next)
          // Up to 10, keep it selected so the next key replaces it again.
          if (max <= 10) selectAll()
        }}
        onBlur={() => { if (!draft) set(Math.max(1, value || 1)) }} />
      <button type="button" aria-label="+1" disabled={value >= max} onClick={() => set(Math.min(max, value + 1))}>+</button>
    </span>
    {hint}
    {error}
  </div>
}
