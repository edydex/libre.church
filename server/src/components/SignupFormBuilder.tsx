'use client'

// The sign-up form builder: the event page as visitors see it, on its theme, edited in place.
// Click a question to change it in the side panel; + Add section offers ready-made sections
// (Who’s coming, Stay, Payment); "When to show" shows a section only for some answers (Stay for
// guests, Payment for members), and Payment can charge a different price per answer. The floating
// button previews the real form, which works as it will for visitors (nothing is sent). Everything
// edits the event's own fields, so Save saves the event.

import { useField, useForm, useFormFields } from '@payloadcms/ui'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { formatEventShort } from '../../packages/calendar-core/index.js'
import {
  addChildren, addPriceQuestion, addQuestion, addRuleQuestion, addSection, answerNames, canMoveQuestion, duplicateQuestion, explicitForm, followUpSources, formText, hasSection, moveQuestion,
  offersChildren, presetQuestions, priceRuleSources, questionText, removeQuestion, removeSection, sectionRuleSources, sectionText, setAnswerNames, setFormText, setQuestionText, setQuestionType,
  setSectionRule, setSectionText, tidyForm, updateQuestion, type Preset,
} from '../../packages/calendar-ui/formEditing.js'
import RegistrationForm from '../../packages/calendar-ui/RegistrationForm.jsx'
import { publicText } from '../../packages/calendar-ui/registrationText.js'
import { COVER_PRESET_LABELS, COVER_PRESETS, coverPresetPath, isCoverPreset } from '../lib/coverPresets'
import { editLiveField, followLiveField, startLiveField } from '../lib/liveField'
import {
  FORM_LANGUAGES, FORM_TOOLS, hasPrice, LIMITS, PAYMENT_KINDS, previewForm, QUESTION_TYPES, RegistrationError, validateRegistrationField,
  type FormLanguage, type FormTool, type FormTranslation, type PaymentKind, type QuestionType, type RegistrationQuestion, type RegistrationSection, type RegistrationSettings,
  type SectionKind, type SectionRule,
} from '../lib/eventRegistration'
import { useWorkspaceText } from './useWorkspaceText'

type Text = ReturnType<typeof useWorkspaceText>

