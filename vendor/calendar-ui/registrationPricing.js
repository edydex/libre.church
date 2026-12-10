// Kept apart from the form (which loads its stylesheet) so tests and other code can use it directly.
import { formSections, questionAsked, sectionShown } from './registrationLogic.js'

/** What a sign-up of this many people costs, from the per-person prices the server lists (the last repeats). */
export function partyTotalCents(price, partySize) {
  if (!price) return 0
  const people = price.people?.length ? price.people : [{ cents: price.cents }]
  let total = 0
  for (let index = 0; index < Math.max(1, partySize); index++) total += people[Math.min(index, people.length - 1)].cents
  return total
}

/**
 * The prices that apply to a sign-up with these answers, from what the server lists: null when the
 * answers hide the Payment section or nothing is due; otherwise the price for their answer (when the
 * organizer set one) or the main price, as { cents, amount, people, currency }.
 */
export function priceFor(form, answers = {}) {
  const price = form?.price
  if (!price) return null
  const payment = formSections(form).find(section => section.kind === 'payment')
  if (payment && !sectionShown(payment, form, answers)) return null
  const rule = price.byAnswer
  const source = rule ? (form.questions || []).find(question => question.id === rule.question) : null
  const match = source && questionAsked(source, form, answers) ? rule.prices.find(item => item.answer === answers?.[source.id]) : null
  const chosen = { ...(match || price), currency: price.currency }
  const people = chosen.people?.length ? chosen.people : [{ cents: chosen.cents }]
  return people.some(step => step.cents > 0) ? chosen : null
}
