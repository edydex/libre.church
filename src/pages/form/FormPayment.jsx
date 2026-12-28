import { addPriceQuestion, FORM_LIMITS, formText, presetQuestions, priceRuleSources, setFormText } from '../../../vendor/calendar-ui/formEditing.js'
import { money } from '../../lib/format.js'
import { costs } from './words.js'

// The price of a sign-up and how people pay it.

const KINDS = [['stripe', 'Pay online (card or bank)', ''], ['zelle', 'Zelle', 'Email or phone registered with Zelle'], ['cashapp', 'Cash App', '$cashtag'], ['venmo', 'Venmo', '@username'],
  ['paypal', 'PayPal', 'PayPal.Me name'], ['other', 'Another way', 'Details, or an https:// link']]
const hint = kind => KINDS.find(([key]) => key === kind)[2]
const cents = value => value === '' ? null : Math.min(FORM_LIMITS.priceCents, Math.max(0, Math.round(Number(value) * 100) || 0))
const amount = value => value === null || value === undefined ? '' : value / 100

function PriceByAnswer({ form, change }) {
  const sources = priceRuleSources(form), rule = form.priceBy, presets = presetQuestions(form)
  const source = rule && sources.find(question => question.id === rule.question)
  const set = (priceBy, key) => change({ ...form, priceBy }, key)
  if (!sources.length && !presets.length) return null
  return <>
    {sources.length > 0 && <label className="editor__check"><input type="checkbox" checked={Boolean(rule)} onChange={event => set(event.target.checked ? { question: sources[0].id, prices: [] } : null)} /> Different prices depending on an answer</label>}
    {source && <>
      {sources.length > 1 && <label className="field"><span>Which question</span><select value={source.id} onChange={event => set({ question: event.target.value, prices: [] })}>{sources.map(item => <option key={item.id} value={item.id}>{item.label || '…'}</option>)}</select></label>}
      <fieldset className="form-choices"><legend>{source.label}</legend>
        {source.options.filter(Boolean).map(option => <label key={option} className="form-price"><span>{option}</span>
          <input type="number" inputMode="decimal" min="0" step="0.01" aria-label={`Price per person for “${option}”`} placeholder={form.priceCents ? String(form.priceCents / 100) : 'Free'}
            value={amount(rule.prices.find(price => price.answer === option)?.priceCents)}
            onChange={event => { const others = rule.prices.filter(price => price.answer !== option), priceCents = cents(event.target.value); set({ ...rule, prices: priceCents === null ? others : [...others, { answer: option, priceCents }] }, `price:${option}`) }} /></label>)}
        <p className="muted editor__hint">A blank one uses the main price.</p></fieldset>
    </>}
    {!rule && presets.length > 0 && <div className="form-presets"><p className="muted editor__hint">{sources.length ? 'Or set' : 'To set'} a price per answer, ask in the first section:</p>
      {presets.map(preset => <button key={preset.label} type="button" className="button" onClick={() => change(addPriceQuestion(form, preset))}>{preset.label}</button>)}</div>}
  </>
}

/** The 2nd, 3rd, … person signed up together pays a percent of the price; the last line covers everyone after. */
function FamilyPrices({ form, change }) {
  const steps = form.groupPricing, set = (groupPricing, key) => change({ ...form, groupPricing }, key)
  return <>
    <label className="editor__check"><input type="checkbox" checked={steps.length > 0} onChange={event => set(event.target.checked ? [80, 50, 0] : [])} /> Lower prices for families signed up together</label>
    {steps.length > 0 && <fieldset className="form-choices"><legend>What each person pays, in percent</legend>
      <div className="form-price"><span>Person 1</span><span>100% · {money(form.priceCents || 0, form.currency)}</span></div>
      {steps.map((percent, index) => <div key={index} className="form-price"><span>Person {index + 2}{index === steps.length - 1 && ' and after'}</span>
        <span className="form-price__percent"><input type="number" inputMode="numeric" min="0" max="100" aria-label={`Percent of the price for person ${index + 2}`} value={percent}
          onChange={event => set(steps.map((step, at) => at === index ? Math.max(0, Math.min(100, Math.round(Number(event.target.value) || 0))) : step), `family:${index}`)} />%
          <span className="muted">{percent ? money(Math.round((form.priceCents || 0) * percent / 100), form.currency) : 'Free'}</span></span></div>)}
      <div className="form-question__actions">
        {steps.length < FORM_LIMITS.groupPricing && <button type="button" className="export__link" onClick={() => set([...steps, steps.at(-1)])}>+ Add a person</button>}
        {steps.length > 1 && <button type="button" className="export__link" onClick={() => set(steps.slice(0, -1))}>Remove the last</button>}
      </div>
      {form.maxPartySize < 2 && <p className="error">Families can’t sign up together yet: add the Who’s coming section.</p>}
    </fieldset>}
  </>
}

