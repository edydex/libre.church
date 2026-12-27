// Event registration (sign-up forms) shared by the admin editor, the public
// form and the server. Pure: no Node or database imports, so the browser can
// validate with exactly the same rules the server enforces.

import { csvFile } from './csv'
import { formSections, questionAsked, questionSection, questionShown, questionsBySection, sectionShown, SECTION_KINDS } from '../../packages/calendar-ui/registrationLogic.js'

export { formSections, questionAsked, questionShown, questionsBySection, sectionShown, SECTION_KINDS }

export const QUESTION_TYPES = ['text', 'paragraph', 'choice', 'choices', 'checkbox', 'number'] as const
export const PAYMENT_KINDS = ['stripe', 'zelle', 'cashapp', 'venmo', 'paypal', 'other'] as const
export const PHONE_MODES = ['off', 'optional', 'required'] as const
export const REGISTRATION_STATUSES = ['confirmed', 'waitlisted', 'cancelled'] as const

export type QuestionType = typeof QUESTION_TYPES[number]
export type PaymentKind = typeof PAYMENT_KINDS[number]
export type PhoneMode = typeof PHONE_MODES[number]
export type RegistrationStatus = typeof REGISTRATION_STATUSES[number]

export type SectionKind = 'about' | 'people' | 'stay' | 'payment' | 'custom'
/** Languages a visitor can switch the form to (the public form's language switch). */
export const FORM_LANGUAGES = ['en', 'ru'] as const
export type FormLanguage = typeof FORM_LANGUAGES[number]
/**
 * The organizer's own text in another language, for visitors who switch the form to it. Answers are
 * keyed by the answer as written (rules, prices and sign-ups keep using that one); a blank shows the
 * text as written.
 */
export type QuestionTranslation = { label?: string; help?: string; options?: Record<string, string> }
export type SectionTranslation = { title?: string }
export type FormTranslation = { confirmationMessage?: string; paymentInstructions?: string }
/**
 * A part of the form with a number and a title. An empty title shows the kind's own title in the
 * visitor's language (About you, Who’s coming, …; Questions for the organizer's own sections).
 */
export type RegistrationSection = {
  id: string
  kind: SectionKind
  title: string
  /**
   * Shown only while a question asked once, in an earlier section, has one of these answers (a checkbox
   * question: while it is checked). Visitors who don't see a section aren't asked its questions; without
   * the Payment section, nothing is due. About you and Who’s coming are always shown.
   */
  showIf?: SectionRule | null
  translations?: Partial<Record<FormLanguage, SectionTranslation>>
}
export type SectionRule = { question: string; answers: string[] }
/** A price per person for some answers of a one-choice question asked once; other answers pay the main price. */
export type PriceByAnswer = { question: string; prices: Array<{ answer: string; priceCents: number }> }
export type RegistrationQuestion = {
  id: string
  /** The section it is asked in. */
  section: string
  label: string
  type: QuestionType
  required: boolean
  options: string[]
  help: string
  /** Asked once for each person in the sign-up (a child's name, age, …) instead of once per sign-up. */
  perPerson: boolean
  /** A follow-up: asked only when an earlier question has this answer (`true`: a checkbox is checked). */
  showIf: { question: string; answer: string | true } | null
  translations?: Partial<Record<FormLanguage, QuestionTranslation>>
}
export type PaymentMethod = { kind: PaymentKind; handle: string; label: string }
export type RegistrationSettings = {
  enabled: boolean
  opensAt: string | null
  closesAt: string | null
  /** Total people (not sign-ups) the event can take; null means unlimited. */
  capacity: number | null
  waitlist: boolean
  maxPartySize: number
  phone: PhoneMode
  /** Price per person in the smallest currency unit; null means free. */
  priceCents: number | null
  /**
   * Family pricing: the percent of the price paid by the 2nd, 3rd, … person signed up together.
   * The last entry applies to everyone after it; empty means everyone pays the full price.
   * [80, 50, 0] = first 100%, second 80%, third 50%, fourth and more free.
   */
  groupPricing: number[]
  /** Prices that depend on an answer; family pricing applies to them too. */
  priceBy: PriceByAnswer | null
  currency: string
  paymentInstructions: string
  paymentMethods: PaymentMethod[]
  /** About you first; Who’s coming present exactly when one sign-up may include several people. */
  sections: RegistrationSection[]
  questions: RegistrationQuestion[]
  confirmationMessage: string
  /** The language the form is written in; `translations` (and each question's and section's) hold the others. */
  language: FormLanguage
  translations: Partial<Record<FormLanguage, FormTranslation>>
}
export type AnswerValue = string | string[] | boolean | number
export type RegistrationAnswer = { id: string; label: string; type: QuestionType; value: AnswerValue }
/** One person in a sign-up: their answers to the questions asked for each person. */
export type RegistrationPerson = { answers: RegistrationAnswer[] }
export type RegistrationSubmission = {
  name: string
  /** Empty only when an organizer adds someone who gave no email. */
  email: string
  phone: string
  partySize: number
  answers: RegistrationAnswer[]
  /** One entry per person when the form asks questions for each person; otherwise empty. */
  people: RegistrationPerson[]
  language: string
}

/** Families sign up together, so a new form takes up to this many people in one sign-up. */
export const DEFAULT_PARTY_SIZE = 10

export const LIMITS = {
  questions: 30, options: 30, optionLength: 120, label: 200, help: 400,
  paymentMethods: 6, handle: 120, methodLabel: 60, instructions: 2000, confirmation: 2000,
  name: 120, email: 254, phone: 40, text: 500, paragraph: 4000, maxPartySize: 20, capacity: 100000,
  priceCents: 10_000_000, groupPricing: 10, sections: 10, sectionTitle: 80,
} as const