export const QUESTION_LABELS: Record<QuestionType, string> = {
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
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
const fromLocalInput = (value: string) => value ? new Date(value).toISOString() : null
const money = (cents: number, currency: string) => {
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD' }).format(cents / 100) }
  catch { return (cents / 100).toFixed(2) }
}

/** "Only if “Are you from our church?” is “Yes” or “No”" */
export function sectionRuleText(t: Text, source: RegistrationQuestion, rule: SectionRule) {
  return source.type === 'checkbox' ? t('Only if “{question}” is checked', { question: source.label || '…' })
    : t('Only if “{question}” is {answers}', { question: source.label || '…', answers: rule.answers.map(answer => t('“{answer}”', { answer })).join(` ${t('or')} `) })
}

/** Consecutive questions grouped by whether they are asked once or for each person. */
const runsOf = (questions: RegistrationQuestion[]) => questions.reduce<Array<{ perPerson: boolean; questions: RegistrationQuestion[] }>>((runs, question) => {
  const last = runs[runs.length - 1]
  if (last && last.perPerson === question.perPerson) last.questions.push(question)
  else runs.push({ perPerson: question.perPerson, questions: [question] })
  return runs
}, [])

type Snapshot = { registration: RegistrationSettings | null; title: string; preset: string | null }
/** Buttons that add a ready-made question to About you. */
function PresetButtons({ presets, add, t, alone }: { presets: Preset[]; add: (preset: Preset) => void; t: Text; alone: boolean }) {
  if (!presets.length) return null
  return <div className="signup-builder__presets">
    <small>{alone ? t('Add a ready-made question to About you:') : t('Or add a ready-made question to About you:')}</small>
    {presets.map(preset => <button key={preset.label} type="button" className="signup-builder__tool" onClick={() => add(preset)}>
      {t('Add “{question}”', { question: preset.label })} <span>({preset.options.join(' / ')})</span></button>)}
  </div>
}

/** An event field the builder edits, kept here as well as in Payload's form, so text boxes keep the caret where you type. */
function useLiveField<T>(path: string): [T, (next: T) => void] {
  const { value, setValue } = useField<T>({ path })
  const [live, setLive] = useState(() => startLiveField(value))
  const current = followLiveField(live, value)
  if (current !== live) setLive(current)
  const set = (next: T) => { setLive(state => editLiveField(state, next)); setValue(next) }
  return [current.value, set]
}

export default function SignupFormBuilder({ path, onClose }: { path: string; onClose: () => void }) {
  const t = useWorkspaceText()
  const [value, setValue] = useLiveField<RegistrationSettings | null>(path)
  const [title, setTitle] = useLiveField<string>('title')
  const { value: preset, setValue: setPreset } = useField<string | null>({ path: 'coverPreset' })
  const startsAt = useFormFields(([fields]) => fields.startsAt?.value) as string | undefined
  const endsAt = useFormFields(([fields]) => fields.endsAt?.value) as string | undefined
  const allDay = useFormFields(([fields]) => fields.allDay?.value) as boolean | undefined
  const timeZone = useFormFields(([fields]) => fields.timeZone?.value) as string | undefined
  const recurrence = useFormFields(([fields]) => fields.recurrence?.value) as string | undefined
  const hasCover = Boolean(useFormFields(([fields]) => fields.coverImage?.value))
  const { submit } = useForm()

  const settings = useMemo(() => explicitForm(value, t.language === 'ru' ? 'ru' : 'en'), [value, t.language])
  // The language the text boxes write: the form's own, or a translation for visitors who switch the form to another.
  const [chosenLanguage, setChosenLanguage] = useState<FormLanguage | null>(null)
  const writing = chosenLanguage ?? settings.language
  const translating = writing !== settings.language
  const visitor = publicText(writing)
  const problem = useMemo(() => {
    const result = validateRegistrationField(value ? { ...value, enabled: true } : value, recurrence)
    return result === true ? '' : result
  }, [value, recurrence])
  const theme = isCoverPreset(preset) ? preset : null

  const [mode, setMode] = useState<'edit' | 'settings' | 'preview'>('edit')
  const [selected, setSelected] = useState<string | null>(null)
  const [menu, setMenu] = useState(false)
  const [previewRun, setPreviewRun] = useState(0)
  const [saving, setSaving] = useState(false)
  const editing = mode === 'edit', previewing = mode === 'preview'
  const go = (next: typeof mode) => { setMode(next); setSelected(null); setMenu(false) }

  // Undo and redo: snapshots of what the builder changes; typing in one box within a moment is one step.
  const history = useRef({ past: [] as Snapshot[], future: [] as Snapshot[], key: '', at: 0 })
  const [, setHistoryVersion] = useState(0)
  const snapshot = (): Snapshot => ({ registration: value ?? null, title: title ?? '', preset: preset ?? null })
  const record = (key = '') => {
    const now = Date.now()
    const h = history.current
    if (!(key && key === h.key && now - h.at < 1200)) { h.past.push(snapshot()); if (h.past.length > 200) h.past.shift() }
    h.future = []; h.key = key; h.at = now
    setHistoryVersion(version => version + 1)
  }
  const restore = (from: Snapshot[], to: Snapshot[]) => {
    const target = from.pop()
    if (!target) return
    to.push(snapshot())
    history.current.key = ''
    setValue(target.registration); setTitle(target.title); setPreset(target.preset)
    setHistoryVersion(version => version + 1)
  }
  const undo = () => restore(history.current.past, history.current.future)
  const redo = () => restore(history.current.future, history.current.past)
  const keys = useRef({ undo, redo, editing: !previewing })
  keys.current = { undo, redo, editing: !previewing }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setMenu(false); return }
      if (!keys.current.editing || !(event.ctrlKey || event.metaKey) || event.altKey) return
      const key = event.key.toLowerCase()
      if (key === 'z') { event.preventDefault(); if (event.shiftKey) keys.current.redo(); else keys.current.undo() }
      else if (key === 'y' && !event.metaKey) { event.preventDefault(); keys.current.redo() }
    }
    window.addEventListener('keydown', onKey, true)
    const overflow = document.documentElement.style.overflow
    document.documentElement.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey, true); document.documentElement.style.overflow = overflow }
  }, [])

  const change = (next: RegistrationSettings, key?: string) => { record(key); setValue(tidyForm({ ...next, enabled: true })) }
  const update = (patch: Partial<RegistrationSettings>, key?: string) => change({ ...settings, ...patch }, key)
  const words = { translating, writing, original: publicText(settings.language).languageName }
  const sectionName = (kind: SectionKind) => ({ about: visitor.aboutYou, people: visitor.whoComing, stay: visitor.stay, payment: visitor.payment, custom: visitor.questionsTitle })[kind]
  // The organizer's text in the language being written; a translation falls back to the text as written.
  const answerName = (question: RegistrationQuestion, option: string) => answerNames(settings, question, writing)[question.options.indexOf(option)] || option
  const sectionTitle = (section: RegistrationSection) => sectionText(settings, section, writing, sectionName(section.kind))
  const text = (field: keyof FormTranslation) => formText(settings, field, writing)
  const setText = (field: keyof FormTranslation, value: string) => change(setFormText(settings, field, value, writing), `${field}:${writing}`)
  const label = (question: RegistrationQuestion, field: 'label' | 'help', value: string) => change(setQuestionText(settings, question, field, value, writing), `${field}:${question.id}:${writing}`)
  const renameSection = (section: RegistrationSection, value: string) => change(setSectionText(settings, section.id, value, writing, sectionName(section.kind)), `section:${section.id}:${writing}`)
  const addKind = (kind: SectionKind) => { setMenu(false); change(addSection(settings, kind)); setSelected(kind === 'payment' ? 'payment' : null) }
  const dropSection = (section: RegistrationSection) => { change(removeSection(settings, section.id)); setSelected(null) }
  const dropQuestion = (id: string) => { change(removeQuestion(settings, id)); if (selected === id) setSelected(null) }
  const added = (next: { form: RegistrationSettings; id: string | null }) => { if (next.id) { change(next.form); setSelected(next.id) } }
  const presets = presetQuestions(settings)

  // --- preview: the real form, answered by this builder instead of the server
  const previewApi = useMemo(() => {
    return async (apiPath: string, init: { method?: string; body?: unknown } = {}) => {
      const sending = Boolean(init.method) && init.method !== 'GET'
      if (sending && !/\/registration$/.test(apiPath)) return { ok: false, status: 400, data: { error: t('This is a preview: nothing is sent.') } }
      try { return { ok: true, status: 200, data: previewForm(settings, sending ? init.body : undefined) } }
      catch (error) {
        if (error instanceof RegistrationError) return { ok: false, status: error.status, data: { error: error.message, field: error.field } }
        throw error
      }
    }
  }, [settings, t])

  const save = async () => {
    setSaving(true)
    try { await submit() } finally { setSaving(false) }
  }

  const priceTag = settings.priceCents ? t('{price} per person', { price: money(settings.priceCents, settings.currency) })
    : hasPrice(settings) ? t('Price depends on an answer') : t('Free')
  const selectedSection = selected?.startsWith('section:') ? settings.sections.find(section => `section:${section.id}` === selected) ?? null : null
  const priceSource = settings.priceBy ? settings.questions.find(question => question.id === settings.priceBy?.question) : null
  const selectedQuestion = settings.questions.find(question => question.id === selected) ?? null
  const dateLine = startsAt ? formatEventShort({ startsAt, endsAt, allDay, timeZone }, t.language === 'ru' ? 'ru-RU' : 'en-US') : ''
  const templates = ([['people', t('Who’s coming'), t('How many people, and questions for each person, like name and age.')],
    ['stay', t('Stay'), t('Whether they need a place to sleep, and who they’d like to stay with.')],
    ['payment', t('Payment'), t('Price per person, the total, and how they’ll pay.')],
    ['custom', t('Blank section'), t('A title, and your own questions.')]] as Array<[SectionKind, string, string]>)
    .filter(([kind]) => kind === 'custom' || !hasSection(settings, kind))

  // The event's title and details are in one language; only the form switches.
  const titleField = <textarea className="signup-builder__inline signup-builder__event-title" rows={1} aria-label={t('Event title')} value={title ?? ''}
    readOnly={translating} title={translating ? t('The event title is the same in every language.') : undefined}
    onChange={event => { record('title'); setTitle(event.target.value.replace(/\n/g, ' ')) }} />

  const page = <div className={`church-event${theme ? ` church-event--themed church-event--${theme}` : ''} signup-builder__event`}>
    {theme && <div className="church-event__theme" style={{ backgroundImage: `url("${coverPresetPath(theme)}")` }} aria-hidden="true" />}
    {!hasCover && <header className={theme ? 'church-event__intro' : 'signup-builder__plain-intro'}>
      {dateLine && <p className={theme ? 'church-event__chip' : 'signup-builder__date'}>{dateLine}</p>}
      {editing ? titleField : <h1>{title}</h1>}
    </header>}
    <article>
      {hasCover && <div className="signup-builder__cover">{t('Your cover picture')}</div>}
      {hasCover && (editing ? titleField : <h1>{title}</h1>)}
      <p className="signup-builder__details">{t('The date, place and description show here.')}</p>
      {editing ? <div className="church-signup signup-builder__form">
        <div className="signup-builder__head"><h2>{visitor.title}</h2><span className="signup-builder__tag">{priceTag}</span></div>
        {settings.sections.map((section, index) => {
          const questions = settings.questions.filter(question => question.section === section.id)
          return <section key={section.id} className="church-signup__section signup-builder__section">
            <h3>
              <span className="church-signup__num" aria-hidden="true">{index + 1}</span>
              <input className="signup-builder__inline" aria-label={t('Section title')} maxLength={LIMITS.sectionTitle}
                value={sectionTitle(section)} placeholder={translating ? section.title || sectionName(section.kind) : undefined}
                onChange={event => renameSection(section, event.target.value)} />
              {section.kind === 'about' ? <span className="signup-builder__pill">{t('Always included')}</span> : <>
                {section.kind !== 'people' && <button type="button" className={`signup-builder__tool${selected === `section:${section.id}` ? ' is-on' : ''}`}
                  onClick={() => setSelected(`section:${section.id}`)}>{t('When to show')}</button>}
                <button type="button" className="signup-builder__tool" onClick={() => dropSection(section)}>{t('Remove section')}</button>
              </>}
            </h3>
            {(() => {
              const source = section.showIf ? settings.questions.find(question => question.id === section.showIf?.question) : null
              return source && section.showIf ? <button type="button" className="signup-builder__section-rule" onClick={() => setSelected(`section:${section.id}`)}>
                <span className="signup-builder__pill is-follow-up">{sectionRuleText(t, source, section.showIf)}</span></button> : null
            })()}
            {section.kind === 'about' && <div className="signup-builder__fixed">
              <label>{visitor.name}<input disabled /></label>
              <div className="church-signup__pair">
                <label>{visitor.email}<input disabled /></label>
                {settings.phone !== 'off' && <label><span>{settings.phone === 'required' ? visitor.phone : visitor.phoneOptional}</span><input disabled /></label>}
              </div>
              <small>{t('Always asked. Phone: in Form settings.')}</small>
            </div>}
            {section.kind === 'people' && <div className="signup-builder__fixed">
              <span className="signup-builder__label">{visitor.partySize}</span>
              <span className="church-signup__stepper" aria-hidden="true"><button type="button" disabled>−</button><input disabled value="1" /><button type="button" disabled>+</button></span>
              <small>{t('Up to {count} people in one sign-up (Form settings).', { count: settings.maxPartySize })}</small>
            </div>}
            {section.kind === 'payment' && <button type="button" className={`signup-builder__block signup-builder__pay${selected === 'payment' ? ' is-selected' : ''}`}
              onClick={() => setSelected('payment')}>
              <span className="signup-builder__label">{settings.priceCents ? visitor.total(money(settings.priceCents, settings.currency), 1)
                : hasPrice(settings) ? t('Price depends on an answer') : t('No price yet')}</span>
              {priceSource && settings.priceBy && settings.priceBy.prices.length > 0 && <small>{settings.priceBy.prices.map(price =>
                `${t('“{answer}”', { answer: price.answer })}: ${price.priceCents ? t('{price} per person', { price: money(price.priceCents, settings.currency) }) : t('Free')}`).join(' · ')}</small>}
              <small>{settings.paymentMethods.length ? t('After signing up, people see how to pay: {ways}.', { ways: settings.paymentMethods.map(method => method.label || t(PAYMENT_LABELS[method.kind])).join(', ') })
                : settings.priceCents ? t('Add the ways people can pay.') : t('Add the price and the ways to pay.')}</small>
              <span className="signup-builder__tool">{t('Payment settings')}</span>
            </button>}
            {runsOf(questions).map(run => {
              const blocks = run.questions.map(question => {
                const source = question.showIf ? settings.questions.find(item => item.id === question.showIf?.question) : null
                return <div key={question.id} className={`signup-builder__block${selected === question.id ? ' is-selected' : ''}`}
                  onClick={() => setSelected(question.id)}>
                  <div className="signup-builder__head-row">
                  <textarea className="signup-builder__inline signup-builder__question" rows={1} aria-label={t('Question')} maxLength={LIMITS.label}
                    placeholder={translating ? question.label : t('Question')} value={questionText(settings, question, 'label', writing)} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }}
                    onChange={event => label(question, 'label', event.target.value.replace(/\n/g, ' '))} />
                  {(question.required || source) && <span className="signup-builder__pills">
                    {question.required && <span className="signup-builder__pill">{t('Required')}</span>}
                    {source && <span className="signup-builder__pill is-follow-up">{question.showIf?.answer === true
                      ? t('Only if “{question}” is checked', { question: source.label || '…' })
                      : t('Only if “{question}” is “{answer}”', { question: source.label || '…', answer: String(question.showIf?.answer) })}</span>}
                  </span>}
                  </div>
                  <span className="signup-builder__tools">
                      <button type="button" className="signup-builder__tool" onClick={event => { event.stopPropagation(); setSelected(question.id) }}>{t('Settings')}</button>
                      <button type="button" className="signup-builder__tool" aria-label={t('Move up')} disabled={!canMoveQuestion(settings, question.id, -1)}
                        onClick={event => { event.stopPropagation(); change(moveQuestion(settings, question.id, -1)) }}>↑</button>
                      <button type="button" className="signup-builder__tool" aria-label={t('Move down')} disabled={!canMoveQuestion(settings, question.id, 1)}
                        onClick={event => { event.stopPropagation(); change(moveQuestion(settings, question.id, 1)) }}>↓</button>
                      <button type="button" className="signup-builder__tool" aria-label={t('Delete question')} onClick={event => { event.stopPropagation(); dropQuestion(question.id) }}>✕</button>
                  </span>
                  {(questionText(settings, question, 'help', writing) || question.help) && <small>{questionText(settings, question, 'help', writing) || question.help}</small>}
                  <AnswerPreview question={question} t={t} name={option => answerName(question, option)} />
                </div>
              })
              const last = run.questions[run.questions.length - 1]
              const add = <button type="button" className="signup-builder__add" onClick={() => added(addQuestion(settings, section.id, { perPerson: run.perPerson, after: last.id }))}>
                {run.perPerson ? t('+ Add a question for each person') : t('+ Add question')}</button>
              return run.perPerson
                ? <div key={`each-${run.questions[0].id}`} className="church-signup__person signup-builder__each"><p className="signup-builder__legend">{t('Asked for each person')}</p>{blocks}{add}</div>
                : <Fragment key={`once-${run.questions[0].id}`}>{blocks}{add}</Fragment>
            })}
            {(questions.length === 0 || questions[questions.length - 1].perPerson) && <button type="button" className="signup-builder__add"
              onClick={() => added(addQuestion(settings, section.id, { perPerson: section.kind === 'people' && questions.length === 0 }))}>
              {section.kind === 'people' && questions.length === 0 ? t('+ Add a question for each person') : t('+ Add question')}</button>}
          </section>
        })}
        {settings.sections.length < LIMITS.sections && <div className="signup-builder__add-section">
          <button type="button" className="signup-builder__add is-big" aria-expanded={menu} onClick={() => setMenu(open => !open)}>{t('+ Add section')}</button>
          {menu && <div className="signup-builder__menu">{offersChildren(settings) && <button type="button" onClick={() => { setMenu(false); change(addChildren(settings)); setSelected(null) }}><strong>{t('Children')}</strong>
            <span>{t('For a camp or club: each child’s name, age, gender, allergies and medications, who may pick up, and permission.')}</span></button>}{templates.map(([kind, name, note]) =>
            <button key={kind} type="button" onClick={() => addKind(kind)}><strong>{name}</strong><span>{note}</span></button>)}</div>}
        </div>}
        <div className="signup-builder__submit-row">
          <button type="submit" className="church-signup__submit" tabIndex={-1} onClick={event => event.preventDefault()}>{visitor.submit}</button>
        </div>
      </div> : problem ? <p className="signup-builder__problem-inline" role="alert">{t('Fix this first to preview the form:')} {problem}</p>
        : <RegistrationForm key={previewRun} eventId="preview" api={previewApi} openUrl={() => {}} />}
    </article>
  </div>

  return createPortal(<div className="signup-builder" role="dialog" aria-modal="true" aria-label={t('Sign-up form builder')}>
    <header className="signup-builder__bar">
      <div className="signup-builder__where">
        <button type="button" className="signup-builder__back" onClick={onClose}>← {t('Back to the event')}</button>
        <strong>{t('Sign-up form')} · {title || t('New event')}</strong>
      </div>
      <div className="signup-builder__themes" role="radiogroup" aria-label={t('Page theme')}>
        <span>{t('Theme')}</span>
        {COVER_PRESETS.map(item => <button key={item} type="button" role="radio" aria-checked={theme === item} title={COVER_PRESET_LABELS[item][t.language === 'ru' ? 'ru' : 'en']}
          aria-label={COVER_PRESET_LABELS[item][t.language === 'ru' ? 'ru' : 'en']} style={{ backgroundImage: `url("${coverPresetPath(item)}")` }}
          onClick={() => { if (theme !== item) { record(); setPreset(item) } }} />)}
        <button type="button" role="radio" aria-checked={!theme} className="is-plain" title={t('Plain page')} aria-label={t('Plain page')}
          onClick={() => { if (theme) { record(); setPreset(null) } }} />
      </div>
      <span className="signup-builder__grow" />
      {!previewing && <div className="signup-builder__languages" role="radiogroup" aria-label={t('Language of the form’s text')}>
        {FORM_LANGUAGES.map(code => <button key={code} type="button" role="radio" aria-checked={writing === code}
          title={code === settings.language ? t('The form is written in this language') : t('Text for people who switch the form to this language')}
          onClick={() => setChosenLanguage(code)}>{publicText(code).languageName}</button>)}
      </div>}
      {!previewing && <div className="signup-builder__history">
        <button type="button" onClick={undo} disabled={!history.current.past.length} title={t('Undo (Ctrl+Z / ⌘Z)')} aria-label={t('Undo')}>↶</button>
        <button type="button" onClick={redo} disabled={!history.current.future.length} title={t('Redo (Ctrl+Shift+Z / ⌘⇧Z)')} aria-label={t('Redo')}>↷</button>
      </div>}
      <div className="signup-builder__modes" role="radiogroup" aria-label={t('Sign-up form builder')}>
        {([['edit', t('Form')], ['settings', t('Form settings')]] as Array<[typeof mode, string]>).map(([option, name]) => <button key={option} type="button" role="radio"
          aria-checked={mode === option} onClick={() => go(option)}>{name}</button>)}
      </div>
      <button type="button" className="signup-builder__save" disabled={saving} onClick={() => void save()}>{saving ? t('Saving…') : t('Save')}</button>
    </header>
    {problem && !previewing && <p className="signup-builder__problem" role="alert">{problem}</p>}
    {!previewing && translating && <p className="signup-builder__translating">{t('Translation: people who choose “{language}” on the form see this text. Where a box is empty, they see the {original} text.',
      { language: visitor.languageName, original: words.original })}</p>}
    <div className="signup-builder__body">
      <div className="signup-builder__stage">
        {mode === 'settings' ? <div className="signup-builder__scroll is-settings">
          <FormSettings settings={settings} update={update} t={t} text={text} setText={setText} words={words} openPayment={() => { if (!hasSection(settings, 'payment')) addKind('payment'); setMode('edit'); setSelected('payment') }}
            addPeople={() => change(addSection(settings, 'people'))} setLanguage={language => { update({ language }); setChosenLanguage(null) }} />
        </div> : <div className={`signup-builder__scroll${theme ? '' : ' is-plain'}`}>{page}</div>}
        {mode !== 'settings' && <div className="signup-builder__float">
          {editing ? <button type="button" onClick={() => {
            // The preview opens in the language being written (the form remembers a visitor's choice here).
            try { localStorage.setItem('church-signup-language', writing) } catch { /* storage can be disabled */ }
            go('preview'); setPreviewRun(run => run + 1)
          }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
            {t('Preview form')}</button>
            : <span className="signup-builder__float-bar"><span>{t('Previewing: this is how the form looks and works. Nothing is sent.')}</span>
              <button type="button" onClick={() => setMode('edit')}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
                {t('Back to editing')}</button></span>}
        </div>}
      </div>
      {editing && selectedQuestion && <QuestionPanel key={selectedQuestion.id} question={selectedQuestion} settings={settings} t={t} sectionName={sectionName} words={words}
        update={(patch, key) => change(updateQuestion(settings, selectedQuestion.id, patch), key)} setType={type => change(setQuestionType(settings, selectedQuestion.id, type))}
        text={field => questionText(settings, selectedQuestion, field, writing)} setText={(field, value) => label(selectedQuestion, field, value)}
        answerNames={answerNames(settings, selectedQuestion, writing)}
        setAnswerNames={lines => change(setAnswerNames(settings, selectedQuestion, lines, writing), `options:${selectedQuestion.id}:${writing}`)}
        duplicate={() => added(duplicateQuestion(settings, selectedQuestion.id))} remove={() => dropQuestion(selectedQuestion.id)} close={() => setSelected(null)} />}
      {editing && selected === 'payment' && hasSection(settings, 'payment') && <PaymentPanel settings={settings} update={update} t={t} close={() => setSelected(null)}
        presets={presets} addPriceQuestion={preset => change(addPriceQuestion(settings, preset))} text={text} setText={setText} words={words} />}
      {editing && selectedSection && <SectionPanel key={selectedSection.id} section={selectedSection} settings={settings} t={t} sectionName={sectionName}
        title={sectionTitle(selectedSection)} placeholder={translating ? selectedSection.title || sectionName(selectedSection.kind) : undefined}
        rename={value => renameSection(selectedSection, value)} setRule={rule => change(setSectionRule(settings, selectedSection.id, rule))}
        presets={presets} addRuleQuestion={preset => change(addRuleQuestion(settings, selectedSection.id, preset))} remove={() => dropSection(selectedSection)} close={() => setSelected(null)} />}
    </div>
  </div>, document.body)
}

