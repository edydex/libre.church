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
import RegistrationForm from '../../packages/calendar-ui/RegistrationForm.jsx'
import { formSections, questionSection } from '../../packages/calendar-ui/registrationLogic.js'
import { publicText } from '../../packages/calendar-ui/registrationText.js'
import { CHILD_QUESTIONS, CHILDREN_SECTION, SAFETY_QUESTIONS, SAFETY_SECTION, type ReadyQuestion } from '../lib/childrenForm'
import { COVER_PRESET_LABELS, COVER_PRESETS, coverPresetPath, isCoverPreset } from '../lib/coverPresets'
import { editLiveField, followLiveField, startLiveField } from '../lib/liveField'
import {
  DEFAULT_PARTY_SIZE, emptyRegistrationSettings, FORM_LANGUAGES, hasPrice, LIMITS, normalizeRegistrationSettings, normalizeSubmission, PAYMENT_KINDS, paymentDetails, publicForm,
  QUESTION_TYPES, RegistrationError, settingsFor, settingsInLanguage, validateRegistrationField,
  type FormLanguage, type FormTranslation, type PaymentKind, type QuestionTranslation, type QuestionType, type RegistrationQuestion, type RegistrationSection,
  type RegistrationSettings, type SectionKind, type SectionRule,
} from '../lib/eventRegistration'
import { translateWorkspaceText } from '../lib/workspaceText'
import { useWorkspaceText } from './useWorkspaceText'

type Text = ReturnType<typeof useWorkspaceText>

export const QUESTION_LABELS: Record<QuestionType, string> = {
  text: 'Short answer', paragraph: 'Long answer', choice: 'One choice', choices: 'Several choices', checkbox: 'Checkbox (yes/no)', number: 'Number',
}
const PAYMENT_LABELS: Record<PaymentKind, string> = { stripe: 'Pay online with Stripe (card or bank)', zelle: 'Zelle', cashapp: 'Cash App', venmo: 'Venmo', paypal: 'PayPal', other: 'Other' }
const PAYMENT_HINTS: Record<PaymentKind, string> = {
  stripe: 'Uses the Stripe account connected in Church settings', zelle: 'Email or phone registered with Zelle', cashapp: '$cashtag', venmo: '@username', paypal: 'PayPal.Me name', other: 'Details or an https:// link',
}
const FOLLOW_UP_TYPES: QuestionType[] = ['choice', 'choices', 'checkbox']
const newId = (prefix = 'q') => `${prefix}_${Math.random().toString(36).slice(2, 10)}`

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

/** Drop "only ask if" rules that no longer point to an earlier choice or checkbox question and one of its answers. */
export function tidyFollowUps(questions: RegistrationQuestion[]) {
  return questions.map((question, index) => {
    const rule = question.showIf
    if (!rule) return question
    const source = questions.slice(0, index).find(item => item.id === rule.question)
    const valid = source && FOLLOW_UP_TYPES.includes(source.type) && (question.perPerson || !source.perPerson)
      && (source.type === 'checkbox' ? rule.answer === true : typeof rule.answer === 'string' && source.options.includes(rule.answer))
    return valid ? question : { ...question, showIf: null }
  })
}

const sectionOrder = (settings: RegistrationSettings) => new Map(settings.sections.map((section, index) => [section.id, index]))

/** Questions a section's "When to show" can use: choice or checkbox questions asked once, in an earlier section. */
export function sectionRuleSources(settings: RegistrationSettings, section: RegistrationSection) {
  const order = sectionOrder(settings)
  const at = order.get(section.id) ?? 0
  return settings.questions.filter(question => !question.perPerson && FOLLOW_UP_TYPES.includes(question.type) && (order.get(question.section) ?? 99) < at)
}

/** Questions a price can depend on: one-choice questions asked once, before (or in) the Payment section. */
export function priceRuleSources(settings: RegistrationSettings) {
  const order = sectionOrder(settings)
  const payment = settings.sections.findIndex(section => section.kind === 'payment')
  return settings.questions.filter(question => question.type === 'choice' && !question.perPerson && (payment < 0 || (order.get(question.section) ?? 99) <= payment))
}