export class RegistrationError extends Error {
  status: number
  field?: string
  constructor(message: string, status = 400, field?: string) {
    super(message)
    this.name = 'RegistrationError'
    this.status = status
    this.field = field
  }
}

const fail = (message: string, field?: string): never => { throw new RegistrationError(message, 400, field) }
const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const cleanTextOf = (value: unknown, max: number, what: string, required = false) => cleanText(value, max, what, required)
function cleanText(value: unknown, max: number, what: string, required = false) {
  if (value === undefined || value === null) value = ''
  if (typeof value !== 'string') fail(`${what} must be text.`)
  // Strip control characters except line breaks and tabs.
  const text = (value as string).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim()
  if (required && !text) fail(`${what} is required.`)
  if (text.length > max) fail(`${what} must be at most ${max} characters.`)
  return text
}

function optionalInteger(value: unknown, min: number, max: number, what: string) {
  if (value === undefined || value === null || value === '') return null
  const number = typeof value === 'string' ? Number(value) : value
  if (typeof number !== 'number' || !Number.isInteger(number) || number < min || number > max) {
    fail(`${what} must be a whole number from ${min} to ${max}.`)
  }
  return number as number
}

function optionalInstant(value: unknown, what: string) {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) fail(`${what} must be a valid date and time.`)
  return new Date(value as string).toISOString()
}

const CASHTAG = /^\$?[A-Za-z][A-Za-z0-9_-]{0,20}$/
const VENMO = /^@?[A-Za-z0-9_-]{2,30}$/
const PAYPAL = /^[A-Za-z0-9]{1,20}$/
const EMAIL = /^[^\s@<>()",;:]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/
const PHONE = /^[+()\-.\s\d]{7,40}$/

export function validEmail(value: string) {
  return value.length <= LIMITS.email && EMAIL.test(value)
}

function normalizePaymentMethod(raw: unknown, index: number): PaymentMethod {
  const what = `Payment option ${index + 1}`
  if (!record(raw)) fail(`${what} is invalid.`)
  const method = raw as Record<string, unknown>
  if (!PAYMENT_KINDS.includes(method.kind as PaymentKind)) fail(`${what} has an unknown type.`)
  const kind = method.kind as PaymentKind
  // Paying online through the church's connected Stripe account needs no details here.
  const handle = kind === 'stripe' ? '' : cleanText(method.handle, LIMITS.handle, `${what} details`, true)
  const label = cleanText(method.label, LIMITS.methodLabel, `${what} name`)
  if (kind === 'cashapp' && !CASHTAG.test(handle)) fail(`${what}: enter a Cash App $cashtag such as $GraceChurch.`)
  if (kind === 'venmo' && !VENMO.test(handle)) fail(`${what}: enter a Venmo username such as @Grace-Church.`)
  if (kind === 'paypal' && !PAYPAL.test(handle)) fail(`${what}: enter the PayPal.Me name (letters and numbers only).`)
  if (kind === 'zelle' && !validEmail(handle) && !PHONE.test(handle)) fail(`${what}: enter the email address or phone number registered with Zelle.`)
  if (kind === 'other' && !label) fail(`${what}: give this payment option a name.`)
  return { kind, handle, label }
}

function normalizeQuestion(raw: unknown, index: number, seen: Set<string>, earlier: RegistrationQuestion[] = [], section = ''): RegistrationQuestion {
  const what = `Question ${index + 1}`
  if (!record(raw)) fail(`${what} is invalid.`)
  const question = raw as Record<string, unknown>
  const id = typeof question.id === 'string' ? question.id : ''
  if (!/^[a-z0-9_-]{1,40}$/.test(id)) fail(`${what} has an invalid id.`)
  if (seen.has(id)) fail(`${what} repeats another question's id.`)
  seen.add(id)
  if (!QUESTION_TYPES.includes(question.type as QuestionType)) fail(`${what} has an unknown answer type.`)
  const type = question.type as QuestionType
  const label = cleanText(question.label, LIMITS.label, `${what} text`, true)
  const help = cleanText(question.help, LIMITS.help, `${what} help text`)
  let options: string[] = []
  if (type === 'choice' || type === 'choices') {
    if (!Array.isArray(question.options)) fail(`${what} needs answer choices.`)
    options = (question.options as unknown[]).map((option, optionIndex) =>
      cleanText(option, LIMITS.optionLength, `${what} choice ${optionIndex + 1}`)).filter(Boolean)
    if (options.length < 1) fail(`${what} needs at least one answer choice.`)
    if (options.length > LIMITS.options) fail(`${what} may have at most ${LIMITS.options} choices.`)
    if (new Set(options.map(option => option.toLocaleLowerCase())).size !== options.length) fail(`${what} repeats an answer choice.`)
  }
  const perPerson = question.perPerson === true
  const translations = normalizeTranslations(question.translations, (item, language) => {
    const names = record(item.options) ? item.options as Record<string, unknown> : {}
    const answers = Object.fromEntries(options.map(option => [option, cleanText(names[option], LIMITS.optionLength, `${what} answer “${option}” (${language})`)])
      .filter(([, text]) => text))
    return { label: cleanText(item.label, LIMITS.label, `${what} text (${language})`), help: cleanText(item.help, LIMITS.help, `${what} help text (${language})`),
      options: Object.keys(answers).length ? answers : undefined }
  })
  return { id, section, label, type, required: question.required === true, options, help, perPerson,
    showIf: normalizeShowIf(question.showIf, what, perPerson, earlier), ...(translations ? { translations } : {}) }
}

/** Text in the other languages: each language's non-blank fields, or nothing at all. */
function normalizeTranslations<T extends Record<string, unknown>>(raw: unknown, read: (item: Record<string, unknown>, language: FormLanguage) => T) {
  if (!record(raw)) return undefined
  const out: Partial<Record<FormLanguage, T>> = {}
  for (const language of FORM_LANGUAGES) {
    const item = (raw as Record<string, unknown>)[language]
    if (!record(item)) continue
    const fields = Object.fromEntries(Object.entries(read(item as Record<string, unknown>, language)).filter(([, value]) => value !== undefined && value !== '')) as T
    if (Object.keys(fields).length) out[language] = fields
  }
  return Object.keys(out).length ? out : undefined
}

/** A follow-up must hang on an earlier choice or checkbox question, and an answer that question can have. */
function normalizeShowIf(raw: unknown, what: string, perPerson: boolean, earlier: RegistrationQuestion[]) {
  if (raw === undefined || raw === null || raw === '') return null
  if (!record(raw)) fail(`${what}: the “only ask if” rule is invalid.`)
  const rule = raw as Record<string, unknown>
  const source = earlier.find(question => question.id === rule.question)
  if (!source) fail(`${what}: “only ask if” must point to a question above it.`)
  if (!['choice', 'choices', 'checkbox'].includes(source!.type)) fail(`${what}: “only ask if” works with choice and checkbox questions.`)
  if (source!.perPerson && !perPerson) fail(`${what}: a question asked once per sign-up cannot depend on a question asked for each person.`)
  if (source!.type === 'checkbox') return { question: source!.id, answer: true as const }
  if (typeof rule.answer !== 'string' || !source!.options.includes(rule.answer)) fail(`${what}: choose one of “${source!.label}”’s answers for “only ask if”.`)
  return { question: source!.id, answer: rule.answer as string }
}

function normalizeGroupPricing(raw: unknown) {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw) || raw.length > LIMITS.groupPricing) fail(`Family pricing can list at most ${LIMITS.groupPricing} people after the first.`)
  return (raw as unknown[]).map((percent, index) => {
    const value = typeof percent === 'string' && percent.trim() ? Number(percent) : percent
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100) {
      fail(`Family pricing: person ${index + 2} must pay a whole percent from 0 to 100.`)
    }
    return value as number
  })
}

