// Changing a sign-up form: what the app's form builder and the workspace's both do, so a form made in
// one opens and behaves the same in the other. Every function takes the form and returns a new one.
// Pure, like registrationLogic.js: no React, no server.
import { formSections, questionSection } from './registrationLogic.js'

/** Languages a visitor can switch the form to (the public form's language switch). */
export const FORM_LANGUAGES = ['en', 'ru']
/** Pages about an event's people that its organizers turn on in Form settings. */
export const FORM_TOOLS = ['teams', 'check-in', 'messages']
/** Families sign up together, so a new form takes up to this many people in one sign-up. */
export const DEFAULT_PARTY_SIZE = 10
export const FORM_LIMITS = {
  questions: 30, options: 30, optionLength: 120, label: 200, help: 400,
  paymentMethods: 6, handle: 120, methodLabel: 60, instructions: 2000, confirmation: 2000,
  name: 120, email: 254, phone: 40, text: 500, paragraph: 4000, maxPartySize: 20, capacity: 100000,
  priceCents: 10_000_000, groupPricing: 10, sections: 10, sectionTitle: 80,
}
/** Answer types a rule ("only ask if", "when to show") can depend on. */
export const RULE_TYPES = ['choice', 'choices', 'checkbox']

// --- Ready-made questions, in every language of the form.

const RUSSIAN = {
  'Name': 'Имя',
  'Age': 'Возраст',
  'Yes': 'Да',
  'No': 'Нет',
  'Will you need lodging?': 'Вам нужно жильё?',
  'Who would you like to stay with?': 'С кем вы хотели бы жить?',
  'Write the name of a friend (or several) you’d like to stay with.': 'Напишите имя друга (или нескольких друзей), с кем вы хотели бы поселиться.',
  'Are you a member?': 'Вы член церкви?',
  'Are you from our church?': 'Вы из нашей церкви?',
  'I regularly attend': 'Я регулярно посещаю',
  'No, I’m visiting from another church': 'Нет, я гость из другой церкви',
  'Parent': 'Родитель',
  'Children': 'Дети',
  'Safety and permission': 'Безопасность и согласие',
  'New question': 'Новый вопрос',
  'New section': 'Новый раздел',
  '(copy)': '(копия)',
  'Child’s full name': 'Имя и фамилия ребёнка',
  'Age on the first day': 'Возраст в первый день',
  'Gender': 'Пол',
  'Boy': 'Мальчик',
  'Girl': 'Девочка',
  'Allergies': 'Аллергии',
  'Food, medicine, insects. Write “None” if there are none.': 'На еду, лекарства, насекомых. Напишите «Нет», если аллергий нет.',
  'Medications': 'Лекарства',
  'Name, dose and when to take it. Leave blank if there are none.': 'Название, доза и когда принимать. Оставьте пустым, если лекарств нет.',
  'Emergency contact (name and phone)': 'Контакт на экстренный случай (имя и телефон)',
  'Someone we can call if we can’t reach you.': 'Кому позвонить, если мы не дозвонимся до вас.',
  'Who may pick up your children?': 'Кто может забирать ваших детей?',
  'Full names, including your own. We hand children over only to these people.': 'Имена и фамилии, включая ваши. Мы отдаём детей только этим людям.',
  'I give permission for my children to take part, and to get emergency medical care if I can’t be reached':
    'Я разрешаю моим детям участвовать и получить неотложную медицинскую помощь, если со мной не удастся связаться',
}
/** A ready-made phrase in one of the form's languages. */
export const phrase = (english, language) => language === 'ru' ? RUSSIAN[english] ?? english : english

// For a children's event (a camp, a club): what teams, check-in and pickup need, and what leaders have
// to know to keep a child safe.
export const PARENT_SECTION = 'Parent'
export const CHILDREN_SECTION = 'Children'
export const CHILD_QUESTIONS = [
  { label: 'Child’s full name', type: 'text', required: true },
  { label: 'Age on the first day', type: 'number', required: true },
  { label: 'Gender', type: 'choice', options: ['Boy', 'Girl'], required: true },
  { label: 'Allergies', type: 'text', required: true, help: 'Food, medicine, insects. Write “None” if there are none.' },
  { label: 'Medications', type: 'paragraph', help: 'Name, dose and when to take it. Leave blank if there are none.' },
]
export const SAFETY_SECTION = 'Safety and permission'
export const SAFETY_QUESTIONS = [
  { label: 'Emergency contact (name and phone)', type: 'text', required: true, help: 'Someone we can call if we can’t reach you.' },
  { label: 'Who may pick up your children?', type: 'text', required: true, help: 'Full names, including your own. We hand children over only to these people.' },
  { label: 'I give permission for my children to take part, and to get emergency medical care if I can’t be reached', type: 'checkbox', required: true },
]
const PRESETS = [
  { label: 'Are you a member?', options: ['Yes', 'No'] },
  { label: 'Are you from our church?', options: ['I regularly attend', 'No, I’m visiting from another church'] },
]