/** What the answer looks like, in the builder: the field as visitors will see it, not usable here. */
function AnswerPreview({ question, t, name }: { question: RegistrationQuestion; t: Text; name: (option: string) => string }) {
  if (question.type === 'checkbox') return <label className="church-signup__check signup-builder__fake"><input type="checkbox" disabled /><span>{t('Checked means yes')}</span></label>
  if (question.type === 'choice' || question.type === 'choices') return <div className="signup-builder__fake">
    {question.options.filter(Boolean).map(option => <label key={option} className="church-signup__check">
      <input type={question.type === 'choice' ? 'radio' : 'checkbox'} disabled /><span>{name(option)}</span></label>)}</div>
  if (question.type === 'paragraph') return <textarea className="signup-builder__fake" rows={2} disabled />
  return <input className="signup-builder__fake" disabled style={question.type === 'number' ? { maxWidth: '10rem' } : undefined} />
}

function Panel({ title, close, children, t }: { title: string; close: () => void; children: React.ReactNode; t: Text }) {
  return <aside className="signup-builder__panel" aria-label={title}>
    <div className="signup-builder__panel-head"><h3>{title}</h3><button type="button" className="signup-builder__tool" onClick={close}>{t('Done')}</button></div>
    {children}
  </aside>
}

type Words = { translating: boolean; writing: FormLanguage; original: string }