/** What each person signed up together pays, in order: the first pays the full price. */
export function personPrices(settings: Pick<RegistrationSettings, 'priceCents' | 'groupPricing'>, partySize: number) {
  const price = settings.priceCents || 0
  const steps = settings.groupPricing ?? []
  return Array.from({ length: Math.max(1, partySize) }, (_, index) => index === 0 || !steps.length
    ? price : Math.round(price * steps[Math.min(index - 1, steps.length - 1)] / 100))
}

/** The amount due for one sign-up of this many people. */
export function registrationAmountCents(settings: Pick<RegistrationSettings, 'priceCents' | 'groupPricing'>, partySize: number) {
  return personPrices(settings, partySize).reduce((sum, cents) => sum + cents, 0)
}

const ONCE: SectionKind[] = ['about', 'people', 'stay', 'payment']
const SECTION_NAMES: Record<SectionKind, string> = { about: 'About you', people: 'Who’s coming', stay: 'Stay', payment: 'Payment', custom: 'Questions' }

/** The sections as saved, or (for a form saved before sections) the layout it always had. */
function normalizeSections(raw: unknown, legacy: { maxPartySize: number; priceCents: number | null; questions: unknown[] }) {
  if (raw === undefined || raw === null || (Array.isArray(raw) && raw.length === 0)) {
    return { given: false, sections: formSections(legacy) as RegistrationSection[] }
  }
  if (!Array.isArray(raw) || raw.length > LIMITS.sections) fail(`Use at most ${LIMITS.sections} sections.`)
  const ids = new Set<string>()
  const sections = (raw as unknown[]).map((item, index) => {
    if (!record(item)) fail(`Section ${index + 1} is invalid.`)
    const section = item as Record<string, unknown>
    const id = typeof section.id === 'string' ? section.id : ''
    if (!/^[a-z0-9_-]{1,40}$/.test(id) || ids.has(id)) fail(`Section ${index + 1} has an invalid id.`)
    ids.add(id)
    if (!SECTION_KINDS.includes(section.kind as SectionKind)) fail(`Section ${index + 1} has an unknown kind.`)
    const showIf = section.showIf === undefined || section.showIf === null || section.showIf === '' ? null : section.showIf
    const translations = normalizeTranslations(section.translations, (item, language) => ({ title: cleanText(item.title, LIMITS.sectionTitle, `Section ${index + 1} title (${language})`) }))
    return { id, kind: section.kind as SectionKind, title: cleanText(section.title, LIMITS.sectionTitle, `Section ${index + 1} title`), showIf: showIf as SectionRule | null,
      ...(translations ? { translations } : {}) }
  })
  for (const kind of ONCE) {
    if (sections.filter(section => section.kind === kind).length > 1) fail(`The form can have only one “${SECTION_NAMES[kind]}” section.`)
  }
  // About you is always there, and always first.
  const about = sections.find(section => section.kind === 'about') ?? { id: ids.has('about') ? 'about-you' : 'about', kind: 'about' as const, title: '', showIf: null }
  return { given: true, sections: [about, ...sections.filter(section => section !== about)] }
}

const RULE_TYPES: QuestionType[] = ['choice', 'choices', 'checkbox']
const sectionLabel = (section: RegistrationSection, index: number) => `Section ${index + 1} (“${section.title || SECTION_NAMES[section.kind]}”)`

