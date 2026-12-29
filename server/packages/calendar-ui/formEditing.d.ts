// The sign-up form as organizers write it, and what the form builders do to it.
export type QuestionType = 'text' | 'paragraph' | 'choice' | 'choices' | 'checkbox' | 'number'
export type PaymentKind = 'stripe' | 'zelle' | 'cashapp' | 'venmo' | 'paypal' | 'other'
export type PhoneMode = 'off' | 'optional' | 'required'
export type FormLanguage = 'en' | 'ru'
export type FormTool = 'teams' | 'check-in' | 'messages'
export type SectionKind = 'about' | 'people' | 'stay' | 'payment' | 'custom'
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
  /** The pages about the event's people that its organizers use: Teams, Check-in, Messages. */
  tools: FormTool[]
  /** Check-in at an event of several days: 'daily' starts over each day; with 'stay' people are here until they are picked up. */
  checkIn: 'daily' | 'stay'
}

export declare const FORM_LANGUAGES: readonly ['en', 'ru']
export declare const FORM_TOOLS: readonly ['teams', 'check-in', 'messages']
export declare const DEFAULT_PARTY_SIZE: number
export declare const FORM_LIMITS: Readonly<Record<'questions' | 'options' | 'optionLength' | 'label' | 'help' | 'paymentMethods' | 'handle' | 'methodLabel' | 'instructions' | 'confirmation'
  | 'name' | 'email' | 'phone' | 'text' | 'paragraph' | 'maxPartySize' | 'capacity' | 'priceCents' | 'groupPricing' | 'sections' | 'sectionTitle', number>>
export declare const RULE_TYPES: readonly QuestionType[]

/** A ready-made phrase in one of the form's languages. */
export declare function phrase(english: string, language: FormLanguage): string
export type ReadyQuestion = { label: string; type: QuestionType; required?: boolean; options?: string[]; help?: string }
export declare const PARENT_SECTION: string
export declare const CHILDREN_SECTION: string
export declare const CHILD_QUESTIONS: ReadyQuestion[]
export declare const SAFETY_SECTION: string
export declare const SAFETY_QUESTIONS: ReadyQuestion[]
/** A ready-made question: `english` is what it says, `label` and `options` the same in the form's language. */
export type Preset = { english: { label: string; options: string[] }; label: string; options: string[] }

type Form = RegistrationSettings
export declare function emptyForm(language?: FormLanguage): Form
export declare function explicitForm(raw: Form | null | undefined, language?: FormLanguage): Form
export declare function tidyFollowUps(questions: RegistrationQuestion[]): RegistrationQuestion[]
export declare function tidyRules(form: Form): Form
export declare function tidyForm(form: Form): Form
export declare function followUpSources(form: Form, question: RegistrationQuestion): RegistrationQuestion[]
export declare function sectionRuleSources(form: Form, section: RegistrationSection): RegistrationQuestion[]
export declare function priceRuleSources(form: Form): RegistrationQuestion[]

export declare function hasSection(form: Form, kind: SectionKind): boolean
export declare function addSection(form: Form, kind: SectionKind): Form
export declare function offersChildren(form: Form): boolean
export declare function addChildren(form: Form): Form
export declare function removeSection(form: Form, id: string): Form
export declare function setSectionRule(form: Form, id: string, rule: SectionRule | null): Form
export declare function presetQuestions(form: Form): Preset[]
export declare function addRuleQuestion(form: Form, sectionId: string, preset: Preset): Form
export declare function addPriceQuestion(form: Form, preset: Preset): Form

export declare function updateQuestion(form: Form, id: string, patch: Partial<RegistrationQuestion>): Form
export declare function setQuestionType(form: Form, id: string, type: QuestionType): Form
export declare function canMoveQuestion(form: Form, id: string, offset: number): boolean
export declare function moveQuestion(form: Form, id: string, offset: number): Form
export declare function removeQuestion(form: Form, id: string): Form
export declare function addQuestion(form: Form, sectionId: string, options?: { perPerson?: boolean; after?: string | null }): { form: Form; id: string | null }
export declare function duplicateQuestion(form: Form, id: string): { form: Form; id: string | null }

export declare function questionText(form: Form, question: RegistrationQuestion, field: 'label' | 'help', language: FormLanguage): string
export declare function setQuestionText(form: Form, question: RegistrationQuestion, field: 'label' | 'help', text: string, language: FormLanguage): Form
export declare function answerNames(form: Form, question: RegistrationQuestion, language: FormLanguage): string[]
export declare function setAnswerNames(form: Form, question: RegistrationQuestion, names: string[], language: FormLanguage): Form
export declare function formText(form: Form, field: keyof FormTranslation, language: FormLanguage): string
export declare function setFormText(form: Form, field: keyof FormTranslation, text: string, language: FormLanguage): Form
export declare function sectionText(form: Form, section: RegistrationSection, language: FormLanguage, builtIn: string): string
export declare function setSectionText(form: Form, id: string, text: string, language: FormLanguage, builtIn: string): Form