function QuestionPanel({ question, settings, t, sectionName, update, setType, words, text, setText, answerNames, setAnswerNames, duplicate, remove, close }: {
  question: RegistrationQuestion; settings: RegistrationSettings; t: Text; sectionName: (kind: SectionKind) => string
  update: (patch: Partial<RegistrationQuestion>, key?: string) => void; setType: (type: QuestionType) => void; words: Words
  text: (field: 'label' | 'help') => string; setText: (field: 'label' | 'help', text: string) => void
  answerNames: string[]; setAnswerNames: (lines: string[]) => void; duplicate: () => void; remove: () => void; close: () => void
}) {
  const sources = followUpSources(settings, question)
  const current = question.showIf ? `${question.showIf.question}::${question.showIf.answer === true ? '' : question.showIf.answer}` : ''
  const rules: Array<[string, string]> = [['', t('Always ask')], ...sources.flatMap(source => source.type === 'checkbox'
    ? [[`${source.id}::`, t('Only if “{question}” is checked', { question: source.label || '…' })] as [string, string]]
    : source.options.filter(Boolean).map(option => [`${source.id}::${option}`, t('Only if “{question}” is “{answer}”', { question: source.label || '…', answer: option })] as [string, string]))]
  const several = settings.sections.some(section => section.kind === 'people')
  return <Panel title={t('Question')} close={close} t={t}>
    {words.translating && <small>{t('Answer type, rules and prices are the same in every language.')}</small>}
    <label>{t('Question')}<input value={text('label')} placeholder={words.translating ? question.label : undefined} maxLength={LIMITS.label}
      onChange={event => setText('label', event.target.value)} /></label>
    <label>{t('Answer type')}<select value={question.type} onChange={event => setType(event.target.value as QuestionType)}>{QUESTION_TYPES.map(type => <option key={type} value={type}>{t(QUESTION_LABELS[type])}</option>)}</select></label>
    {/* Translating, each line names the answer on the same line of the form's own language (shown greyed). */}
    {(question.type === 'choice' || question.type === 'choices') && (words.translating
      ? <label>{t('Choices — one per line, in the same order')}<textarea rows={Math.max(4, question.options.length)} value={answerNames.join('\n')}
        placeholder={question.options.join('\n')} onChange={event => setAnswerNames(event.target.value.split('\n').slice(0, question.options.length))} /></label>
      : <label>{t('Choices — one per line')}
        <textarea rows={4} value={question.options.join('\n')} onChange={event => update({ options: event.target.value.split('\n') }, `options:${question.id}`)} /></label>)}
    <label>{t('Help text (optional)')}<input value={text('help')} placeholder={words.translating ? question.help : undefined} maxLength={LIMITS.help}
      onChange={event => setText('help', event.target.value)} /></label>
    <label className="signup-builder__check"><input type="checkbox" checked={question.required} onChange={event => update({ required: event.target.checked })} />{t('Required')}</label>
    {several && <label className="signup-builder__check"><input type="checkbox" checked={question.perPerson} onChange={event => update({ perPerson: event.target.checked })} />
      {t('Ask for each person (like name and age)')}</label>}
    <label>{t('Section')}<select value={question.section} onChange={event => update({ section: event.target.value })}>
      {settings.sections.map((section, number) => <option key={section.id} value={section.id}>{number + 1}. {section.title || sectionName(section.kind)}</option>)}
    </select></label>
    <div className="signup-builder__rules" role="radiogroup" aria-label={t('When to ask')}>
      <span>{t('When to ask')}</span>
      {rules.map(([value, label]) => <button key={value || 'always'} type="button" role="radio" aria-checked={value === current} onClick={() => {
        const [source, ...rest] = value.split('::')
        const answer = rest.join('::')
        update({ showIf: source ? { question: source, answer: answer === '' ? true : answer } : null })
      }}>{label}</button>)}
      {sources.length === 0 && <small>{t('A question can depend on a choice or checkbox question above it.')}</small>}
    </div>
    <div className="signup-builder__panel-actions">
      <button type="button" className="signup-builder__tool" onClick={duplicate}>{t('Duplicate')}</button>
      <button type="button" className="signup-builder__tool is-danger" onClick={remove}>{t('Delete question')}</button>
    </div>
  </Panel>
}