/** An "only show if" rule must point to a choice or checkbox question asked once in an earlier section, and some of its answers. */
function normalizeSectionRule(raw: unknown, section: RegistrationSection, index: number, sections: RegistrationSection[], questions: RegistrationQuestion[]): SectionRule | null {
  if (raw === undefined || raw === null || raw === '') return null
  const what = sectionLabel(section, index)
  if (section.kind === 'about' || section.kind === 'people') fail(`${what}: About you and Who’s coming are always shown.`)
  if (!record(raw)) fail(`${what}: the “only show if” rule is invalid.`)
  const rule = raw as Record<string, unknown>
  const source = questions.find(question => question.id === rule.question)
  const earlier = new Set(sections.slice(0, index).map(item => item.id))
  if (!source || !earlier.has(source.section)) fail(`${what}: “only show if” must point to a question in an earlier section.`)
  if (!RULE_TYPES.includes(source!.type) || source!.perPerson) fail(`${what}: “only show if” works with choice and checkbox questions asked once per sign-up.`)
  if (source!.type === 'checkbox') return { question: source!.id, answers: [] }
  // Answers the question no longer has are dropped; at least one must remain.
  const answers = Array.isArray(rule.answers) ? source!.options.filter(option => (rule.answers as unknown[]).includes(option)) : []
  if (!answers.length) fail(`${what}: choose which answers of “${source!.label}” show it.`)
  return { question: source!.id, answers }
}

/** Prices by answer: a one-choice question asked once, before the Payment section, and a price for some of its answers. */
function normalizePriceBy(raw: unknown, sections: RegistrationSection[], questions: RegistrationQuestion[]): PriceByAnswer | null {
  if (raw === undefined || raw === null || raw === '') return null
  if (!record(raw)) fail('Prices by answer are invalid.')
  const rule = raw as Record<string, unknown>
  const source = questions.find(question => question.id === rule.question)
  if (!source || source.type !== 'choice' || source.perPerson) fail('Prices by answer work with a one-choice question asked once per sign-up.')
  const payment = sections.findIndex(section => section.kind === 'payment')
  const at = sections.findIndex(section => section.id === source!.section)
  if (payment >= 0 && at > payment) fail(`Prices by answer: ask “${source!.label}” before the Payment section.`)
  const list = rule.prices ?? []
  if (!Array.isArray(list) || list.length > LIMITS.options) fail('Prices by answer are invalid.')
  const seen = new Set<string>()
  const prices = (list as unknown[]).flatMap((item, index) => {
    if (!record(item)) fail(`Prices by answer: line ${index + 1} is invalid.`)
    const entry = item as Record<string, unknown>
    if (typeof entry.answer !== 'string') fail(`Prices by answer: line ${index + 1} is invalid.`)
    const answer = entry.answer as string
    // A price for an answer the question no longer has can never apply.
    if (!source!.options.includes(answer)) return []
    if (seen.has(answer)) fail(`Prices by answer: “${answer}” has more than one price.`)
    seen.add(answer)
    const priceCents = optionalInteger(entry.priceCents, 0, LIMITS.priceCents, `Price for “${answer}”`)
    return priceCents === null ? [] : [{ answer, priceCents }]
  })
  return prices.length ? { question: source!.id, prices } : null
}

/** Whether anyone could owe something: the main price or a price for some answer. */
export function hasPrice(settings: Pick<RegistrationSettings, 'priceCents' | 'priceBy'>) {
  return Boolean(settings.priceCents || settings.priceBy?.prices.some(price => price.priceCents > 0))
}

type AnswersIn = RegistrationAnswer[] | Record<string, unknown> | null | undefined
const answerMap = (answers: AnswersIn): Record<string, unknown> => Array.isArray(answers)
  ? Object.fromEntries(answers.filter(answer => answer && typeof answer.id === 'string').map(answer => [answer.id, answer.value]))
  : record(answers) ? answers : {}

/**
 * The price per person for one sign-up, from its answers: nothing when they hide the Payment section;
 * otherwise the price for their answer, or the main price. Null means nothing is due.
 */
export function signupPriceCents(settings: RegistrationSettings, answers: AnswersIn): number | null {
  const map = answerMap(answers)
  const payment = settings.sections.find(section => section.kind === 'payment')
  if (payment && !sectionShown(payment, settings, map)) return null
  const rule = settings.priceBy
  if (rule) {
    const source = settings.questions.find(question => question.id === rule.question)
    const match = source && questionAsked(source, settings, map) ? rule.prices.find(price => price.answer === map[source.id]) : undefined
    if (match) return match.priceCents || null
  }
  return settings.priceCents
}

/** The settings as they apply to one sign-up: its own price (see signupPriceCents), for the payment helpers. */
export function settingsFor(settings: RegistrationSettings, answers: AnswersIn): RegistrationSettings {
  return { ...settings, priceCents: signupPriceCents(settings, answers), priceBy: null }
}

/** What one sign-up owes, from its answers and its number of people; null when nothing is due. */
export function amountDueCents(settings: RegistrationSettings, answers: AnswersIn, partySize: number) {
  const priced = settingsFor(settings, answers)
  return priced.priceCents ? registrationAmountCents(priced, partySize) || null : null
}

/**
 * Whether someone with this sign-up is asked to pay. With a price, when it comes to something. Without
 * one, organizers may just say the price in their own words: then it is whoever is shown the Payment
 * section and what is in it, so a section only for regular attenders leaves out guests.
 */
export function asksForPayment(settings: RegistrationSettings | null, row: { answers?: AnswersIn; amountDueCents?: number | null }) {
  if (Number(row.amountDueCents) > 0) return true
  if (!settings || hasPrice(settings)) return false
  const payment = settings.sections.find(section => section.kind === 'payment')
  if (!payment || !sectionShown(payment, settings, answerMap(row.answers))) return false
  return settings.paymentMethods.length > 0 || Boolean(settings.paymentInstructions)
    || settings.questions.some(question => questionSection(question, settings.sections) === payment.id)
}