const newId = (prefix = 'q') => `${prefix}_${Math.random().toString(36).slice(2, 10)}`
const others = language => FORM_LANGUAGES.filter(other => other !== language)
/** Text in the form's language, with its other languages ready for visitors who switch. */
function readyMade(form, { label, help = '', options = [] }) {
  const say = (text, language = form.language) => phrase(text, language)
  return {
    label: say(label), help: help ? say(help) : '', options: options.map(option => say(option)),
    translations: Object.fromEntries(others(form.language).map(language => [language, {
      label: say(label, language), ...(help ? { help: say(help, language) } : {}),
      ...(options.length ? { options: Object.fromEntries(options.map(option => [say(option), say(option, language)])) } : {}) }])),
  }
}
const readyTitle = (form, english) => ({ title: phrase(english, form.language),
  translations: Object.fromEntries(others(form.language).map(language => [language, { title: phrase(english, language) }])) })
const blank = (form, patch) => ({ id: newId(), section: '', label: phrase('New question', form.language), type: 'text', required: false, options: [], help: '', perPerson: false, showIf: null, ...patch })

// --- The form as a whole.

export function emptyForm(language = 'en') {
  return { enabled: true, opensAt: null, closesAt: null, capacity: null, waitlist: false, maxPartySize: DEFAULT_PARTY_SIZE, phone: 'optional',
    priceCents: null, groupPricing: [], priceBy: null, currency: 'USD', paymentInstructions: '', paymentMethods: [],
    sections: [{ id: 'about', kind: 'about', title: '', showIf: null }, { id: 'people', kind: 'people', title: '', showIf: null }], questions: [], confirmationMessage: '',
    language, translations: {}, tools: [], checkIn: 'daily' }
}

/** The form with its sections written out (one saved before sections gets the layout it always had). */
export function explicitForm(raw, language = 'en') {
  // A brand-new form starts with About you and Who's coming.
  const form = raw ? { ...emptyForm(), ...raw, sections: raw.sections ?? [] } : emptyForm(language)
  const sections = formSections(form)
  return { ...form, sections, questions: form.questions.map(question => ({ ...question, section: questionSection(question, sections) })) }
}

const sectionOrder = form => new Map(form.sections.map((section, index) => [section.id, index]))

/** Drop "only ask if" rules that no longer point to an earlier choice or checkbox question and one of its answers. */
export function tidyFollowUps(questions) {
  return questions.map((question, index) => {
    const rule = question.showIf
    if (!rule) return question
    const source = questions.slice(0, index).find(item => item.id === rule.question)
    const valid = source && RULE_TYPES.includes(source.type) && (question.perPerson || !source.perPerson)
      && (source.type === 'checkbox' ? rule.answer === true : typeof rule.answer === 'string' && source.options.includes(rule.answer))
    return valid ? question : { ...question, showIf: null }
  })
}

/** Questions a question's "when to ask" can use: choice or checkbox questions above it. */
export function followUpSources(form, question) {
  return form.questions.slice(0, form.questions.findIndex(item => item.id === question.id))
    .filter(source => RULE_TYPES.includes(source.type) && (question.perPerson || !source.perPerson))
}

/** Questions a section's "when to show" can use: choice or checkbox questions asked once, in an earlier section. */
export function sectionRuleSources(form, section) {
  const order = sectionOrder(form), at = order.get(section.id) ?? 0
  return form.questions.filter(question => !question.perPerson && RULE_TYPES.includes(question.type) && (order.get(question.section) ?? 99) < at)
}

/** Questions a price can depend on: one-choice questions asked once, before (or in) the Payment section. */
export function priceRuleSources(form) {
  const order = sectionOrder(form), payment = form.sections.findIndex(section => section.kind === 'payment')
  return form.questions.filter(question => question.type === 'choice' && !question.perPerson && (payment < 0 || (order.get(question.section) ?? 99) <= payment))
}