/** A section's title and "When to show": always, or only for some answers of an earlier question. */
function SectionPanel({ section, settings, t, sectionName, title, placeholder, rename, setRule, presets, addRuleQuestion, remove, close }: {
  section: RegistrationSection; settings: RegistrationSettings; t: Text; sectionName: (kind: SectionKind) => string; title: string; placeholder?: string
  rename: (text: string) => void; setRule: (rule: SectionRule | null) => void; presets: Preset[]; addRuleQuestion: (preset: Preset) => void; remove: () => void; close: () => void
}) {
  const sources = sectionRuleSources(settings, section)
  const rule = section.showIf ?? null
  const source = rule ? sources.find(question => question.id === rule.question) ?? null : null
  const toggle = (answer: string, on: boolean) => {
    if (!rule || !source) return
    const answers = source.options.filter(option => option === answer ? on : rule.answers.includes(option))
    if (answers.length) setRule({ ...rule, answers })
  }
  return <Panel title={t('Section')} close={close} t={t}>
    <label>{t('Section title')}<input value={title} placeholder={placeholder} maxLength={LIMITS.sectionTitle} onChange={event => rename(event.target.value)} /></label>
    <div className="signup-builder__rules" role="radiogroup" aria-label={t('When to show this section')}>
      <span>{t('When to show this section')}</span>
      <button type="button" role="radio" aria-checked={!rule} onClick={() => setRule(null)}>{t('Always')}</button>
      {sources.map(item => <button key={item.id} type="button" role="radio" aria-checked={rule?.question === item.id}
        onClick={() => { if (rule?.question !== item.id) setRule({ question: item.id, answers: item.type === 'checkbox' ? [] : item.options.filter(Boolean).slice(0, 1) }) }}>
        {item.type === 'checkbox' ? t('Only if “{question}” is checked', { question: item.label || '…' }) : t('Depending on “{question}”', { question: item.label || '…' })}</button>)}
    </div>
    {rule && source && source.type !== 'checkbox' && <fieldset className="signup-builder__answers">
      <legend>{t('Show it to people who answer:')}</legend>
      {source.options.filter(Boolean).map(option => <label key={option} className="signup-builder__check">
        <input type="checkbox" checked={rule.answers.includes(option)} disabled={rule.answers.length === 1 && rule.answers.includes(option)}
          onChange={event => toggle(option, event.target.checked)} />{option}</label>)}
    </fieldset>}
    {rule && <small>{section.kind === 'payment' ? t('People who don’t see this section pay nothing.') : t('People who don’t see this section aren’t asked its questions.')}</small>}
    {sources.length === 0 && <small>{t('A section can depend on a choice or checkbox question in an earlier section, for example in About you.')}</small>}
    <PresetButtons presets={presets} add={addRuleQuestion} t={t} alone={sources.length === 0} />
    <div className="signup-builder__panel-actions">
      <button type="button" className="signup-builder__tool is-danger" onClick={remove}>{t('Remove section')}</button>
    </div>
  </Panel>
}