/** Normalize what organizers save on an event. Returns null when registration is off. */
export function normalizeRegistrationSettings(raw: unknown): RegistrationSettings | null {
  if (raw === undefined || raw === null) return null
  if (!record(raw)) fail('Registration settings are invalid.')
  const value = raw as Record<string, unknown>
  const questionsRaw = value.questions ?? []
  const methodsRaw = value.paymentMethods ?? []
  if (!Array.isArray(questionsRaw) || questionsRaw.length > LIMITS.questions) fail(`Use at most ${LIMITS.questions} questions.`)
  if (!Array.isArray(methodsRaw) || methodsRaw.length > LIMITS.paymentMethods) fail(`Use at most ${LIMITS.paymentMethods} payment options.`)
  const seen = new Set<string>()
  const opensAt = optionalInstant(value.opensAt, 'Registration opening time')
  const closesAt = optionalInstant(value.closesAt, 'Registration closing time')
  if (opensAt && closesAt && opensAt >= closesAt) fail('Registration must open before it closes.')
  const currency = typeof value.currency === 'string' && /^[A-Z]{3}$/.test(value.currency) ? value.currency : 'USD'
  const phone = PHONE_MODES.includes(value.phone as PhoneMode) ? value.phone as PhoneMode : 'optional'
  let maxPartySize = optionalInteger(value.maxPartySize, 1, LIMITS.maxPartySize, 'People per sign-up') ?? DEFAULT_PARTY_SIZE
  let priceCents = optionalInteger(value.priceCents, 0, LIMITS.priceCents, 'Price')
  if (priceCents === 0) priceCents = null
  const { given, sections } = normalizeSections(value.sections, { maxPartySize, priceCents, questions: questionsRaw as unknown[] })
  // Without a Who's coming section each person signs up on their own.
  if (given && !sections.some(section => section.kind === 'people')) maxPartySize = 1
  ;(questionsRaw as unknown[]).forEach((question, index) => { if (!record(question)) fail(`Question ${index + 1} is invalid.`) })
  // A form saved with sections asks its questions section by section. An older form keeps its own order
  // (its follow-up rules were checked against it); each question is shown in the section it always was.
  const ordered = (given ? questionsBySection(questionsRaw as Record<string, unknown>[], sections)
    : (questionsRaw as Record<string, unknown>[]).map(question => ({ ...question, section: questionSection(question, sections) }))) as Array<Record<string, unknown>>
  const questions = ordered.reduce<RegistrationQuestion[]>((list, question, index) =>
    [...list, normalizeQuestion(question, index, seen, list, String(question.section))], [])
  const rules = sections.map((section, index) => ({ ...section, showIf: normalizeSectionRule(section.showIf, section, index, sections, questions) }))
  const priceBy = normalizePriceBy(value.priceBy, rules, questions)
  // A price lives in the Payment section.
  if (given && (priceCents || priceBy?.prices.some(price => price.priceCents > 0)) && !rules.some(section => section.kind === 'payment')) {
    if (rules.length >= LIMITS.sections) fail(`Use at most ${LIMITS.sections} sections.`)
    rules.push({ id: rules.some(section => section.id === 'payment') ? 'payment-section' : 'payment', kind: 'payment', title: '', showIf: null })
  }
  const settings: RegistrationSettings = {
    enabled: value.enabled === true,
    opensAt,
    closesAt,
    capacity: optionalInteger(value.capacity, 1, LIMITS.capacity, 'Capacity'),
    waitlist: value.waitlist === true,
    maxPartySize,
    phone,
    priceCents,
    groupPricing: normalizeGroupPricing(value.groupPricing),
    priceBy,
    currency,
    paymentInstructions: cleanText(value.paymentInstructions, LIMITS.instructions, 'Payment instructions'),
    paymentMethods: (methodsRaw as unknown[]).map(normalizePaymentMethod),
    sections: rules,
    // In section order, so an "only ask if" rule always points to a question shown above it.
    questions,
    confirmationMessage: cleanText(value.confirmationMessage, LIMITS.confirmation, 'Confirmation message'),
    language: FORM_LANGUAGES.includes(value.language as FormLanguage) ? value.language as FormLanguage : 'en',
    translations: normalizeTranslations(value.translations, (item, language) => ({
      confirmationMessage: cleanText(item.confirmationMessage, LIMITS.confirmation, `Confirmation message (${language})`),
      paymentInstructions: cleanText(item.paymentInstructions, LIMITS.instructions, `Payment instructions (${language})`),
    })) ?? {},
  }
  return settings
}

/** Payload field validator: true or a message. */
export function validateRegistrationField(value: unknown, recurrence?: unknown): true | string {
  try {
    const settings = normalizeRegistrationSettings(value)
    if (settings?.enabled && recurrence && recurrence !== 'none') {
      return 'Sign-up forms are available only for events that do not repeat. Create a separate event for each date.'
    }
    return true
  } catch (error) {
    return error instanceof RegistrationError ? error.message : 'Registration settings are invalid.'
  }
}

/** Stored values are trusted to have passed validation, but never crash a page on an old row. */
export function storedRegistrationSettings(raw: unknown): RegistrationSettings | null {
  try { return normalizeRegistrationSettings(raw) } catch { return null }
}

