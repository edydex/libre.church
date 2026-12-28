import { useEffect, useRef, useState } from 'react'
import {
  addChildren, addQuestion, addRuleQuestion, addSection, answerNames, canMoveQuestion, duplicateQuestion, followUpSources, FORM_LIMITS, hasSection, moveQuestion, offersChildren, presetQuestions,
  questionText, removeQuestion, removeSection, sectionRuleSources, sectionText, setAnswerNames, setQuestionText, setQuestionType, setSectionRule, setSectionText, updateQuestion,
} from '../../../vendor/calendar-ui/formEditing.js'
import { publicText } from '../../../vendor/calendar-ui/registrationText.js'
import RowMenu from '../../show/RowMenu.jsx'
import FormPayment from './FormPayment.jsx'
import { priceLine, questionLine, sectionRule, TYPES } from './words.js'
import WritingIn from './WritingIn.jsx'

// The form's sections and questions, in the order people see them. A question opens in place to be changed.

const BUILT_IN = { about: 'aboutYou', people: 'whoComing', stay: 'stay', payment: 'payment', custom: 'questionsTitle' }
const builtIn = (section, language) => publicText(language)[BUILT_IN[section.kind]]
const SECTIONS = [
  ['people', 'Who’s coming', 'How many people, and questions for each person, like name and age.'],
  ['stay', 'Stay', 'Whether they need a place to sleep, and who they’d like to stay with.'],
  ['payment', 'Payment', 'Price per person, the total, and how they’ll pay.'],
  ['custom', 'Blank section', 'A title, and your own questions.'],
]

/** The answers people choose from, one box each. Enter adds the next; pasted lines become answers. */
function Choices({ question, names, setNames, translating }) {
  const list = useRef(null)
  const [focus, setFocus] = useState(null)
  useEffect(() => { if (focus !== null) { list.current?.querySelectorAll('input')[focus]?.focus(); setFocus(null) } }, [focus])
  const full = names.length >= FORM_LIMITS.options
  const add = at => { if (!full) { setNames([...names.slice(0, at), '', ...names.slice(at)]); setFocus(at) } }
  return <fieldset className="form-choices" ref={list}>
    <legend>Answers to choose from</legend>
    {names.map((name, index) => <div key={index} className="form-choices__row">
      <input aria-label={translating ? `“${question.options[index]}” in this language` : `Answer ${index + 1}`} value={name} maxLength={FORM_LIMITS.optionLength} placeholder={translating ? question.options[index] : undefined}
        onChange={event => setNames(names.map((item, at) => at === index ? event.target.value : item))}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (!translating) add(index + 1) } }}
        onPaste={event => {
          const lines = event.clipboardData.getData('text').split(/\r?\n/).map(line => line.trim()).filter(Boolean)
          if (translating || lines.length < 2) return
          event.preventDefault()
          setNames([...names.slice(0, index), ...(name ? [name] : []), ...lines, ...names.slice(index + 1)].slice(0, FORM_LIMITS.options))
        }} />
      {!translating && names.length > 1 && <button type="button" className="form-icon" aria-label={`Remove answer ${index + 1}`} title="Remove" onClick={() => setNames(names.filter((_, at) => at !== index))}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></button>}
    </div>)}
    {!translating && !full && <button type="button" className="export__link" onClick={() => add(names.length)}>+ Add an answer</button>}
  </fieldset>
}