/** Prices by answer: a price per person for some answers of a one-choice question; the rest pay the main price. */
function PriceByAnswer({ settings, update, t, presets, addPriceQuestion }: {
  settings: RegistrationSettings; update: (patch: Partial<RegistrationSettings>, key?: string) => void; t: Text; presets: Preset[]; addPriceQuestion: (preset: Preset) => void
}) {
  const sources = priceRuleSources(settings)
  const rule = settings.priceBy
  const source = rule ? sources.find(question => question.id === rule.question) ?? null : null
  const setPrice = (answer: string, value: string) => {
    if (!rule) return
    const others = rule.prices.filter(price => price.answer !== answer)
    const prices = value === '' ? others : [...others, { answer, priceCents: Math.max(0, Math.round(Number(value) * 100) || 0) }]
    update({ priceBy: { ...rule, prices } }, `price-by:${answer}`)
  }
  return <div className="signup-builder__price-by">
    <label className="signup-builder__check"><input type="checkbox" checked={Boolean(rule)} disabled={!rule && sources.length === 0}
      onChange={event => update({ priceBy: event.target.checked ? { question: sources[0].id, prices: [] } : null })} />{t('Different prices depending on an answer')}</label>
    {!rule && sources.length === 0 && <small>{t('Prices can depend on a one-choice question asked before Payment, for example in About you.')}</small>}
    {!rule && <PresetButtons presets={presets} add={addPriceQuestion} t={t} alone={sources.length === 0} />}
    {rule && source && <>
      <label>{t('Question')}<select value={source.id} onChange={event => update({ priceBy: { question: event.target.value, prices: [] } })}>
        {sources.map(item => <option key={item.id} value={item.id}>{item.label || '…'}</option>)}</select></label>
      <table className="heritage-registration-settings__steps"><tbody>
        {source.options.filter(Boolean).map(option => {
          const price = rule.prices.find(item => item.answer === option)
          return <tr key={option}><td className="signup-builder__answer">{option}</td>
            <td><input type="number" min={0} step="0.01" aria-label={t('Price per person for “{answer}”', { answer: option })}
              placeholder={settings.priceCents ? String(settings.priceCents / 100) : t('Free')} value={price ? price.priceCents / 100 : ''}
              onChange={event => setPrice(option, event.target.value)} /></td></tr>
        })}
      </tbody></table>
      <small>{t('Blank uses the main price. Family pricing applies to every price.')}</small>
    </>}
  </div>
}

