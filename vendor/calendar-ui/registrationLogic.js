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
