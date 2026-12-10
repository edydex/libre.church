// Rules shared by the sign-up form (website and app), the organizer's form and the server.

/**
 * Whether a question is asked, given the answers so far: the sign-up's, and (for questions asked
 * for each person) this person's. A follow-up shows only while its earlier question has the chosen
 * answer — a choice picked, one of several choices ticked, or a checkbox checked. A follow-up of a
 * hidden question stays hidden.
 */
export function questionShown(question, questions, signupAnswers = {}, personAnswers = {}) {
  const rule = question?.showIf
  if (!rule) return true
  const source = questions.find(item => item.id === rule.question)
  if (!source || source === question) return true
  if (!questionShown(source, questions, signupAnswers, personAnswers)) return false
  const value = (source.perPerson ? personAnswers : signupAnswers)?.[source.id]
  if (source.type === 'checkbox') return value === true
  if (source.type === 'choices') return Array.isArray(value) && value.includes(rule.answer)
  return value === rule.answer
}

/** Whether an answer meets a rule: one of the chosen answers picked or ticked, or a checkbox checked. */
function answerMeets(source, value, answers) {
  if (source.type === 'checkbox') return value === true
  const list = Array.isArray(answers) ? answers : []
  if (source.type === 'choices') return Array.isArray(value) && value.some(item => list.includes(item))
  return list.includes(value)
}

const listOf = form => Array.isArray(form?.questions) ? form.questions : []

/**
 * Whether a section is shown, given the answers so far. A section with an "only if" rule shows while
 * a question asked once, in an earlier section, has one of the chosen answers. About you always shows.
 */
export function sectionShown(section, form, signupAnswers = {}, seen = new Set()) {
  const rule = section?.showIf
  if (!rule || section.kind === 'about' || seen.has(`s:${section.id}`)) return true
  const source = listOf(form).find(item => item?.id === rule.question)
  if (!source || source.perPerson) return true
  if (!questionAsked(source, form, signupAnswers, {}, new Set([...seen, `s:${section.id}`]))) return false
  return answerMeets(source, signupAnswers?.[source.id], rule.answers)
}

/**
 * Whether a question is asked, given the answers so far: its section is shown, and (for a follow-up)
 * its earlier question is asked and has the chosen answer. `form` is the organizer's settings or the
 * form the public page receives.
 */
export function questionAsked(question, form, signupAnswers = {}, personAnswers = {}, seen = new Set()) {
  if (!question || seen.has(`q:${question.id}`)) return true
  const inner = new Set([...seen, `q:${question.id}`])
  const sections = formSections(form)
  const section = sections.find(item => item.id === questionSection(question, sections))
  if (section && !sectionShown(section, form, signupAnswers, inner)) return false
  const rule = question.showIf
  if (!rule) return true
  const source = listOf(form).find(item => item?.id === rule.question)
  if (!source || source === question) return true
  if (!questionAsked(source, form, signupAnswers, personAnswers, inner)) return false
  const value = (source.perPerson ? personAnswers : signupAnswers)?.[source.id]
  return answerMeets(source, value, source.type === 'checkbox' ? [] : [rule.answer])
}

/** The kinds of form sections: About you (always first), Who's coming, Stay, Payment, and the organizer's own. */
export const SECTION_KINDS = ['about', 'people', 'stay', 'payment', 'custom']

/**
 * The form's sections, in order. A form saved before sections existed gets the layout it always had:
 * About you; Who's coming (when one sign-up can include several people, or something is asked about
 * each person); Questions (the other questions); Payment (when there is a price). Works with the
 * organizer's settings (priceCents) and with what the public page receives (price).
 */
export function formSections(form) {
  const given = Array.isArray(form?.sections)
    ? form.sections.filter(section => section && typeof section.id === 'string' && SECTION_KINDS.includes(section.kind)) : []
  if (given.length) {
    const about = given.find(section => section.kind === 'about') ?? { id: 'about', kind: 'about', title: '' }
    return [about, ...given.filter(section => section !== about)]
  }
  const questions = Array.isArray(form?.questions) ? form.questions : []
  const people = (form?.maxPartySize ?? 1) > 1 || questions.some(question => question?.perPerson) ? [{ id: 'people', kind: 'people', title: '' }] : []
  const others = questions.some(question => !question?.perPerson) ? [{ id: 'questions', kind: 'custom', title: '' }] : []
  // A question for each person that hangs on a question asked once keeps that question above it.
  const dependsOnOnce = questions.some(question => question?.perPerson && question?.showIf
    && questions.some(source => source?.id === question.showIf.question && !source.perPerson))
  return [
    { id: 'about', kind: 'about', title: '' },
    ...(dependsOnOnce ? [...others, ...people] : [...people, ...others]),
    ...(form?.priceCents || form?.price ? [{ id: 'payment', kind: 'payment', title: '' }] : []),
  ]
}

/** The section a question sits in: its own when that exists, otherwise where a form without sections showed it. */
export function questionSection(question, sections) {
  if (sections.some(section => section.id === question?.section)) return question.section
  const people = sections.find(section => section.kind === 'people')
  if (question?.perPerson && people) return people.id
  const fallback = sections.find(section => section.kind === 'custom')
    ?? [...sections].reverse().find(section => section.kind !== 'payment') ?? sections[0]
  return fallback.id
}

/** Questions in section order (and in their own order within a section), each with its section. */
export function questionsBySection(questions, sections) {
  const order = new Map(sections.map((section, index) => [section.id, index]))
  return questions.map((question, index) => ({ question: { ...question, section: questionSection(question, sections) }, index }))
    .sort((a, b) => order.get(a.question.section) - order.get(b.question.section) || a.index - b.index)
    .map(item => item.question)
}

const written = (text, fallback) => typeof text === 'string' && text.trim() ? text : fallback

/**
 * The form as a visitor reading `language` sees it: the organizer's text in that language where they wrote it,
 * the text as written elsewhere. Answers keep the values as written (`optionLabels` holds what to show for each),
 * so rules, prices and sign-ups don't depend on the language.
 */
export function localizedForm(form, language) {
  if (!form || !language || language === (form.language || 'en')) return form
  return { ...form,
    sections: Array.isArray(form.sections) ? form.sections.map(section => {
      const title = written(section?.translations?.[language]?.title, '')
      return title ? { ...section, title } : section
    }) : form.sections,
    questions: Array.isArray(form.questions) ? form.questions.map(question => {
      const text = question?.translations?.[language]
      if (!text) return question
      return { ...question, label: written(text.label, question.label), help: written(text.help, question.help),
        optionLabels: Object.fromEntries((question.options || []).map(option => [option, written(text.options?.[option], option)])) }
    }) : form.questions }
}