type FormText = { text: (field: keyof FormTranslation) => string; setText: (field: keyof FormTranslation, text: string) => void; words: Words }

function PaymentPanel({ settings, update, t, close, presets, addPriceQuestion, text, setText, words }: { settings: RegistrationSettings; update: (patch: Partial<RegistrationSettings>, key?: string) => void; t: Text; close: () => void
  presets: Preset[]; addPriceQuestion: (preset: Preset) => void } & FormText) {
  // Whether "Pay online with Stripe" is live yet (null until known, or when this person cannot ask).
  const [stripe, setStripe] = useState<boolean | null>(null)
  const wantsStripe = settings.paymentMethods.some(method => method.kind === 'stripe')
  useEffect(() => {
    if (!wantsStripe) return undefined
    let active = true
    fetch('/api/community/stripe/status', { credentials: 'same-origin', cache: 'no-store' })
      .then(response => response.ok ? response.json() : null).then(result => { if (active && result) setStripe(Boolean(result.connected)) }).catch(() => {})
    return () => { active = false }
  }, [wantsStripe])
  const setMethod = (index: number, patch: Partial<RegistrationSettings['paymentMethods'][number]>, key?: string) =>
    update({ paymentMethods: settings.paymentMethods.map((item, i) => i === index ? { ...item, ...patch } : item) }, key)
  return <Panel title={t('Payment')} close={close} t={t}>
    <label>{t('Price per person')}<input type="number" min={0} step="0.01" value={settings.priceCents ? settings.priceCents / 100 : ''} placeholder={t('Free')}
      onChange={event => update({ priceCents: event.target.value ? Math.round(Number(event.target.value) * 100) : null }, 'price')} /></label>
    <PriceByAnswer settings={settings} update={update} t={t} presets={presets} addPriceQuestion={addPriceQuestion} />
    {hasPrice(settings) && <FamilyPricing settings={settings} update={update} />}
    <h4>{t('Ways to pay')}</h4>
    <small>{t('People see how to pay you and a reference to put in the payment note; you mark each sign-up as paid. “Pay online with Stripe” marks it paid by itself, once Stripe is connected.')}</small>
    {settings.paymentMethods.map((method, index) => <div key={index} className="signup-builder__method">
      <select aria-label={t('Payment type')} value={method.kind} onChange={event => setMethod(index, { kind: event.target.value as PaymentKind })}>
        {PAYMENT_KINDS.map(kind => <option key={kind} value={kind}>{t(PAYMENT_LABELS[kind])}</option>)}
      </select>
      {method.kind === 'stripe' ? <small className={stripe === false ? 'signup-builder__warning' : undefined}>
        {stripe === false ? t('Stripe is not connected yet, so people do not see this option. It turns on by itself once an administrator connects Stripe in Church settings.') : t(PAYMENT_HINTS.stripe)}</small>
        : <input aria-label={t(PAYMENT_HINTS[method.kind])} placeholder={t(PAYMENT_HINTS[method.kind])} value={method.handle} maxLength={LIMITS.handle}
          onChange={event => setMethod(index, { handle: event.target.value }, `handle:${index}`)} />}
      <input aria-label={t('Name shown (optional)')} placeholder={method.kind === 'other' ? t('Name, such as “Cash at the door”') : t('Name shown (optional)')}
        value={method.label} maxLength={LIMITS.methodLabel} onChange={event => setMethod(index, { label: event.target.value }, `method:${index}`)} />
      <button type="button" className="signup-builder__tool" onClick={() => update({ paymentMethods: settings.paymentMethods.filter((_, i) => i !== index) })}>{t('Remove')}</button>
    </div>)}
    {settings.paymentMethods.length < LIMITS.paymentMethods && <button type="button" className="signup-builder__tool"
      onClick={() => update({ paymentMethods: [...settings.paymentMethods, { kind: 'zelle', handle: '', label: '' }] })}>{t('Add a way to pay')}</button>}
    <label>{t('Payment instructions (optional)')}<textarea rows={3} maxLength={LIMITS.instructions} value={text('paymentInstructions')}
      placeholder={words.translating ? settings.paymentInstructions : undefined} onChange={event => setText('paymentInstructions', event.target.value)} /></label>
  </Panel>
}

const TOOLS: Record<FormTool, [name: string, about: string]> = {
  teams: ['Teams', 'Put people in teams by age and gender, each team with its own leaders.'],
  'check-in': ['Check-in', 'Mark who is here each day, and who picked them up.'],
  messages: ['Messages', 'Email everyone who signed up, one team, or those who haven’t paid.'],
}