function QuestionEditor({ form, question, change, language, open }) {
  const translating = language !== form.language, box = useRef(null)
  const update = (patch, key) => change(updateQuestion(form, question.id, patch), key)
  const text = field => ({ value: questionText(form, question, field, language), maxLength: FORM_LIMITS[field], placeholder: translating ? question[field] : undefined,
    onChange: event => change(setQuestionText(form, question, field, event.target.value, language), `${field}:${question.id}:${language}`) })
  const choices = question.type === 'choice' || question.type === 'choices'
  const sources = followUpSources(form, question)
  const rule = question.showIf ? JSON.stringify([question.showIf.question, question.showIf.answer]) : ''
  const copy = () => { const next = duplicateQuestion(form, question.id); if (next.id) { change(next.form); open(next.id) } }
  // A new question is ready to be typed over.
  useEffect(() => { box.current?.select() }, [])
  return <div className="form-question__editor">
    <label className="field"><span>Question</span><input ref={box} {...text('label')} /></label>
    {!translating && <label className="field"><span>Kind of answer</span><select value={question.type} onChange={event => change(setQuestionType(form, question.id, event.target.value))}>
      {TYPES.map(([type, label]) => <option key={type} value={type}>{label}</option>)}</select></label>}
    {choices && <Choices question={question} translating={translating} names={answerNames(form, question, language)} setNames={names => change(setAnswerNames(form, question, names, language), `answers:${question.id}:${language}:${names.length}`)} />}
    <label className="field"><span>Help under the question (optional)</span><input {...text('help')} /></label>
    {!translating && <>
      <label className="editor__check"><input type="checkbox" checked={question.required} onChange={event => update({ required: event.target.checked })} /> Required</label>
      {hasSection(form, 'people') && <label className="editor__check"><input type="checkbox" checked={question.perPerson} onChange={event => update({ perPerson: event.target.checked })} /> Ask for each person, like a name or an age</label>}
      {sources.length > 0 && <label className="field"><span>When to ask</span><select value={rule} onChange={event => { const [source, answer] = event.target.value ? JSON.parse(event.target.value) : []; update({ showIf: source ? { question: source, answer } : null }) }}>
        <option value="">Always</option>
        {sources.map(source => source.type === 'checkbox' ? <option key={source.id} value={JSON.stringify([source.id, true])}>Only if “{source.label}” is checked</option>
          : <optgroup key={source.id} label={source.label || '…'}>{source.options.filter(Boolean).map(answer => <option key={answer} value={JSON.stringify([source.id, answer])}>Only if “{answer}”</option>)}</optgroup>)}
      </select></label>}
      {form.sections.length > 1 && <label className="field"><span>Section</span><select value={question.section} onChange={event => update({ section: event.target.value })}>
        {form.sections.map((section, index) => <option key={section.id} value={section.id}>{index + 1}. {sectionText(form, section, form.language, builtIn(section, form.language))}</option>)}</select></label>}
    </>}
    <div className="form-question__actions">
      <button type="button" className="button" onClick={() => open(null)}>Done</button>
      {!translating && <>
        <button type="button" className="form-icon" aria-label="Move up" title="Move up" disabled={!canMoveQuestion(form, question.id, -1)} onClick={() => change(moveQuestion(form, question.id, -1))}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6" /></svg></button>
        <button type="button" className="form-icon" aria-label="Move down" title="Move down" disabled={!canMoveQuestion(form, question.id, 1)} onClick={() => change(moveQuestion(form, question.id, 1))}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14m-6-6 6 6 6-6" /></svg></button>
        <button type="button" className="export__link" disabled={form.questions.length >= FORM_LIMITS.questions} onClick={copy}>Duplicate</button>
        <button type="button" className="export__link form-danger" onClick={() => { change(removeQuestion(form, question.id)); open(null) }}>Delete</button>
      </>}
    </div>
  </div>
}

function Question({ form, question, change, language, open, setOpen }) {
  if (open === question.id) return <li className="form-question form-question--open"><QuestionEditor form={form} question={question} change={change} language={language} open={setOpen} /></li>
  return <li className="form-question"><button type="button" onClick={() => setOpen(question.id)}>
    <strong>{questionText(form, question, 'label', language) || question.label || 'A question without words'}</strong>
    <small className="muted">{questionLine(form, question)}</small></button></li>
}

