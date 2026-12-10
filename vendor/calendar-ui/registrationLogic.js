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