/** Everything about the form that is not a question, on a page of its own. */
function FormSettings({ settings, update, t, text, setText, words, setLanguage, openPayment, addPeople }: {
  settings: RegistrationSettings; update: (patch: Partial<RegistrationSettings>, key?: string) => void; t: Text
  setLanguage: (language: FormLanguage) => void; openPayment: () => void; addPeople: () => void
} & FormText) {
  const hasPeople = hasSection(settings, 'people')
  return <div className="signup-builder__page">
    <h2>{t('Form settings')}</h2>
    <fieldset>
      <legend>{t('Signing up')}</legend>
      <div className="signup-builder__pair">
        <label>{t('Sign-up opens (optional)')}<input type="datetime-local" value={toLocalInput(settings.opensAt)} onChange={event => update({ opensAt: fromLocalInput(event.target.value) })} /></label>
        <label>{t('Sign-up closes (optional — default: when the event starts)')}<input type="datetime-local" value={toLocalInput(settings.closesAt)} onChange={event => update({ closesAt: fromLocalInput(event.target.value) })} /></label>
      </div>
      <label>{t('Places — total people (blank = no limit)')}<input type="number" min={1} max={LIMITS.capacity} value={settings.capacity ?? ''} placeholder={t('No limit')}
        onChange={event => update({ capacity: event.target.value ? Number(event.target.value) : null }, 'capacity')} /></label>
      {settings.capacity !== null && <label className="signup-builder__check"><input type="checkbox" checked={settings.waitlist} onChange={event => update({ waitlist: event.target.checked })} />
        {t('When it is full, keep a waitlist')}</label>}
    </fieldset>
    <fieldset>
      <legend>{t('This event also uses')}</legend>
      <small>{t('Each one you turn on gets its own tab beside Sign-ups in the church app. Turning one off hides it and keeps what is in it.')}</small>
      {FORM_TOOLS.map(tool => <Fragment key={tool}><label className="signup-builder__check is-tool"><input type="checkbox" checked={settings.tools.includes(tool)}
        onChange={event => update({ tools: FORM_TOOLS.filter(item => item === tool ? event.target.checked : settings.tools.includes(item)) })} />
        <span>{t(TOOLS[tool][0])}<small>{t(TOOLS[tool][1])}</small></span></label>
        {tool === 'check-in' && settings.tools.includes(tool) && <label>{t('At the end of each day, if the event lasts several days')}
          <select value={settings.checkIn} onChange={event => update({ checkIn: event.target.value as RegistrationSettings['checkIn'] })}>
            <option value="daily">{t('Everyone goes home (a day camp)')}</option><option value="stay">{t('People stay overnight: checked in until they are picked up')}</option>
          </select></label>}</Fragment>)}
    </fieldset>
    <fieldset>
      <legend>{t('Who signs up')}</legend>
      <label>{t('Phone number')}<select value={settings.phone} onChange={event => update({ phone: event.target.value as RegistrationSettings['phone'] })}>
        <option value="off">{t('Do not ask')}</option><option value="optional">{t('Optional')}</option><option value="required">{t('Required')}</option>
      </select></label>
      {hasPeople ? <label>{t('Up to how many people one sign-up can include')}
        <input type="number" min={2} max={LIMITS.maxPartySize} value={settings.maxPartySize} onChange={event => update({ maxPartySize: Math.max(2, Number(event.target.value) || 2) }, 'party')} /></label>
        : <p><small>{t('Each person signs up on their own.')}</small> <button type="button" className="signup-builder__tool" onClick={addPeople}>{t('Let one sign-up include several people')}</button></p>}
    </fieldset>
    <fieldset>
      <legend>{t('After signing up')}</legend>
      <label>{t('Message shown and emailed after sign-up (optional)')}<textarea rows={3} maxLength={LIMITS.confirmation} value={text('confirmationMessage')}
        placeholder={words.translating ? settings.confirmationMessage : undefined} onChange={event => setText('confirmationMessage', event.target.value)} /></label>
    </fieldset>
    <fieldset>
      <legend>{t('Payment')}</legend>
      <p>{hasPrice(settings) ? settings.priceCents ? t('{price} per person', { price: money(settings.priceCents, settings.currency) }) : t('Price depends on an answer') : t('Free')}
        {' '}<button type="button" className="signup-builder__tool" onClick={openPayment}>{hasSection(settings, 'payment') ? t('Payment settings') : t('Add a price and ways to pay')}</button></p>
      <label>{t('Currency')}<input value={settings.currency} maxLength={3} onChange={event => update({ currency: event.target.value.toUpperCase() }, 'currency')} /></label>
    </fieldset>
    <fieldset>
      <legend>{t('Language')}</legend>
      <label>{t('The form is written in')}<select value={settings.language} onChange={event => setLanguage(event.target.value as FormLanguage)}>
        {FORM_LANGUAGES.map(code => <option key={code} value={code}>{publicText(code).languageName}</option>)}</select>
        <small>{t('The other language is a translation for people who switch the form to it.')}</small></label>
    </fieldset>
  </div>
}

/** Family pricing: the 2nd, 3rd, … person signed up together pays a percent of the price; the last line covers everyone after. */
export function FamilyPricing({ settings, update }: { settings: RegistrationSettings; update: (patch: Partial<RegistrationSettings>, key?: string) => void }) {
  const t = useWorkspaceText()
  const steps = settings.groupPricing ?? []
  const price = settings.priceCents || 0
  const setStep = (index: number, value: string) => {
    const percent = Math.max(0, Math.min(100, Math.round(Number(value) || 0)))
    update({ groupPricing: steps.map((step, i) => i === index ? percent : step) }, `family:${index}`)
  }
  return <div className="heritage-registration-settings__family">
    <label className="signup-builder__check">
      <input type="checkbox" checked={steps.length > 0} onChange={event => update({ groupPricing: event.target.checked ? [80, 50, 0] : [] })} />
      {t('Lower prices for families (people signed up together)')}
    </label>
    {steps.length > 0 && <>
      <small>{t('The first person pays the full price; each next person pays the percent you set. The last line applies to everyone after it. Families get it by signing up together in one sign-up.')}</small>
      <table className="heritage-registration-settings__steps"><tbody>
        <tr><td>{t('Person {number}', { number: 1 })}</td><td>100%</td><td>{money(price, settings.currency)}</td><td /></tr>
        {steps.map((percent, index) => <tr key={index}>
          <td>{index === steps.length - 1 ? t('Person {number} and after', { number: index + 2 }) : t('Person {number}', { number: index + 2 })}</td>
          <td><input type="number" min={0} max={100} step={1} aria-label={t('Percent of the price for person {number}', { number: index + 2 })}
            value={percent} onChange={event => setStep(index, event.target.value)} />%</td>
          <td>{percent === 0 ? t('Free') : money(Math.round(price * percent / 100), settings.currency)}</td>
          <td>{steps.length > 1 && <button type="button" onClick={() => update({ groupPricing: steps.filter((_, i) => i !== index) })}>{t('Remove')}</button>}</td>
        </tr>)}
      </tbody></table>
      {steps.length < LIMITS.groupPricing && <button type="button" className="signup-builder__tool" onClick={() => update({ groupPricing: [...steps, steps.at(-1) ?? 100] })}>{t('Add a person')}</button>}
      {settings.maxPartySize < 2 && <p className="signup-builder__warning">{t('Families can’t sign up together yet: add the Who’s coming section.')}</p>}
    </>}
  </div>
}