/** The price of a sign-up, and the ways to pay it: on the Form settings page and in the form's Payment section. */
export function PriceAndWays({ form, change, stripe }) {
  const methods = form.paymentMethods, set = (paymentMethods, key) => change({ ...form, paymentMethods }, key)
  const update = (index, patch, key) => set(methods.map((method, at) => at === index ? { ...method, ...patch } : method), key)
  return <>
    <label className="field form-short"><span>Price per person ({form.currency})</span><input type="number" inputMode="decimal" min="0" step="0.01" placeholder="Free" value={amount(form.priceCents)}
      onChange={event => change({ ...form, priceCents: cents(event.target.value) || null }, 'price')} /></label>
    <PriceByAnswer form={form} change={change} />
    {costs(form) && <FamilyPrices form={form} change={change} />}
    <h3>Ways to pay</h3>
    <p className="muted editor__hint">After signing up, people see these with their total and a reference number. You mark each sign-up as paid; paying online marks it by itself.</p>
    {methods.map((method, index) => <div key={index} className="form-method">
      <label className="field"><span>Way to pay {index + 1}</span><select value={method.kind} onChange={event => update(index, { kind: event.target.value })}>{KINDS.map(([kind, name]) => <option key={kind} value={kind}>{name}</option>)}</select></label>
      {method.kind === 'stripe' ? <p className={stripe ? 'muted editor__hint' : 'editor__hint'}>{stripe === 'test' ? 'Card payments are in test mode: no real money moves.' : stripe ? 'Uses the church’s Stripe account.'
        : 'Stripe is not connected yet, so people do not see this option. It appears by itself once an administrator connects Stripe in Church settings.'}</p>
        : <label className="field"><span>{hint(method.kind)}</span><input value={method.handle} maxLength={FORM_LIMITS.handle} onChange={event => update(index, { handle: event.target.value }, `handle:${index}`)} /></label>}
      <label className="field"><span>{method.kind === 'other' ? 'Name, such as “Cash at the door”' : 'Name shown (optional)'}</span><input value={method.label} maxLength={FORM_LIMITS.methodLabel} onChange={event => update(index, { label: event.target.value }, `name:${index}`)} /></label>
      <button type="button" className="export__link form-danger" onClick={() => set(methods.filter((_, at) => at !== index))}>Remove</button>
    </div>)}
    {methods.length < FORM_LIMITS.paymentMethods && <button type="button" className="button form-add" onClick={() => set([...methods, { kind: methods.length || !stripe ? 'zelle' : 'stripe', handle: '', label: '' }])}>Add a way to pay</button>}
  </>
}

/** How to pay in the organizer's own words, in either language of the form. */
export function PayInstructions({ form, change, language }) {
  return <label className="field"><span>How to pay, in your words (optional)</span><textarea rows={3} maxLength={FORM_LIMITS.instructions} value={formText(form, 'paymentInstructions', language)}
    placeholder={language === form.language ? undefined : form.paymentInstructions} onChange={event => change(setFormText(form, 'paymentInstructions', event.target.value, language), `instructions:${language}`)} /></label>
}

export default function FormPayment({ form, change, language, stripe, close }) {
  return <div className="form-question__editor">
    {language === form.language && <PriceAndWays form={form} change={change} stripe={stripe} />}
    <PayInstructions form={form} change={change} language={language} />
    <div className="form-question__actions"><button type="button" className="button" onClick={close}>Done</button></div>
  </div>
}
