import { Fragment } from 'react'
import { localDateTime, localToInstant } from '../../../vendor/calendar-core/index.js'
import { addSection, FORM_LANGUAGES, FORM_LIMITS, FORM_TOOLS, formText, hasSection, setFormText } from '../../../vendor/calendar-ui/formEditing.js'
import { publicText } from '../../../vendor/calendar-ui/registrationText.js'
import ThemePicker from '../ThemePicker.jsx'
import { PayInstructions, PriceAndWays } from './FormPayment.jsx'
import WritingIn from './WritingIn.jsx'

// Everything about a sign-up form that is not a question, on a page of its own.

const TOOLS = {
  teams: ['Teams', 'Put people in teams by age and gender, each team with its own leaders.'],
  'check-in': ['Check-in', 'Mark who is here each day, and who picked them up.'],
  messages: ['Messages', 'Email everyone who signed up, one team, or those who haven’t paid.'],
}

const Check = ({ checked, onChange, children, about }) => <label className={`editor__check${about ? ' form-switch' : ''}`}>
  <input type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} /> <span>{children}{about && <small className="muted">{about}</small>}</span></label>

/** At an event of several days: does check-in start over each day, or do people stay overnight? */
function CheckInDays({ form, change }) {
  return <label className="field form-under"><span>At the end of each day</span><select value={form.checkIn ?? 'daily'} onChange={event => change({ ...form, checkIn: event.target.value })}>
    <option value="daily">Everyone goes home (a day camp)</option><option value="stay">People stay overnight</option></select>
    <small className="muted">{form.checkIn === 'stay' ? 'Once checked in, people stay checked in until they are picked up.' : 'Everyone is checked in again each day.'}</small></label>
}

/** Teams, Check-in and Messages: each event has only the ones its organizers turn on. `nights`: it lasts several days. */
export function Tools({ form, change, nights = false }) {
  return <fieldset className="editor__group">
    <legend>This event also uses</legend>
    {FORM_TOOLS.map(tool => <Fragment key={tool}><Check about={TOOLS[tool][1]} checked={form.tools.includes(tool)}
      onChange={on => change({ ...form, tools: FORM_TOOLS.filter(item => item === tool ? on : form.tools.includes(item)) })}>{TOOLS[tool][0]}</Check>
      {tool === 'check-in' && nights && form.tools.includes(tool) && <CheckInDays form={form} change={change} />}</Fragment>)}
    <p className="muted editor__hint">Each one you turn on gets its own tab beside Sign-ups. Turning one off hides it and keeps what is in it.</p>
  </fieldset>
}

export default function FormSettings({ form, change, zone, language, setLanguage, stripe, theme, setTheme, nights }) {
  const set = (patch, key) => change({ ...form, ...patch }, key)
  // Times are the event's own, wherever the organizer is.
  const time = name => ({ type: 'datetime-local', value: form[name] ? localDateTime(form[name], zone) : '', onChange: event => set({ [name]: event.target.value ? localToInstant(event.target.value, zone) : null }) })
  const number = (value, least, most) => Math.min(most, Math.max(least, Math.round(Number(value)) || least))
  const paid = hasSection(form, 'payment')
  return <>
    <fieldset className="editor__group">
      <legend>Signing up</legend>
      <Check checked={form.enabled} onChange={enabled => set({ enabled })}>People can sign up on the event page</Check>
      <div className="editor__row">
        <label className="field"><span>Opens (optional)</span><input {...time('opensAt')} /></label>
        <label className="field"><span>Closes (optional)</span><input {...time('closesAt')} /></label>
      </div>
      {!form.closesAt && <p className="muted editor__hint">Without a closing time, sign-up closes when the event starts.</p>}
      <label className="field"><span>Places (blank: no limit)</span><input type="number" inputMode="numeric" min="1" max={FORM_LIMITS.capacity} value={form.capacity ?? ''}
        onChange={event => set({ capacity: event.target.value ? number(event.target.value, 1, FORM_LIMITS.capacity) : null }, 'capacity')} /></label>
      {form.capacity !== null && <Check checked={form.waitlist} onChange={waitlist => set({ waitlist })}>Keep a waitlist when it is full</Check>}
    </fieldset>
    <fieldset className="editor__group">
      <legend>Page theme</legend>
      <ThemePicker value={theme} onChange={setTheme} />
      <p className="muted editor__hint">The whole event page sits on it. Preview shows how it looks.</p>
    </fieldset>
    <Tools form={form} change={change} nights={nights} />
    <fieldset className="editor__group">
      <legend>Who signs up</legend>
      <label className="field"><span>Phone number</span><select value={form.phone} onChange={event => set({ phone: event.target.value })}>
        <option value="off">Do not ask</option><option value="optional">Optional</option><option value="required">Required</option></select></label>
      {hasSection(form, 'people') ? <label className="field"><span>Most people in one sign-up</span><input type="number" inputMode="numeric" min="2" max={FORM_LIMITS.maxPartySize} value={form.maxPartySize}
        onChange={event => set({ maxPartySize: number(event.target.value, 2, FORM_LIMITS.maxPartySize) }, 'party')} /></label>
        : <p className="form-line"><span>Each person signs up on their own.</span> <button type="button" className="button" onClick={() => change(addSection(form, 'people'))}>Let one sign-up include several people</button></p>}
    </fieldset>
    <fieldset className="editor__group">
      <legend>Price and payment</legend>
      {paid ? <>
        <PriceAndWays form={form} change={change} stripe={stripe} />
        <label className="field form-short"><span>Currency</span><input value={form.currency} maxLength={3} autoCapitalize="characters" onChange={event => set({ currency: event.target.value.toUpperCase() }, 'currency')} /></label>
      </> : <p className="form-line"><span>Free.</span> <button type="button" className="button" disabled={form.sections.length >= FORM_LIMITS.sections} onClick={() => change(addSection(form, 'payment'))}>Set a price</button></p>}
    </fieldset>
    <fieldset className="editor__group">
      <legend>After signing up</legend>
      <WritingIn form={form} language={language} setLanguage={setLanguage} />
      {paid && <PayInstructions form={form} change={change} language={language} />}
      <label className="field"><span>Message shown and emailed (optional)</span><textarea rows={3} maxLength={FORM_LIMITS.confirmation} value={formText(form, 'confirmationMessage', language)}
        placeholder={language === form.language ? undefined : form.confirmationMessage} onChange={event => change(setFormText(form, 'confirmationMessage', event.target.value, language), `confirmation:${language}`)} /></label>
    </fieldset>
    <fieldset className="editor__group">
      <legend>Language</legend>
      <label className="field form-short"><span>The form is written in</span><select value={form.language} onChange={event => { set({ language: event.target.value }); setLanguage(null) }}>
        {FORM_LANGUAGES.map(code => <option key={code} value={code}>{publicText(code).languageName}</option>)}</select></label>
      <p className="muted editor__hint">The other language is a translation, for people who switch the form to it.</p>
    </fieldset>
  </>
}