const PHONE = [['required', 'Required'], ['optional', 'Optional'], ['off', 'Do not ask']]
/** What the first section asks on every form: a name, an email, and a phone number if the organizer wants one. */
function AlwaysAsked({ form, change, language, open, setOpen }) {
  const words = publicText(language)
  return <>
    {[words.name, words.email].map(label => <li key={label} className="form-question form-question--fixed"><strong>{label}</strong><small className="muted">Short answer · Required on every form</small></li>)}
    {open === 'phone' ? <li className="form-question form-question--open"><div className="form-question__editor">
      <label className="field"><span>Phone number</span><select value={form.phone} onChange={event => change({ ...form, phone: event.target.value })}>
        {PHONE.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <div className="form-question__actions"><button type="button" className="button" onClick={() => setOpen(null)}>Done</button></div></div></li>
      : <li className="form-question"><button type="button" onClick={() => setOpen('phone')}><strong>{words.phone}</strong>
        <small className="muted">{form.phone === 'off' ? 'Not asked' : `Short answer${form.phone === 'required' ? ' · Required' : ''}`}</small></button></li>}
  </>
}

/** When a section is shown: always, or only for some answers of an earlier question. */
function SectionRule({ form, section, change, close }) {
  const sources = sectionRuleSources(form, section), presets = presetQuestions(form), rule = section.showIf
  const source = rule && sources.find(question => question.id === rule.question)
  const set = next => change(setSectionRule(form, section.id, next))
  return <div className="form-question__editor">
    <label className="field"><span>When to show this section</span><select value={source ? source.id : ''} onChange={event => {
      const next = sources.find(question => question.id === event.target.value)
      set(next ? { question: next.id, answers: next.type === 'checkbox' ? [] : next.options.filter(Boolean).slice(0, 1) } : null)
    }}><option value="">Always</option>{sources.map(item => <option key={item.id} value={item.id}>{item.type === 'checkbox' ? `Only if “${item.label}” is checked` : `Depending on “${item.label}”`}</option>)}</select></label>
    {source && source.type !== 'checkbox' && <fieldset className="form-choices"><legend>Show it to people who answer</legend>
      {source.options.filter(Boolean).map(option => <label key={option} className="editor__check"><input type="checkbox" checked={rule.answers.includes(option)} disabled={rule.answers.length === 1 && rule.answers[0] === option}
        onChange={event => set({ ...rule, answers: source.options.filter(item => item === option ? event.target.checked : rule.answers.includes(item)) })} /> {option}</label>)}</fieldset>}
    {source && <p className="muted editor__hint">{section.kind === 'payment' ? 'People who don’t see this section pay nothing.' : 'People who don’t see this section aren’t asked its questions.'}</p>}
    {presets.length > 0 && <div className="form-presets"><p className="muted editor__hint">{sources.length ? 'Or ask' : 'It can depend on a question in an earlier section. Ask'} in the first section:</p>
      {presets.map(preset => <button key={preset.label} type="button" className="button" onClick={() => change(addRuleQuestion(form, section.id, preset))}>{preset.label}</button>)}</div>}
    <div className="form-question__actions"><button type="button" className="button" onClick={close}>Done</button></div>
  </div>
}

function Section({ form, section, index, change, language, open, setOpen, stripe }) {
  const questions = form.questions.filter(question => question.section === section.id), ruling = `rule:${section.id}`
  const add = () => { const next = addQuestion(form, section.id, { perPerson: section.kind === 'people' }); if (next.id) { change(next.form); setOpen(next.id) } }
  const remove = () => {
    if (questions.length && !window.confirm(`Remove this section and its ${questions.length === 1 ? 'question' : `${questions.length} questions`}?`)) return
    change(removeSection(form, section.id)); setOpen(null)
  }
  const title = builtIn(section, language), rule = sectionRule(form, section), each = section.kind === 'people' && questions.some(question => question.perPerson)
  return <section className="form-section" aria-label={sectionText(form, section, form.language, builtIn(section, form.language))}>
    <div className="form-section__head">
      <span className="form-section__number" aria-hidden="true">{index + 1}</span>
      <input className="form-section__title" aria-label={`Title of section ${index + 1}`} maxLength={FORM_LIMITS.sectionTitle} value={sectionText(form, section, language, title)}
        placeholder={language === form.language ? title : section.title || title} onChange={event => change(setSectionText(form, section.id, event.target.value, language, title), `title:${section.id}:${language}`)} />
      {section.kind !== 'about' && <RowMenu label={`Options for section ${index + 1}`} below={70}>
        {section.kind !== 'people' && <button type="button" role="menuitem" onClick={() => setOpen(ruling)}>When to show</button>}
        <button type="button" role="menuitem" className="show-menu__danger" onClick={remove}>Remove section</button></RowMenu>}
    </div>
    {open === ruling ? <SectionRule form={form} section={section} change={change} close={() => setOpen(null)} />
      : rule && <button type="button" className="export__link form-rule" onClick={() => setOpen(ruling)}>{rule}</button>}
    {section.kind === 'people' && <p className="muted editor__hint">Asks how many people are coming, up to {form.maxPartySize}.{each && ' These are asked for each person:'}</p>}
    {section.kind === 'payment' && (open === 'payment' ? <FormPayment form={form} change={change} language={language} stripe={stripe} close={() => setOpen(null)} />
      : <div className="form-question"><button type="button" onClick={() => setOpen('payment')}><strong>Price and ways to pay</strong>
        <small className="muted">{priceLine(form)} {form.paymentMethods.length ? '' : 'No ways to pay yet.'}</small></button></div>)}
    {(section.kind === 'about' || questions.length > 0) && <ul className="form-questions">
      {section.kind === 'about' && <AlwaysAsked form={form} change={change} language={language} open={open} setOpen={setOpen} />}
      {questions.map(question => <Question key={question.id} form={form} question={question} change={change} language={language} open={open} setOpen={setOpen} />)}</ul>}
    {language === form.language && form.questions.length < FORM_LIMITS.questions && <button type="button" className="export__link form-add" onClick={add}>+ Add a question{section.kind === 'people' ? ' for each person' : ''}</button>}
  </section>
}

export default function FormQuestions({ form, change, language, setLanguage, open, setOpen, stripe }) {
  const [adding, setAdding] = useState(false)
  const insert = next => { change(next); setAdding(false) }
  return <>
    <WritingIn form={form} language={language} setLanguage={setLanguage} />
    {form.sections.map((section, index) => <Section key={section.id} form={form} section={section} index={index} change={change} language={language} open={open} setOpen={setOpen} stripe={stripe} />)}
    {language === form.language && form.sections.length < FORM_LIMITS.sections && <div className="form-sections">
      <button type="button" className="button" aria-expanded={adding} onClick={() => setAdding(!adding)}>Add a section</button>
      {adding && <div className="form-start">
        {offersChildren(form) && <button type="button" className="form-choice" onClick={() => insert(addChildren(form))}><strong>Children</strong><span>For a camp or club: each child’s name, age, gender, allergies and medications, who may pick up, and permission.</span></button>}
        {SECTIONS.filter(([kind]) => kind === 'custom' || !hasSection(form, kind)).map(([kind, name, about]) => <button key={kind} type="button" className="form-choice"
          onClick={() => { insert(addSection(form, kind)); if (kind === 'payment') setOpen('payment') }}><strong>{name}</strong><span>{about}</span></button>)}
      </div>}
    </div>}
  </>
}