/** Drop section rules and prices by answer that no longer point to a question (and answers) that can carry them. */
export function tidyRules(form) {
  const sections = form.sections.map(section => {
    const rule = section.showIf
    if (!rule) return section
    const source = sectionRuleSources(form, section).find(question => question.id === rule.question)
    if (section.kind === 'about' || section.kind === 'people' || !source) return { ...section, showIf: null }
    if (source.type === 'checkbox') return { ...section, showIf: { question: source.id, answers: [] } }
    const answers = source.options.filter(option => rule.answers.includes(option))
    return { ...section, showIf: answers.length ? { question: source.id, answers } : null }
  })
  const rule = form.priceBy
  const source = rule ? priceRuleSources(form).find(question => question.id === rule.question) : null
  return { ...form, sections, priceBy: rule && source ? { question: source.id, prices: rule.prices.filter(price => source.options.includes(price.answer)) } : null }
}

/** Questions in section order, with follow-up rules, section rules and prices by answer that still make sense. */
export function tidyForm(form) {
  const order = sectionOrder(form)
  const questions = form.questions.map((question, index) => ({ question, index }))
    .sort((a, b) => (order.get(a.question.section) ?? 99) - (order.get(b.question.section) ?? 99) || a.index - b.index)
    .map(item => item.question)
  return tidyRules({ ...form, priceBy: form.priceBy ?? null, questions: tidyFollowUps(questions) })
}

/** When a question's answer is renamed, rules that use that answer follow it. */
function renameAnswers(form, id, renamed) {
  const swap = answer => renamed.get(answer) ?? answer
  // The answers' translations are kept under the answer as written.
  const moveTranslations = question => question.id !== id || !question.translations ? question : { ...question,
    translations: Object.fromEntries(Object.entries(question.translations).map(([language, text]) => [language,
      text?.options ? { ...text, options: Object.fromEntries(Object.entries(text.options).map(([answer, name]) => [swap(answer), name])) } : text])) }
  return { ...form,
    questions: form.questions.map(moveTranslations).map(question => question.showIf?.question === id && typeof question.showIf.answer === 'string'
      ? { ...question, showIf: { ...question.showIf, answer: swap(question.showIf.answer) } } : question),
    sections: form.sections.map(section => section.showIf?.question === id ? { ...section, showIf: { ...section.showIf, answers: section.showIf.answers.map(swap) } } : section),
    priceBy: form.priceBy?.question === id ? { ...form.priceBy, prices: form.priceBy.prices.map(price => ({ ...price, answer: swap(price.answer) })) } : form.priceBy }
}

// --- Sections.

export const hasSection = (form, kind) => form.sections.some(section => section.kind === kind)

/** A ready-made section, with the questions it usually has. */
export function addSection(form, kind) {
  if (form.sections.length >= FORM_LIMITS.sections || (kind !== 'custom' && hasSection(form, kind))) return form
  const section = { id: newId('s'), kind, title: kind === 'custom' ? phrase('New section', form.language) : '' }
  const sections = [...form.sections]
  const payment = sections.findIndex(item => item.kind === 'payment')
  if (kind === 'people') sections.splice(1, 0, section)
  else if (kind === 'payment' || payment < 0) sections.push(section)
  else sections.splice(payment, 0, section)
  const extra = [], patch = {}
  if (kind === 'people') {
    patch.maxPartySize = form.maxPartySize > 1 ? form.maxPartySize : DEFAULT_PARTY_SIZE
    extra.push(blank(form, { section: section.id, ...readyMade(form, { label: 'Name' }), required: true, perPerson: true }),
      blank(form, { section: section.id, ...readyMade(form, { label: 'Age' }), type: 'number', required: true, perPerson: true }))
  }
  if (kind === 'stay') {
    const lodging = blank(form, { section: section.id, ...readyMade(form, { label: 'Will you need lodging?', options: ['Yes', 'No'] }), type: 'choice', required: true })
    extra.push(lodging, blank(form, { section: section.id, ...readyMade(form, { label: 'Who would you like to stay with?', help: 'Write the name of a friend (or several) you’d like to stay with.' }),
      showIf: { question: lodging.id, answer: phrase('Yes', form.language) } }))
  }
  return tidyForm({ ...form, ...patch, sections, questions: [...form.questions, ...extra].slice(0, FORM_LIMITS.questions) })
}