function answerFor(question: RegistrationQuestion, raw: unknown, field = question.id, prefix = ''): AnswerValue | null {
  const fail = (message: string, at?: string): never => { throw new RegistrationError(`${prefix}${message}`, 400, at) }
  const cleanText = (value: unknown, max: number, what: string, required = false) => {
    try { return cleanTextOf(value, max, what, required) } catch (error) { return fail((error as Error).message, field) }
  }
  const empty = raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && raw.length === 0)
  if (question.type === 'checkbox') {
    if (raw !== undefined && raw !== null && typeof raw !== 'boolean') fail(`“${question.label}” is invalid.`, field)
    if (question.required && raw !== true) fail(`Please check “${question.label}”.`, field)
    return raw === true
  }
  if (empty) {
    if (question.required) fail(`Please answer “${question.label}”.`, field)
    return null
  }
  switch (question.type) {
    case 'text':
      return cleanText(raw, LIMITS.text, `“${question.label}”`, question.required)
    case 'paragraph':
      return cleanText(raw, LIMITS.paragraph, `“${question.label}”`, question.required)
    case 'number': {
      const number = typeof raw === 'string' ? Number(raw.trim()) : raw
      if (typeof number !== 'number' || !Number.isFinite(number) || Math.abs(number) > 1e9) fail(`“${question.label}” must be a number.`, field)
      return number as number
    }
    case 'choice': {
      // An answer given while the question allowed several choices still counts when it is just one.
      const one = Array.isArray(raw) && raw.length === 1 ? raw[0] : raw
      if (typeof one !== 'string' || !question.options.includes(one)) fail(`Choose an answer for “${question.label}”.`, field)
      return one as string
    }
    case 'choices': {
      // …and one given while it allowed a single choice.
      if (typeof raw === 'string') raw = [raw]
      if (!Array.isArray(raw) || raw.some(item => typeof item !== 'string' || !question.options.includes(item))) {
        fail(`Choose answers for “${question.label}” from the list.`, field)
      }
      // Keep the organizer's order and drop repeats.
      return question.options.filter(option => (raw as string[]).includes(option))
    }
  }
  return null
}

/**
 * Validate a sign-up against the event's current form. Questions in a section the answers hide, and
 * follow-ups not asked, keep no answer. Visitors must answer what the form requires;
 * an organizer adding or fixing a sign-up by hand may leave out the email and unanswered questions.
 * Per-person questions come in `people` (one object of answers per person, in order), and their
 * errors name the field `people.<index>.<question id>`.
 */
export function normalizeSubmission(settings: RegistrationSettings, raw: unknown, { organizer = false }: { organizer?: boolean } = {}): RegistrationSubmission {
  if (!record(raw)) fail('The sign-up form is invalid.')
  const body = raw as Record<string, unknown>
  const name = cleanText(body.name, LIMITS.name, 'Name', true)
  const email = cleanText(body.email, LIMITS.email, 'Email', !organizer).toLowerCase()
  if (email && !validEmail(email)) fail('Enter a valid email address.', 'email')
  let phone = ''
  if (settings.phone !== 'off' || organizer) {
    phone = cleanText(body.phone, LIMITS.phone, 'Phone', settings.phone === 'required' && !organizer)
    if (phone && !PHONE.test(phone)) fail('Enter a valid phone number.', 'phone')
  }
  const partySize = optionalInteger(body.partySize ?? 1, 1, organizer ? LIMITS.maxPartySize : settings.maxPartySize, 'Number of people') ?? 1
  const asked = (question: RegistrationQuestion) => organizer ? { ...question, required: false } : question
  const answersRaw = record(body.answers) ? body.answers as Record<string, unknown> : {}
  const answers: RegistrationAnswer[] = []
  for (const question of settings.questions.filter(question => !question.perPerson)) {
    // A follow-up that is not asked keeps no answer, required or not.
    if (!questionAsked(question, settings, answersRaw)) continue
    const value = answerFor(asked(question), answersRaw[question.id])
    if (value !== null) answers.push({ id: question.id, label: question.label, type: question.type, value })
  }
  const perPerson = settings.questions.filter(question => question.perPerson)
  const peopleRaw = Array.isArray(body.people) ? body.people as unknown[] : []
  const people: RegistrationPerson[] = perPerson.length ? Array.from({ length: partySize }, (_, index) => {
    const personRaw = record(peopleRaw[index]) ? peopleRaw[index] as Record<string, unknown> : {}
    const personAnswers: RegistrationAnswer[] = []
    for (const question of perPerson) {
      if (!questionAsked(question, settings, answersRaw, personRaw)) continue
      const value = answerFor(asked(question), personRaw[question.id], `people.${index}.${question.id}`, `Person ${index + 1}: `)
      if (value !== null) personAnswers.push({ id: question.id, label: question.label, type: question.type, value })
    }
    return { answers: personAnswers }
  }) : []
  const language = typeof body.language === 'string' && /^[a-z]{2}(-[A-Z]{2})?$/.test(body.language) ? body.language : 'en'
  return { name, email, phone, partySize, answers, people, language }
}

/**
 * The form as an organizer corrects one sign-up: a choice picked before it was reworded or taken off
 * the list still counts for that sign-up, so an old answer never stops someone fixing a name.
 */
export function withEarlierChoices(settings: RegistrationSettings,
  before: { answers?: RegistrationAnswer[] | null; people?: RegistrationPerson[] | null }): RegistrationSettings {
  const given = [...(Array.isArray(before.answers) ? before.answers : []), ...(Array.isArray(before.people) ? before.people : []).flatMap(person => person?.answers ?? [])]
  return { ...settings, questions: settings.questions.map(question => {
    if (question.type !== 'choice' && question.type !== 'choices') return question
    const earlier = given.filter(answer => answer.id === question.id).flatMap(answer => answer.value).filter((value): value is string => typeof value === 'string' && value !== '' && !question.options.includes(value))
    return earlier.length ? { ...question, options: [...question.options, ...new Set(earlier)] } : question
  }) }
}

/**
 * A sign-up an organizer corrected, with the answers to questions since taken off the form put back:
 * the editor cannot show those, so saving a new name must not lose them. With fewer people than
 * before there is no telling who left, so people's own removed answers go rather than change hands.
 */