/** Drop section rules and prices by answer that no longer point to a question (and answers) that can carry them. */
export function tidyRules(settings: RegistrationSettings): RegistrationSettings {
  const sections = settings.sections.map(section => {
    const rule = section.showIf
    if (!rule) return section
    const source = sectionRuleSources(settings, section).find(question => question.id === rule.question)
    if (section.kind === 'about' || section.kind === 'people' || !source) return { ...section, showIf: null }
    if (source.type === 'checkbox') return { ...section, showIf: { question: source.id, answers: [] } }
    const answers = source.options.filter(option => rule.answers.includes(option))
    return { ...section, showIf: answers.length ? { question: source.id, answers } : null }
  })
  const rule = settings.priceBy
  const source = rule ? priceRuleSources(settings).find(question => question.id === rule.question) : null
  const priceBy = rule && source ? { question: source.id, prices: rule.prices.filter(price => source.options.includes(price.answer)) } : null
  return { ...settings, sections, priceBy }
}

/** When a question's answer is renamed, rules that use that answer follow it. */
function renameAnswers(settings: RegistrationSettings, id: string, renamed: Map<string, string>): RegistrationSettings {
  const swap = (answer: string) => renamed.get(answer) ?? answer
  // The answers' translations are kept under the answer as written.
  const moveTranslations = (question: RegistrationQuestion) => question.id !== id || !question.translations ? question : { ...question,
    translations: Object.fromEntries(Object.entries(question.translations).map(([language, text]) => [language,
      text?.options ? { ...text, options: Object.fromEntries(Object.entries(text.options).map(([answer, name]) => [swap(answer), name])) } : text])) }
  return { ...settings,
    questions: settings.questions.map(moveTranslations).map(question => question.showIf?.question === id && typeof question.showIf.answer === 'string'
      ? { ...question, showIf: { ...question.showIf, answer: swap(question.showIf.answer) } } : question),
    sections: settings.sections.map(section => section.showIf?.question === id
      ? { ...section, showIf: { ...section.showIf, answers: section.showIf.answers.map(swap) } } : section),
    priceBy: settings.priceBy?.question === id ? { ...settings.priceBy, prices: settings.priceBy.prices.map(price => ({ ...price, answer: swap(price.answer) })) } : settings.priceBy }
}

/** "Only if “Are you from our church?” is “Yes” or “No”" */
export function sectionRuleText(t: Text, source: RegistrationQuestion, rule: SectionRule) {
  return source.type === 'checkbox' ? t('Only if “{question}” is checked', { question: source.label || '…' })
    : t('Only if “{question}” is {answers}', { question: source.label || '…', answers: rule.answers.map(answer => t('“{answer}”', { answer })).join(` ${t('or')} `) })
}

/** Questions in section order, with follow-up rules, section rules and prices by answer that still make sense. */
function tidy(settings: RegistrationSettings): RegistrationSettings {
  const order = sectionOrder(settings)
  const questions = settings.questions.map((question, index) => ({ question, index }))
    .sort((a, b) => (order.get(a.question.section) ?? 99) - (order.get(b.question.section) ?? 99) || a.index - b.index)
    .map(item => item.question)
  return tidyRules({ ...settings, priceBy: settings.priceBy ?? null, questions: tidyFollowUps(questions) })
}

/** The settings with their sections written out (a form saved before sections gets the layout it always had). */
export function explicitSettings(raw: RegistrationSettings | null | undefined, language: FormLanguage = 'en'): RegistrationSettings {
  // A brand-new form starts with About you and Who’s coming; a saved form without sections gets the layout it always had.
  const settings = raw ? { ...emptyRegistrationSettings(), ...raw, sections: raw.sections ?? [] } : emptyRegistrationSettings(language)
  const sections = formSections(settings) as RegistrationSection[]
  return { ...settings, sections, questions: settings.questions.map(question => ({ ...question, section: questionSection(question, sections) as string })) }
}

/** Consecutive questions grouped by whether they are asked once or for each person. */
const runsOf = (questions: RegistrationQuestion[]) => questions.reduce<Array<{ perPerson: boolean; questions: RegistrationQuestion[] }>>((runs, question) => {
  const last = runs[runs.length - 1]
  if (last && last.perPerson === question.perPerson) last.questions.push(question)
  else runs.push({ perPerson: question.perPerson, questions: [question] })
  return runs
}, [])