/** Whether the children's sections fit and are not there yet. */
export const offersChildren = form => form.sections.length < FORM_LIMITS.sections - 1
  && form.questions.length + CHILD_QUESTIONS.length + SAFETY_QUESTIONS.length <= FORM_LIMITS.questions
  && !form.questions.some(question => question.label.trim() === phrase(CHILD_QUESTIONS[0].label, form.language))

/** For a children's event: the parent, what is asked about each child, then who to call, who may pick up, and permission. */
export function addChildren(form) {
  if (!offersChildren(form)) return form
  const questions = (list, section, perPerson) => list.map(({ label, help, options, type, required = false }) =>
    blank(form, { section, ...readyMade(form, { label, help, options }), type, required, perPerson }))
  const existing = form.sections.find(section => section.kind === 'people')
  const children = { ...(existing ?? { id: newId('s'), kind: 'people' }), ...readyTitle(form, CHILDREN_SECTION) }
  const safety = { id: newId('s'), kind: 'custom', ...readyTitle(form, SAFETY_SECTION) }
  // The one who fills it in is the parent, unless the organizer already named that section.
  const parent = section => section.kind === 'about' && !section.title ? { ...section, ...readyTitle(form, PARENT_SECTION) } : section
  const sections = form.sections.map(section => section.id === children.id ? children : parent(section))
  if (!existing) sections.splice(1, 0, children)
  sections.splice(sections.findIndex(section => section.id === children.id) + 1, 0, safety)
  // The plain Name and Age a new form starts with are asked again here, in the children's words.
  const plain = new Set(existing ? [phrase('Name', form.language), phrase('Age', form.language)] : [])
  const kept = form.questions.filter(question => question.section !== existing?.id || !plain.has(question.label.trim()))
  return tidyForm({ ...form, sections, maxPartySize: form.maxPartySize > 1 ? form.maxPartySize : DEFAULT_PARTY_SIZE, phone: 'required',
    questions: [...kept, ...questions(CHILD_QUESTIONS, children.id, true), ...questions(SAFETY_QUESTIONS, safety.id, false)] })
}

export function removeSection(form, id) {
  const section = form.sections.find(item => item.id === id)
  if (!section || section.kind === 'about') return form
  const patch = {}
  if (section.kind === 'people') patch.maxPartySize = 1
  if (section.kind === 'payment') Object.assign(patch, { priceCents: null, groupPricing: [], priceBy: null, paymentMethods: [], paymentInstructions: '' })
  return tidyForm({ ...form, ...patch, sections: form.sections.filter(item => item.id !== id), questions: form.questions.filter(question => question.section !== id) })
}

export const setSectionRule = (form, id, showIf) => tidyForm({ ...form, sections: form.sections.map(item => item.id === id ? { ...item, showIf } : item) })

/** Ready-made questions to hang sections and prices on, asked in About you (each offered until the form has it). */
export const presetQuestions = form => PRESETS.map(english => ({ english, label: phrase(english.label, form.language), options: english.options.map(option => phrase(option, form.language)) }))
  .filter(preset => form.questions.length < FORM_LIMITS.questions && !form.questions.some(question => question.label.trim() === preset.label))
const askPreset = (form, preset) => blank(form, { section: form.sections[0].id, ...readyMade(form, preset.english), type: 'choice', required: true })

/** Ask a ready-made question in About you, and show this section only for one of its answers. */
export function addRuleQuestion(form, id, preset) {
  if (form.questions.length >= FORM_LIMITS.questions) return form
  const question = askPreset(form, preset), section = form.sections.find(item => item.id === id)
  // Stay for those who answer no (not a member, visiting); anything else for those who answer the first way.
  return setSectionRule({ ...form, questions: [...form.questions, question] }, id, { question: question.id, answers: [question.options[section?.kind === 'stay' ? 1 : 0]] })
}

/** Ask a ready-made question in About you, for a price per answer. */
export function addPriceQuestion(form, preset) {
  if (form.questions.length >= FORM_LIMITS.questions) return form
  const question = askPreset(form, preset)
  return tidyForm({ ...form, questions: [...form.questions, question], priceBy: { question: question.id, prices: [] } })
}

// --- Questions.

