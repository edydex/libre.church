import { publicText } from '../../../vendor/calendar-ui/registrationText.js'
import { money } from '../../lib/format.js'

export const TYPES = [['text', 'Short answer'], ['paragraph', 'Long answer'], ['choice', 'One choice'], ['choices', 'Several choices'], ['checkbox', 'Checkbox (yes or no)'], ['number', 'Number']]
const typeName = type => TYPES.find(([key]) => key === type)[1]
export const costs = form => Boolean(form.priceCents || form.priceBy?.prices.some(price => price.priceCents > 0))
/** The price in one line, worded as visitors read it. */
export function priceLine(form) {
  if (!costs(form)) return 'Free.'
  if (!form.priceCents) return 'The price depends on an answer.'
  const depends = Boolean(form.priceBy?.prices.length), each = percent => ({ amount: money(Math.round(form.priceCents * percent / 100), form.currency), free: percent === 0 })
  if (form.groupPricing.length) return `${publicText('en').priceSteps([100, ...form.groupPricing].map(each)).replace(/^Price: /, '')}${depends ? ' It can depend on an answer.' : ''}`
  return `${money(form.priceCents, form.currency)} per person${depends ? ', or a price that depends on an answer' : ''}.`
}

const quoted = text => `“${text || '…'}”`
/** "Only if “Will you need lodging?” is “Yes”": for a question. */
export function questionRule(form, question) {
  const source = question.showIf && form.questions.find(item => item.id === question.showIf.question)
  if (!source) return ''
  return question.showIf.answer === true ? `Only if ${quoted(source.label)} is checked` : `Only if ${quoted(source.label)} is ${quoted(question.showIf.answer)}`
}
/** The same for a section, which can have several answers. */
export function sectionRule(form, section) {
  const source = section.showIf && form.questions.find(item => item.id === section.showIf.question)
  if (!source) return ''
  return source.type === 'checkbox' ? `Only if ${quoted(source.label)} is checked` : `Only if ${quoted(source.label)} is ${section.showIf.answers.map(quoted).join(' or ')}`
}
/** The line under a question: what kind of answer, and when it is asked. */
export const questionLine = (form, question) => [
  typeName(question.type) + (question.type === 'choice' || question.type === 'choices' ? `: ${question.options.filter(Boolean).join(', ')}` : ''),
  question.required && 'Required', questionRule(form, question)].filter(Boolean).join(' · ')
