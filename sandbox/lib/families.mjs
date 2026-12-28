// Families who sign up while you watch. They fill in the event's real form, whatever its questions
// are, so this also works for an event you just made.
import { BOYS, emailOf, GIRLS, PARENTS, phoneOf, SURNAMES } from '../seed/families.mjs'

const pick = list => list[Math.floor(Math.random() * list.length)]
const about = question => [question.label, question.id].join(' ').toLowerCase()

function answer(question, { surname, parent, gender, first }) {
  const words = about(question)
  switch (question.type) {
    case 'number': return /\bage\b|old|возраст/.test(words) ? 6 + Math.floor(Math.random() * 7) : 1
    case 'choice': return question.options?.find(option => option.toLowerCase() === gender.toLowerCase()) ?? pick(question.options ?? [''])
    case 'choices': return [pick(question.options ?? [''])]
    case 'checkbox': return true
    case 'date': return new Date(Date.now() + 86_400_000 * 30).toISOString().slice(0, 10)
    default:
      if (/name|имя/.test(words) && question.perPerson) return `${first} ${surname}`
      if (/allerg/.test(words)) return Math.random() < 0.2 ? pick(['Peanuts', 'Milk', 'Bee stings', 'Penicillin']) : 'None'
      if (/medic/.test(words)) return Math.random() < 0.12 ? 'Zyrtec 5 mg in the evening' : ''
      if (/emergency/.test(words)) return `${pick(['Grandma', 'Grandpa', 'Aunt Vera', 'Uncle Paul'])}, ${phoneOf(Math.floor(Math.random() * 90) + 10)}`
      if (/pick/.test(words)) return `${parent} ${surname}, ${pick(['Grandma', 'Grandpa', 'an older brother'])}`
      return question.required ? 'Fine, thank you' : ''
  }
}

/** One made-up family's filled-in form. */
export function inventFamily(form) {
  const surname = pick(SURNAMES), parent = pick(PARENTS), name = `${parent} ${surname}`
  const most = Math.max(1, Math.min(form.maxPartySize ?? 1, 4)), partySize = 1 + Math.floor(Math.random() * Math.min(most, Math.random() < 0.75 ? 2 : 4))
  const used = new Set()
  const people = Array.from({ length: partySize }, () => {
    const gender = Math.random() < 0.5 ? 'Boy' : 'Girl'
    let first = pick(gender === 'Boy' ? BOYS : GIRLS)
    while (used.has(first)) first = pick(gender === 'Boy' ? BOYS : GIRLS)
    used.add(first)
    return Object.fromEntries(form.questions.filter(question => question.perPerson).map(question => [question.id, answer(question, { surname, parent, gender, first })]))
  })
  const answers = Object.fromEntries(form.questions.filter(question => !question.perPerson).map(question => [question.id, answer(question, { surname, parent, gender: pick(['Boy', 'Girl']), first: parent })]))
  return { name, email: emailOf(name).replace('@', `${Math.floor(Math.random() * 900 + 100)}@`), phone: phoneOf(Math.floor(Math.random() * 100)), partySize, answers, people, language: 'en', website: '' }
}

/** Signs one family up through the church server and, most of the time, pays. */
export async function addFamily({ ask, eventId, stripe }) {
  const opened = await ask('GET', `community/calendar/events/${eventId}/registration`)
  const body = inventFamily(opened.form)
  const result = await ask('POST', `community/calendar/events/${eventId}/registration`, body)
  const checkout = /cs_test_[A-Za-z0-9]+/.exec(result.payment?.checkoutUrl || '')?.[0]
  return { name: body.name, email: body.email, result, pay: checkout && Math.random() < 0.7 ? () => stripe.pay(checkout, { number: '4242424242424242', expires: '12 / 34', cvc: '123', name: body.name, email: body.email }) : null }
}