export function keepRemovedAnswers(settings: RegistrationSettings, submission: RegistrationSubmission,
  before: { answers?: RegistrationAnswer[] | null; people?: RegistrationPerson[] | null }): RegistrationSubmission {
  const removed = (list: RegistrationAnswer[] | null | undefined) => (Array.isArray(list) ? list : []).filter(answer => !settings.questions.some(question => question.id === answer.id))
  const earlier = Array.isArray(before.people) && before.people.length <= submission.partySize ? before.people : []
  const people = Array.from({ length: submission.partySize }, (_, index) => ({ answers: [...(submission.people[index]?.answers ?? []), ...removed(earlier[index]?.answers)] }))
  return { ...submission, answers: [...submission.answers, ...removed(before.answers)],
    people: submission.people.length || people.some(person => person.answers.length) ? people : [] }
}

/** "Anna · 8 · Girl": one person's answers in a line (a ticked checkbox shows its question). */
export function personSummary(person: RegistrationPerson | null | undefined) {
  return (person?.answers ?? []).map(answer => answer.type === 'checkbox' ? (answer.value === true ? answer.label : '') : answerText(answer.value))
    .filter(Boolean).join(' · ')
}

export type Availability = {
  state: 'open' | 'waitlist' | 'full' | 'not-open-yet' | 'closed' | 'cancelled'
  spotsLeft: number | null
  opensAt: string | null
  closesAt: string | null
}

/**
 * Whether a new sign-up of `partySize` people can be accepted right now.
 * Registration closes when the event starts unless organizers choose a time.
 */
export function registrationAvailability(settings: RegistrationSettings,
  event: { startsAt?: string | null; cancelled?: boolean | null },
  confirmedPeople: number, now: number = Date.now(), partySize = 1): Availability {
  const closesAt = settings.closesAt || event.startsAt || null
  const spotsLeft = settings.capacity === null ? null : Math.max(0, settings.capacity - confirmedPeople)
  const base = { spotsLeft, opensAt: settings.opensAt, closesAt }
  if (event.cancelled) return { ...base, state: 'cancelled' }
  if (settings.opensAt && now < Date.parse(settings.opensAt)) return { ...base, state: 'not-open-yet' }
  if (closesAt && now >= Date.parse(closesAt)) return { ...base, state: 'closed' }
  if (spotsLeft !== null && spotsLeft < partySize) return { ...base, state: settings.waitlist ? 'waitlist' : 'full' }
  return { ...base, state: 'open' }
}

export function formatMoney(cents: number, currency: string, locale = 'en-US') {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(cents / 100)
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`
  }
}

export function registrationReference(id: number | string) {
  return `R-${id}`
}

export type PaymentOption = { kind: PaymentKind; label: string; handle: string; url: string | null }
export type PaymentDetails = {
  amountCents: number
  amount: string
  currency: string
  reference: string
  /** "$100.00 + $80.00 + $50.00" when family pricing gives people different prices; otherwise empty. */
  breakdown: string
  instructions: string
  options: PaymentOption[]
  /** Paying online through Stripe: the Checkout page, when one was just opened for this sign-up. */
  online?: boolean
  checkoutUrl?: string | null
  /** Stripe is connected in test mode: the payment page works, but no real money moves. */
  testMode?: boolean
}

const KIND_LABELS: Record<PaymentKind, string> = { stripe: 'Pay online (card or bank account)', zelle: 'Zelle', cashapp: 'Cash App', venmo: 'Venmo', paypal: 'PayPal', other: 'Other' }

/** Pay-by-link details. Nothing is charged here: people pay outside the app. */
/** "Pay online" is offered only while Stripe is connected in Church settings; otherwise that option is left out. */
export function withOnlinePayment(details: PaymentDetails | null, stripe: { mode?: string } | boolean | null, checkoutUrl?: string | null): PaymentDetails | null {
  if (!details) return null
  const online = Boolean(details.online && stripe)
  return { ...details, online, checkoutUrl: online ? checkoutUrl || null : null, ...(online && typeof stripe === 'object' && stripe?.mode === 'test' ? { testMode: true } : {}),
    options: online ? details.options : details.options.filter(option => option.kind !== 'stripe') }
}

export function paymentDetails(settings: RegistrationSettings, partySize: number, reference: string): PaymentDetails | null {
  if (!settings.priceCents) return null
  const prices = personPrices(settings, partySize)
  const amountCents = prices.reduce((sum, cents) => sum + cents, 0)
  const plain = (amountCents / 100).toFixed(2)
  const options = settings.paymentMethods.map(method => {
    const label = method.label || KIND_LABELS[method.kind]
    let url: string | null = null
    if (method.kind === 'cashapp') url = `https://cash.app/$${encodeURIComponent(method.handle.replace(/^\$/, ''))}/${plain}`
    if (method.kind === 'paypal') url = `https://paypal.me/${encodeURIComponent(method.handle)}/${plain}`
    if (method.kind === 'venmo') url = `https://venmo.com/u/${encodeURIComponent(method.handle.replace(/^@/, ''))}`
    if (method.kind === 'other' && /^https:\/\/[^\s]+$/i.test(method.handle)) url = method.handle
    return { kind: method.kind, label, handle: method.handle, url }
  })
  // "$100.00 + $80.00 + $50.00" when family pricing made the people's prices differ.
  const breakdown = new Set(prices).size > 1 ? prices.map(cents => formatMoney(cents, settings.currency)).join(' + ') : ''
  return { amountCents, amount: formatMoney(amountCents, settings.currency), currency: settings.currency, reference, breakdown,
    instructions: settings.paymentInstructions, options, online: settings.paymentMethods.some(method => method.kind === 'stripe') }
}

const priceSteps = (settings: RegistrationSettings, cents: number) => ({ cents, amount: formatMoney(cents, settings.currency),
  people: personPrices({ priceCents: cents, groupPricing: settings.groupPricing }, settings.groupPricing.length + 1).map(step => ({ cents: step, amount: formatMoney(step, settings.currency) })) })

/** The language part of a visitor's language code ("ru" for "ru-RU"), if the form can be shown in it. */
const formLanguage = (code: string | null | undefined) => FORM_LANGUAGES.find(language => language === (code || '').slice(0, 2).toLowerCase())