type Snapshot = { registration: RegistrationSettings | null; title: string; preset: string | null }
/** A ready-made question: `english` is what it says, `label` and `options` the same in the form's language. */
type Preset = { english: { label: string; options: string[] }; label: string; options: string[] }
/** What a visitor reading `language` sees: `text` where written, else the text as written in the form's language. */
const withText = <T extends object>(map: Partial<Record<FormLanguage, T>> | undefined, language: FormLanguage, patch: Partial<T>) =>
  ({ ...map, [language]: { ...map?.[language], ...patch } }) as Partial<Record<FormLanguage, T>>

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

  const settings = useMemo(() => explicitSettings(value, t.language === 'ru' ? 'ru' : 'en'), [value, t.language])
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

  const [mode, setMode] = useState<'edit' | 'preview'>('edit')
  const [selected, setSelected] = useState<string | null>(null)
  const [menu, setMenu] = useState(false)
  const [formSettings, setFormSettings] = useState(false)
  const [previewRun, setPreviewRun] = useState(0)
  const [saving, setSaving] = useState(false)
  const editing = mode === 'edit'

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
  const keys = useRef({ undo, redo, editing })
  keys.current = { undo, redo, editing }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setMenu(false); setFormSettings(false); return }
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

  const change = (next: RegistrationSettings, key?: string) => { record(key); setValue(tidy({ ...next, enabled: true })) }
  const update = (patch: Partial<RegistrationSettings>, key?: string) => change({ ...settings, ...patch }, key)
  // The organizer's text in the language being written; a translation falls back to the text as written.
  const questionText = (question: RegistrationQuestion, field: 'label' | 'help') => translating ? question.translations?.[writing]?.[field] ?? '' : question[field]
  const answerName = (question: RegistrationQuestion, option: string) => translating ? question.translations?.[writing]?.options?.[option] || option : option
  const setQuestionText = (question: RegistrationQuestion, field: 'label' | 'help', text: string, key: string) => translating
    ? updateQuestion(question.id, { translations: withText<QuestionTranslation>(question.translations, writing, { [field]: text }) }, key)
    : updateQuestion(question.id, { [field]: text }, key)
  const setAnswerNames = (question: RegistrationQuestion, lines: string[]) => updateQuestion(question.id, {
    translations: withText<QuestionTranslation>(question.translations, writing, { options: Object.fromEntries(question.options.map((option, index) => [option, lines[index] ?? ''])) }) },
  `options:${question.id}:${writing}`)
  const formText = (field: keyof FormTranslation) => translating ? settings.translations?.[writing]?.[field] ?? '' : settings[field]
  const setFormText = (field: keyof FormTranslation, text: string) => translating
    ? update({ translations: withText<FormTranslation>(settings.translations, writing, { [field]: text }) }, `${field}:${writing}`)
    : update({ [field]: text }, field)
  const words = { translating, writing, original: publicText(settings.language).languageName }
  // A ready-made phrase in the form's language, with its other languages ready for visitors who switch.
  const say = (english: string, language: FormLanguage = settings.language) => translateWorkspaceText(english, language)
  const readyMade = (english: { label: string; help?: string; options?: string[] }): Partial<RegistrationQuestion> => ({
    label: say(english.label), help: english.help ? say(english.help) : '', options: (english.options ?? []).map(option => say(option)),
    translations: Object.fromEntries(FORM_LANGUAGES.filter(language => language !== settings.language).map(language => [language, {
      label: say(english.label, language), ...(english.help ? { help: say(english.help, language) } : {}),
      ...(english.options ? { options: Object.fromEntries(english.options.map(option => [say(option), say(option, language)])) } : {}) }])),
  })
  const sectionName = (kind: SectionKind) => ({ about: visitor.aboutYou, people: visitor.whoComing, stay: visitor.stay, payment: visitor.payment, custom: visitor.questionsTitle })[kind]
  const has = (kind: SectionKind) => settings.sections.some(section => section.kind === kind)
  const blank = (patch: Partial<RegistrationQuestion>): RegistrationQuestion =>
    ({ id: newId(), section: '', label: t('New question'), type: 'text', required: false, options: [], help: '', perPerson: false, showIf: null, ...patch })

  // --- sections
  const addSection = (kind: SectionKind) => {
    setMenu(false)
    if (settings.sections.length >= LIMITS.sections) return
    const section: RegistrationSection = { id: newId('s'), kind, title: kind === 'custom' ? t('New section') : '' }
    const sections = [...settings.sections]
    const payment = sections.findIndex(item => item.kind === 'payment')
    if (kind === 'people') sections.splice(1, 0, section)
    else if (kind === 'payment' || payment < 0) sections.push(section)
    else sections.splice(payment, 0, section)
    const extra: RegistrationQuestion[] = []
    const patch: Partial<RegistrationSettings> = {}
    if (kind === 'people') {
      patch.maxPartySize = settings.maxPartySize > 1 ? settings.maxPartySize : DEFAULT_PARTY_SIZE
      extra.push(blank({ section: section.id, ...readyMade({ label: 'Name' }), required: true, perPerson: true }),
        blank({ section: section.id, ...readyMade({ label: 'Age' }), type: 'number', required: true, perPerson: true }))
    }
    if (kind === 'stay') {
      const lodging = blank({ section: section.id, ...readyMade({ label: 'Will you need lodging?', options: ['Yes', 'No'] }), type: 'choice', required: true })
      extra.push(lodging, blank({ section: section.id, ...readyMade({ label: 'Who would you like to stay with?', help: 'Write the name of a friend (or several) you’d like to stay with.' }),
        showIf: { question: lodging.id, answer: say('Yes') } }))
    }
    change({ ...settings, ...patch, sections, questions: [...settings.questions, ...extra].slice(0, LIMITS.questions) })
    setSelected(kind === 'payment' ? 'payment' : null)
  }
  // A children's event: what is asked about each child, then who to call, who may pick up, and permission.
  const addChildren = () => {
    setMenu(false)
    const title = (english: string) => ({ title: say(english), translations: Object.fromEntries(FORM_LANGUAGES.filter(language => language !== settings.language)
      .map(language => [language, { title: say(english, language) }])) })
    const questions = (list: ReadyQuestion[], section: string, perPerson: boolean) => list.map(({ label, help, options, type, required = false }) =>
      blank({ section, ...readyMade({ label, help, options }), type, required, perPerson }))
    const existing = settings.sections.find(section => section.kind === 'people')
    const children: RegistrationSection = { ...(existing ?? { id: newId('s'), kind: 'people' as const }), ...title(CHILDREN_SECTION) }
    const safety: RegistrationSection = { id: newId('s'), kind: 'custom', ...title(SAFETY_SECTION) }
    const sections = settings.sections.map(section => section.id === children.id ? children : section)
    if (!existing) sections.splice(1, 0, children)
    sections.splice(sections.findIndex(section => section.id === children.id) + 1, 0, safety)
    // The plain Name and Age a new form starts with are asked again here, in the children's words.
    const plain = new Set(existing ? [say('Name'), say('Age')] : [])
    const kept = settings.questions.filter(question => question.section !== existing?.id || !plain.has(question.label.trim()))
    change({ ...settings, sections: sections.slice(0, LIMITS.sections), maxPartySize: settings.maxPartySize > 1 ? settings.maxPartySize : DEFAULT_PARTY_SIZE, phone: 'required',
      questions: [...kept, ...questions(CHILD_QUESTIONS, children.id, true), ...questions(SAFETY_QUESTIONS, safety.id, false)].slice(0, LIMITS.questions) })
    setSelected(null)
  }
  const offersChildren = settings.sections.length < LIMITS.sections - 1 && settings.questions.length + CHILD_QUESTIONS.length + SAFETY_QUESTIONS.length <= LIMITS.questions
    && !settings.questions.some(question => question.label.trim() === say(CHILD_QUESTIONS[0].label))
  const removeSection = (section: RegistrationSection) => {
    const patch: Partial<RegistrationSettings> = {}
    if (section.kind === 'people') patch.maxPartySize = 1
    if (section.kind === 'payment') Object.assign(patch, { priceCents: null, groupPricing: [], priceBy: null, paymentMethods: [], paymentInstructions: '' })
    change({ ...settings, ...patch, sections: settings.sections.filter(item => item.id !== section.id),
      questions: settings.questions.filter(question => question.section !== section.id) })
    setSelected(null)
  }
  const sectionTitle = (section: RegistrationSection) => translating ? section.translations?.[writing]?.title ?? '' : section.title || sectionName(section.kind)
  // The title as written, or (translating) the title for visitors who switch; a built-in title is left empty, so it follows the visitor's language.
  const renameSection = (section: RegistrationSection, text: string) => change({ ...settings,
    sections: settings.sections.map(item => item.id !== section.id ? item : translating
      ? { ...item, translations: withText(item.translations, writing, { title: text }) }
      : { ...item, title: text.trim() === sectionName(section.kind) ? '' : text }) }, `section:${section.id}:${writing}`)
  const setSectionRule = (section: RegistrationSection, showIf: SectionRule | null) => change({ ...settings,
    sections: settings.sections.map(item => item.id === section.id ? { ...item, showIf } : item) })
  // Ready-made questions to hang sections and prices on, asked in About you (each offered until the form has it).
  const presets: Preset[] = [
    { label: 'Are you a member?', options: ['Yes', 'No'] },
    { label: 'Are you from our church?', options: ['I regularly attend', 'No, I’m visiting from another church'] },
  ].map(english => ({ english, label: say(english.label), options: english.options.map(option => say(option)) }))
    .filter(preset => !settings.questions.some(question => question.label.trim() === preset.label))
  const presetQuestion = (preset: Preset) => blank({ section: settings.sections[0].id, ...readyMade(preset.english), type: 'choice', required: true })
  const addRuleQuestion = (section: RegistrationSection, preset: Preset) => {
    if (settings.questions.length >= LIMITS.questions) return
    const question = presetQuestion(preset)
    // Stay for those who answer no (not a member, visiting); anything else for those who answer the first way.
    const answers = [question.options[section.kind === 'stay' ? 1 : 0]]
    change({ ...settings, questions: [...settings.questions, question],
      sections: settings.sections.map(item => item.id === section.id ? { ...item, showIf: { question: question.id, answers } } : item) })
  }
  const addPriceQuestion = (preset: Preset) => {
    if (settings.questions.length >= LIMITS.questions) return
    const question = presetQuestion(preset)
    change({ ...settings, questions: [...settings.questions, question], priceBy: { question: question.id, prices: [] } })
  }

  // --- questions
  const updateQuestion = (id: string, patch: Partial<RegistrationQuestion>, key?: string) => {
    const before = settings.questions.find(question => question.id === id)
    let next = { ...settings, questions: settings.questions.map(question => question.id === id ? { ...question, ...patch } : question) }
    // Typing over an answer renames it: rules that use it keep pointing to it.
    if (before && patch.options && patch.options.length === before.options.length) {
      const renamed = new Map(before.options.map((option, index) => [option, patch.options![index]] as [string, string]).filter(([from, to]) => from !== to))
      if (renamed.size) next = renameAnswers(next, id, renamed)
    }
    change(next, key)
  }
  const moveQuestion = (id: string, offset: number) => {
    const list = [...settings.questions]
    const at = list.findIndex(question => question.id === id)
    const to = at + offset
    if (at < 0 || to < 0 || to >= list.length || list[to].section !== list[at].section) return
    ;[list[at], list[to]] = [list[to], list[at]]
    change({ ...settings, questions: list })
  }
  const removeQuestion = (id: string) => {
    change({ ...settings, questions: settings.questions.filter(question => question.id !== id) })
    if (selected === id) setSelected(null)
  }
  const addQuestion = (section: RegistrationSection, perPerson: boolean, after?: RegistrationQuestion) => {
    if (settings.questions.length >= LIMITS.questions) return
    const question = blank({ section: section.id, perPerson })
    const list = [...settings.questions]
    const anchor = after ? list.indexOf(after) : list.map(item => item.section).lastIndexOf(section.id)
    list.splice(anchor < 0 ? list.length : anchor + 1, 0, question)
    change({ ...settings, questions: list })
    setSelected(question.id)
  }
  const duplicateQuestion = (question: RegistrationQuestion) => {
    if (settings.questions.length >= LIMITS.questions) return
    const copy = { ...question, id: newId(), label: `${question.label} ${t('(copy)')}`.slice(0, LIMITS.label) }
    const list = [...settings.questions]
    list.splice(list.indexOf(question) + 1, 0, copy)
    change({ ...settings, questions: list })
    setSelected(copy.id)
  }

  // --- preview: the real form, answered by this builder instead of the server
  const previewApi = useMemo(() => {
    let normalized: RegistrationSettings | null = null
    try { normalized = normalizeRegistrationSettings({ ...settings, enabled: true }) } catch { normalized = null }
    return async (apiPath: string, init: { method?: string; body?: unknown } = {}) => {
      if (!normalized) return { ok: false, status: 400, data: { error: problem } }
      if (!init.method || init.method === 'GET') {
        return { ok: true, status: 200, data: { form: publicForm(normalized), availability: { state: 'open', spotsLeft: normalized.capacity, opensAt: null } } }
      }
      if (!/\/registration$/.test(apiPath)) return { ok: false, status: 400, data: { error: t('This is a preview: nothing is sent.') } }
      // Checked and priced as the server would: required answers, sections the answers hide, the price for this sign-up.
      try {
        const submission = normalizeSubmission(normalized, init.body)
        return { ok: true, status: 200, data: { reference: 'PREVIEW', status: 'confirmed', name: submission.name, partySize: submission.partySize,
          payment: paymentDetails(settingsInLanguage(settingsFor(normalized, submission.answers), submission.language), submission.partySize, 'PREVIEW'), manageUrl: '#preview', emailSent: true,
          confirmationMessage: settingsInLanguage(normalized, submission.language).confirmationMessage } }
      } catch (error) {
        if (error instanceof RegistrationError) return { ok: false, status: error.status, data: { error: error.message, field: error.field } }
        throw error
      }
    }
  }, [settings, problem, t])

  const save = async () => {
    setSaving(true)
    try { await submit() } finally { setSaving(false) }
  }

  const peopleSection = settings.sections.find(section => section.kind === 'people')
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
    .filter(([kind]) => kind === 'custom' || !has(kind))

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
                <button type="button" className="signup-builder__tool" onClick={() => removeSection(section)}>{t('Remove section')}</button>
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
                const position = settings.questions.indexOf(question)
                const source = question.showIf ? settings.questions.find(item => item.id === question.showIf?.question) : null
                return <div key={question.id} className={`signup-builder__block${selected === question.id ? ' is-selected' : ''}`}
                  onClick={() => setSelected(question.id)}>
                  <div className="signup-builder__head-row">
                  <textarea className="signup-builder__inline signup-builder__question" rows={1} aria-label={t('Question')} maxLength={LIMITS.label}
                    placeholder={translating ? question.label : t('Question')} value={questionText(question, 'label')} onKeyDown={event => { if (event.key === 'Enter') event.preventDefault() }}
                    onChange={event => setQuestionText(question, 'label', event.target.value.replace(/\n/g, ' '), `label:${question.id}:${writing}`)} />
                  {(question.required || source) && <span className="signup-builder__pills">
                    {question.required && <span className="signup-builder__pill">{t('Required')}</span>}
                    {source && <span className="signup-builder__pill is-follow-up">{question.showIf?.answer === true
                      ? t('Only if “{question}” is checked', { question: source.label || '…' })
                      : t('Only if “{question}” is “{answer}”', { question: source.label || '…', answer: String(question.showIf?.answer) })}</span>}
                  </span>}
                  </div>
                  <span className="signup-builder__tools">
                      <button type="button" className="signup-builder__tool" onClick={event => { event.stopPropagation(); setSelected(question.id) }}>{t('Settings')}</button>
                      <button type="button" className="signup-builder__tool" aria-label={t('Move up')} disabled={position === 0 || settings.questions[position - 1]?.section !== section.id}
                        onClick={event => { event.stopPropagation(); moveQuestion(question.id, -1) }}>↑</button>
                      <button type="button" className="signup-builder__tool" aria-label={t('Move down')} disabled={settings.questions[position + 1]?.section !== section.id}
                        onClick={event => { event.stopPropagation(); moveQuestion(question.id, 1) }}>↓</button>
                      <button type="button" className="signup-builder__tool" aria-label={t('Delete question')} onClick={event => { event.stopPropagation(); removeQuestion(question.id) }}>✕</button>
                  </span>
                  {(questionText(question, 'help') || question.help) && <small>{questionText(question, 'help') || question.help}</small>}
                  <AnswerPreview question={question} t={t} name={option => answerName(question, option)} />
                </div>
              })
              const last = run.questions[run.questions.length - 1]
              const add = <button type="button" className="signup-builder__add" onClick={() => addQuestion(section, run.perPerson, last)}>
                {run.perPerson ? t('+ Add a question for each person') : t('+ Add question')}</button>
              return run.perPerson
                ? <div key={`each-${run.questions[0].id}`} className="church-signup__person signup-builder__each"><p className="signup-builder__legend">{t('Asked for each person')}</p>{blocks}{add}</div>
                : <Fragment key={`once-${run.questions[0].id}`}>{blocks}{add}</Fragment>
            })}
            {(questions.length === 0 || questions[questions.length - 1].perPerson) && <button type="button" className="signup-builder__add"
              onClick={() => addQuestion(section, section.kind === 'people' && questions.length === 0)}>
              {section.kind === 'people' && questions.length === 0 ? t('+ Add a question for each person') : t('+ Add question')}</button>}
          </section>
        })}
        {settings.sections.length < LIMITS.sections && <div className="signup-builder__add-section">
          <button type="button" className="signup-builder__add is-big" aria-expanded={menu} onClick={() => setMenu(open => !open)}>{t('+ Add section')}</button>
          {menu && <div className="signup-builder__menu">{offersChildren && <button type="button" onClick={addChildren}><strong>{t('Children')}</strong>
            <span>{t('For a camp or club: each child’s name, age, gender, allergies and medications, who may pick up, and permission.')}</span></button>}{templates.map(([kind, name, note]) =>
            <button key={kind} type="button" onClick={() => addSection(kind)}><strong>{name}</strong><span>{note}</span></button>)}</div>}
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
      {editing && <div className="signup-builder__languages" role="radiogroup" aria-label={t('Language of the form’s text')}>
        {FORM_LANGUAGES.map(code => <button key={code} type="button" role="radio" aria-checked={writing === code}
          title={code === settings.language ? t('The form is written in this language') : t('Text for people who switch the form to this language')}
          onClick={() => setChosenLanguage(code)}>{publicText(code).languageName}</button>)}
      </div>}
      {editing && <div className="signup-builder__history">
        <button type="button" onClick={undo} disabled={!history.current.past.length} title={t('Undo (Ctrl+Z / ⌘Z)')} aria-label={t('Undo')}>↶</button>
        <button type="button" onClick={redo} disabled={!history.current.future.length} title={t('Redo (Ctrl+Shift+Z / ⌘⇧Z)')} aria-label={t('Redo')}>↷</button>
      </div>}
      {editing && <div className="signup-builder__settings">
        <button type="button" className={`signup-builder__top${formSettings ? ' is-open' : ''}`} aria-expanded={formSettings}
          onClick={() => { setFormSettings(open => !open); setMenu(false) }}>{t('Form settings')} ▾</button>
        {formSettings && <FormSettings settings={settings} update={update} hasPeople={Boolean(peopleSection)} t={t} close={() => setFormSettings(false)}
          text={formText} setText={setFormText} words={words} setLanguage={language => { update({ language }); setChosenLanguage(null) }} />}
      </div>}
      <button type="button" className="signup-builder__save" disabled={saving} onClick={() => void save()}>{saving ? t('Saving…') : t('Save')}</button>
    </header>
    {problem && editing && <p className="signup-builder__problem" role="alert">{problem}</p>}
    {editing && translating && <p className="signup-builder__translating">{t('Translation: people who choose “{language}” on the form see this text. Where a box is empty, they see the {original} text.',
      { language: visitor.languageName, original: words.original })}</p>}
    <div className="signup-builder__body">
      <div className="signup-builder__stage">
        <div className={`signup-builder__scroll${theme ? '' : ' is-plain'}`}>{page}</div>
        <div className="signup-builder__float">
          {editing ? <button type="button" onClick={() => {
            // The preview opens in the language being written (the form remembers a visitor's choice here).
            try { localStorage.setItem('church-signup-language', writing) } catch { /* storage can be disabled */ }
            setMode('preview'); setSelected(null); setMenu(false); setFormSettings(false); setPreviewRun(run => run + 1)
          }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
            {t('Preview form')}</button>
            : <span className="signup-builder__float-bar"><span>{t('Previewing: this is how the form looks and works. Nothing is sent.')}</span>
              <button type="button" onClick={() => setMode('edit')}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
                {t('Back to editing')}</button></span>}
        </div>
      </div>
      {editing && selectedQuestion && <QuestionPanel key={selectedQuestion.id} question={selectedQuestion} settings={settings} t={t}
        sectionName={sectionName} update={(patch, key) => updateQuestion(selectedQuestion.id, patch, key)} words={words}
        text={field => questionText(selectedQuestion, field)} setText={(field, text) => setQuestionText(selectedQuestion, field, text, `${field}:${selectedQuestion.id}:${writing}`)}
        answerNames={selectedQuestion.options.map(option => translating ? selectedQuestion.translations?.[writing]?.options?.[option] ?? '' : option)}
        setAnswerNames={lines => setAnswerNames(selectedQuestion, lines)}
        duplicate={() => duplicateQuestion(selectedQuestion)} remove={() => removeQuestion(selectedQuestion.id)} close={() => setSelected(null)} />}
      {editing && selected === 'payment' && has('payment') && <PaymentPanel settings={settings} update={update} t={t} close={() => setSelected(null)}
        presets={presets} addPriceQuestion={addPriceQuestion} text={formText} setText={setFormText} words={words} />}
      {editing && selectedSection && <SectionPanel key={selectedSection.id} section={selectedSection} settings={settings} t={t} sectionName={sectionName}
        title={sectionTitle(selectedSection)} placeholder={translating ? selectedSection.title || sectionName(selectedSection.kind) : undefined}
        rename={text => renameSection(selectedSection, text)} setRule={rule => setSectionRule(selectedSection, rule)}
        presets={presets} addRuleQuestion={preset => addRuleQuestion(selectedSection, preset)} remove={() => removeSection(selectedSection)} close={() => setSelected(null)} />}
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

function QuestionPanel({ question, settings, t, sectionName, update, words, text, setText, answerNames, setAnswerNames, duplicate, remove, close }: {
  question: RegistrationQuestion; settings: RegistrationSettings; t: Text; sectionName: (kind: SectionKind) => string
  update: (patch: Partial<RegistrationQuestion>, key?: string) => void; words: Words
  text: (field: 'label' | 'help') => string; setText: (field: 'label' | 'help', text: string) => void
  answerNames: string[]; setAnswerNames: (lines: string[]) => void; duplicate: () => void; remove: () => void; close: () => void
}) {
  const index = settings.questions.indexOf(question)
  const sources = settings.questions.slice(0, index).filter(source => FOLLOW_UP_TYPES.includes(source.type) && (question.perPerson || !source.perPerson))
  const current = question.showIf ? `${question.showIf.question}::${question.showIf.answer === true ? '' : question.showIf.answer}` : ''
  const rules: Array<[string, string]> = [['', t('Always ask')], ...sources.flatMap(source => source.type === 'checkbox'
    ? [[`${source.id}::`, t('Only if “{question}” is checked', { question: source.label || '…' })] as [string, string]]
    : source.options.filter(Boolean).map(option => [`${source.id}::${option}`, t('Only if “{question}” is “{answer}”', { question: source.label || '…', answer: option })] as [string, string]))]
  const several = settings.sections.some(section => section.kind === 'people')
  return <Panel title={t('Question')} close={close} t={t}>
    {words.translating && <small>{t('Answer type, rules and prices are the same in every language.')}</small>}
    <label>{t('Question')}<input value={text('label')} placeholder={words.translating ? question.label : undefined} maxLength={LIMITS.label}
      onChange={event => setText('label', event.target.value)} /></label>
    <label>{t('Answer type')}<select value={question.type} onChange={event => {
      const type = event.target.value as QuestionType
      update({ type, options: (type === 'choice' || type === 'choices') && !question.options.filter(Boolean).length ? [t('Yes'), t('No')] : question.options })
    }}>{QUESTION_TYPES.map(type => <option key={type} value={type}>{t(QUESTION_LABELS[type])}</option>)}</select></label>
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

function FormSettings({ settings, update, hasPeople, t, close, text, setText, words, setLanguage }: {
  settings: RegistrationSettings; update: (patch: Partial<RegistrationSettings>, key?: string) => void; hasPeople: boolean; t: Text; close: () => void
  setLanguage: (language: FormLanguage) => void
} & FormText) {
  return <div className="signup-builder__pop" role="dialog" aria-label={t('Form settings')}>
    <div className="signup-builder__panel-head"><h3>{t('Form settings')}</h3><button type="button" className="signup-builder__tool" onClick={close}>{t('Done')}</button></div>
    <label>{t('Places — total people (blank = no limit)')}<input type="number" min={1} max={LIMITS.capacity} value={settings.capacity ?? ''} placeholder={t('No limit')}
      onChange={event => update({ capacity: event.target.value ? Number(event.target.value) : null }, 'capacity')} /></label>
    {settings.capacity !== null && <label className="signup-builder__check"><input type="checkbox" checked={settings.waitlist} onChange={event => update({ waitlist: event.target.checked })} />
      {t('When it is full, keep a waitlist')}</label>}
    <label>{t('Message shown and emailed after sign-up (optional)')}<textarea rows={3} maxLength={LIMITS.confirmation} value={text('confirmationMessage')}
      placeholder={words.translating ? settings.confirmationMessage : undefined} onChange={event => setText('confirmationMessage', event.target.value)} /></label>
    <details className="signup-builder__advanced">
      <summary>{t('Advanced options')}</summary>
      <label>{t('Sign-up opens (optional)')}<input type="datetime-local" value={toLocalInput(settings.opensAt)} onChange={event => update({ opensAt: fromLocalInput(event.target.value) })} /></label>
      <label>{t('Sign-up closes (optional — default: when the event starts)')}<input type="datetime-local" value={toLocalInput(settings.closesAt)} onChange={event => update({ closesAt: fromLocalInput(event.target.value) })} /></label>
      {hasPeople && <label>{t('Up to how many people one sign-up can include')}
        <input type="number" min={2} max={LIMITS.maxPartySize} value={settings.maxPartySize} onChange={event => update({ maxPartySize: Math.max(2, Number(event.target.value) || 2) }, 'party')} /></label>}
      <label>{t('Phone number')}<select value={settings.phone} onChange={event => update({ phone: event.target.value as RegistrationSettings['phone'] })}>
        <option value="off">{t('Do not ask')}</option><option value="optional">{t('Optional')}</option><option value="required">{t('Required')}</option>
      </select></label>
      <label>{t('Currency')}<input value={settings.currency} maxLength={3} onChange={event => update({ currency: event.target.value.toUpperCase() }, 'currency')} /></label>
      <label>{t('The form is written in')}<select value={settings.language} onChange={event => setLanguage(event.target.value as FormLanguage)}>
        {FORM_LANGUAGES.map(code => <option key={code} value={code}>{publicText(code).languageName}</option>)}</select>
        <small>{t('The other language is a translation for people who switch the form to it.')}</small></label>
    </details>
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