export function updateQuestion(form, id, patch) {
  const before = form.questions.find(question => question.id === id)
  let next = { ...form, questions: form.questions.map(question => question.id === id ? { ...question, ...patch } : question) }
  // Typing over an answer renames it: rules that use it keep pointing to it.
  if (before && patch.options && patch.options.length === before.options.length) {
    const renamed = new Map(before.options.map((option, index) => [option, patch.options[index]]).filter(([from, to]) => from !== to))
    if (renamed.size) next = renameAnswers(next, id, renamed)
  }
  return tidyForm(next)
}

/** The answer type, with Yes and No to start from when it needs choices. */
export const setQuestionType = (form, id, type) => updateQuestion(form, id, { type,
  ...((type === 'choice' || type === 'choices') && !form.questions.find(question => question.id === id)?.options.filter(Boolean).length
    ? { options: ['Yes', 'No'].map(option => phrase(option, form.language)) } : {}) })

/** Up or down among the questions of its section. */
export function canMoveQuestion(form, id, offset) {
  const at = form.questions.findIndex(question => question.id === id), other = form.questions[at + offset]
  return at >= 0 && Boolean(other) && other.section === form.questions[at].section
}
export function moveQuestion(form, id, offset) {
  if (!canMoveQuestion(form, id, offset)) return form
  const questions = [...form.questions], at = questions.findIndex(question => question.id === id)
  ;[questions[at], questions[at + offset]] = [questions[at + offset], questions[at]]
  return tidyForm({ ...form, questions })
}

export const removeQuestion = (form, id) => tidyForm({ ...form, questions: form.questions.filter(question => question.id !== id) })

/** A new question at the end of a section (or after another), and its id. */
export function addQuestion(form, sectionId, { perPerson = false, after = null } = {}) {
  if (form.questions.length >= FORM_LIMITS.questions) return { form, id: null }
  const question = blank(form, { section: sectionId, perPerson }), questions = [...form.questions]
  const anchor = after ? questions.findIndex(item => item.id === after) : questions.map(item => item.section).lastIndexOf(sectionId)
  questions.splice(anchor < 0 ? questions.length : anchor + 1, 0, question)
  return { form: tidyForm({ ...form, questions }), id: question.id }
}

export function duplicateQuestion(form, id) {
  const at = form.questions.findIndex(question => question.id === id)
  if (at < 0 || form.questions.length >= FORM_LIMITS.questions) return { form, id: null }
  const copy = { ...form.questions[at], id: newId(), label: `${form.questions[at].label} ${phrase('(copy)', form.language)}`.slice(0, FORM_LIMITS.label) }
  const questions = [...form.questions]
  questions.splice(at + 1, 0, copy)
  return { form: tidyForm({ ...form, questions }), id: copy.id }
}

// --- The organizer's words, in the form's own language or as a translation for visitors who switch.

const withText = (map, language, patch) => ({ ...map, [language]: { ...map?.[language], ...patch } })
const own = (form, language) => language === form.language

export const questionText = (form, question, field, language) => own(form, language) ? question[field] : question.translations?.[language]?.[field] ?? ''
export const setQuestionText = (form, question, field, text, language) => updateQuestion(form, question.id,
  own(form, language) ? { [field]: text } : { translations: withText(question.translations, language, { [field]: text }) })
/** What a visitor reading `language` sees for each answer; a translation left out shows the answer as written. */
export const answerNames = (form, question, language) => question.options.map(option => own(form, language) ? option : question.translations?.[language]?.options?.[option] ?? '')
export const setAnswerNames = (form, question, names, language) => updateQuestion(form, question.id, own(form, language) ? { options: names }
  : { translations: withText(question.translations, language, { options: Object.fromEntries(question.options.map((option, index) => [option, names[index] ?? ''])) }) })
/** The message after sign-up and the payment instructions. */
export const formText = (form, field, language) => own(form, language) ? form[field] : form.translations?.[language]?.[field] ?? ''
export const setFormText = (form, field, text, language) => own(form, language) ? { ...form, [field]: text } : { ...form, translations: withText(form.translations, language, { [field]: text }) }
/** A section's title; `builtIn` is the kind's own title in that language, kept empty so that it follows the visitor's language. */
export const sectionText = (form, section, language, builtIn) => own(form, language) ? section.title || builtIn : section.translations?.[language]?.title ?? ''
export const setSectionText = (form, id, text, language, builtIn) => ({ ...form, sections: form.sections.map(item => item.id !== id ? item
  : own(form, language) ? { ...item, title: text.trim() === builtIn ? '' : text } : { ...item, translations: withText(item.translations, language, { title: text }) }) })