/** The message after sign-up and the payment instructions as a visitor reading `language` sees them. */
export function settingsInLanguage(settings: RegistrationSettings, language: string | null | undefined): RegistrationSettings {
  const code = formLanguage(language)
  const text = code && code !== settings.language ? settings.translations?.[code] : undefined
  if (!text) return settings
  return { ...settings, confirmationMessage: text.confirmationMessage || settings.confirmationMessage, paymentInstructions: text.paymentInstructions || settings.paymentInstructions }
}

/** What the public page may see: everything except internal limits. */
export function publicForm(settings: RegistrationSettings) {
  return {
    // The organizer's text in other languages travels with each section and question; the form picks the visitor's.
    language: settings.language,
    sections: settings.sections,
    questions: settings.questions,
    phone: settings.phone,
    maxPartySize: settings.maxPartySize,
    // With family pricing, `people` lists what the 1st, 2nd, … person pays; the last applies to everyone after.
    // `byAnswer`: the same for each answer that has its own price.
    price: hasPrice(settings) ? { ...priceSteps(settings, settings.priceCents || 0), currency: settings.currency,
      byAnswer: settings.priceBy ? { question: settings.priceBy.question,
        prices: settings.priceBy.prices.map(price => ({ answer: price.answer, ...priceSteps(settings, price.priceCents) })) } : null } : null,
    hasPaymentOptions: settings.paymentMethods.length > 0 || Boolean(settings.paymentInstructions),
    waitlist: settings.waitlist,
  }
}

export function answerText(value: AnswerValue | undefined | null) {
  if (value === undefined || value === null) return ''
  if (Array.isArray(value)) return value.join('; ')
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  return String(value)
}

export type RegistrationRow = {
  id: number | string
  status: RegistrationStatus
  name: string
  email: string
  phone?: string | null
  partySize: number
  amountDueCents?: number | null
  paid?: boolean | null
  paidNote?: string | null
  answers?: RegistrationAnswer[] | null
  people?: RegistrationPerson[] | null
  createdAt: string
}

/**
 * The organizer's spreadsheet. `signups`: one row per sign-up, with each per-person question's answers
 * joined in one column. `people` (the roster): one row per person, with their sign-up's details repeated.
 */
export function registrationsCsv(settings: RegistrationSettings | null, rows: RegistrationRow[], currency = 'USD', view: 'signups' | 'people' = 'signups') {
  if (view === 'people') return rosterCsv(settings, rows)
  const perPerson = (settings?.questions ?? []).filter(question => question.perPerson)
  const questions = (settings?.questions ?? []).filter(question => !question.perPerson)
  // Include answers to questions that were later removed from the form.
  const extra = new Map<string, string>()
  for (const row of rows) for (const answer of row.answers ?? []) {
    if (!questions.some(question => question.id === answer.id) && !extra.has(answer.id)) extra.set(answer.id, answer.label)
  }
  const columns = [...questions.map(question => ({ id: question.id, label: question.label })),
    ...[...extra].map(([id, label]) => ({ id, label }))]
  const header = ['Reference', 'Status', 'Name', 'Email', 'Phone', 'People', 'Amount due', 'Paid', 'Payment note', 'Registered at',
    ...perPerson.map(question => `${question.label} (each person)`), ...columns.map(column => column.label)]
  const lines: unknown[][] = [header]
  for (const row of rows) {
    const answers = new Map((row.answers ?? []).map(answer => [answer.id, answer.value]))
    lines.push([
      registrationReference(row.id), row.status, row.name, row.email, row.phone || '', row.partySize,
      row.amountDueCents ? formatMoney(row.amountDueCents, currency) : '', row.paid ? 'Yes' : 'No', row.paidNote || '', row.createdAt,
      ...perPerson.map(question => (row.people ?? []).map(person => answerText(person.answers.find(answer => answer.id === question.id)?.value)).join('; ')),
      ...columns.map(column => answerText(answers.get(column.id))),
    ])
  }
  return csvFile(lines)
}

function rosterCsv(settings: RegistrationSettings | null, rows: RegistrationRow[]) {
  const perPerson = (settings?.questions ?? []).filter(question => question.perPerson)
  const signup = (settings?.questions ?? []).filter(question => !question.perPerson)
  const lines: unknown[][] = [['Reference', 'Person', ...perPerson.map(question => question.label), 'Status', 'Paid', 'Signed up by', 'Email', 'Phone',
    ...signup.map(question => question.label)]]
  for (const row of rows) {
    const answers = new Map((row.answers ?? []).map(answer => [answer.id, answer.value]))
    for (let index = 0; index < Math.max(1, Number(row.partySize) || 1); index++) {
      const person = new Map((row.people?.[index]?.answers ?? []).map(answer => [answer.id, answer.value]))
      lines.push([registrationReference(row.id), index + 1, ...perPerson.map(question => answerText(person.get(question.id))),
        row.status, row.paid ? 'Yes' : 'No', row.name, row.email || '', row.phone || '', ...signup.map(question => answerText(answers.get(question.id)))])
    }
  }
  return csvFile(lines)
}

export function emptyRegistrationSettings(language: FormLanguage = 'en'): RegistrationSettings {
  return { enabled: true, opensAt: null, closesAt: null, capacity: null, waitlist: false, maxPartySize: DEFAULT_PARTY_SIZE, phone: 'optional',
    priceCents: null, groupPricing: [], priceBy: null, currency: 'USD', paymentInstructions: '', paymentMethods: [],
    sections: [{ id: 'about', kind: 'about', title: '', showIf: null }, { id: 'people', kind: 'people', title: '', showIf: null }], questions: [], confirmationMessage: '',
    language, translations: {} }
}
