// Turning an event's sign-ups into a list to take away: which columns there are, which people match,
// and the spreadsheet itself. Everything is worked out here from the sign-ups already on the screen.

export const STATUS_NAMES = { confirmed: 'Signed up', waitlisted: 'Waitlist', cancelled: 'Canceled' }
export const NO_ANSWER = '\u0000none'
const CHOICES_AT_MOST = 12

/** Whether this sign-up is asked to pay. The server says, also when the price is only in the form's words. */
export const pays = row => row.toPay ?? row.amountDueCents > 0

const valueOf = (answers, label) => (answers ?? []).filter(answer => answer.label === label).map(answer => answer.value).join('; ')
/** A question where several answers can be ticked arrives as "Friday; Saturday". */
const options = value => String(value).split('; ').map(item => item.trim()).filter(Boolean)
const day = value => {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-')
}

/** Question names in the form's order. Unanswered questions are missing from a sign-up, so each new one goes after its neighbor. */
function questionLabels(lists) {
  const labels = []
  for (const list of lists) {
    let after = -1
    for (const { label } of list ?? []) {
      const at = labels.indexOf(label)
      if (at >= 0) after = at
      else labels.splice(++after, 0, label)
    }
  }
  return labels
}

/** True when the form asked about each person, so a list of people makes sense. */
export const hasPeople = signups => signups.some(row => row.people?.some(person => person.length))

/**
 * What can be a column or a condition. `person` questions were asked about each person; the rest
 * belong to the whole sign-up.
 */
export function exportFields(signups, { by = 'signup', currency = 'USD' } = {}) {
  const person = questionLabels(signups.flatMap(row => row.people ?? [])).map(label => ({ id: `person:${label}`, label, group: 'person', read: (row, one) => valueOf(one, label) }))
  const signup = questionLabels(signups.map(row => row.answers)).map(label => ({ id: `answer:${label}`, label, group: 'answer', read: row => valueOf(row.answers, label) }))
  const contact = [
    { id: 'name', label: by === 'person' ? 'Signed up by' : 'Name', read: row => row.name },
    { id: 'email', label: 'Email', read: row => row.email },
    { id: 'phone', label: 'Phone', read: row => row.phone },
    { id: 'size', label: 'People in the sign-up', read: row => row.partySize },
    { id: 'status', label: 'Status', read: row => STATUS_NAMES[row.status] ?? row.status },
    { id: 'date', label: 'Signed up on', read: row => day(row.createdAt) },
  ]
  const paying = signups.some(pays) ? [
    { id: 'paid', label: 'Paid', read: row => row.paid ? 'Paid' : pays(row) ? 'Not paid' : 'Nothing due' },
    { id: 'due', label: `Amount due (${currency})`, read: row => row.amountDueCents > 0 ? (row.amountDueCents / 100).toFixed(2) : '' },
    { id: 'note', label: 'Payment note', read: row => row.paidNote },
  ] : []
  const signupFields = [...contact, ...paying].map(field => ({ ...field, group: 'signup' }))
  // Sign-ups with nothing in a column (no one gave a phone number) do not offer it.
  const used = signupFields.filter(field => signups.some(row => field.read(row) || field.read(row) === 0))
  return by === 'person' ? [...person, ...signup, ...used] : [...used, ...signup, ...person]
}

/** The columns ticked at first: who they are, without contact details unless the list is of sign-ups. */
export function startingColumns(fields, by) {
  if (by === 'person') return fields.filter(field => field.group === 'person').map(field => field.id)
  return ['name', 'email', 'phone', 'size'].filter(id => fields.some(field => field.id === id))
}

const everyValue = (field, signups) => signups.flatMap(row => field.group === 'person' ? (row.people ?? []).map(person => field.read(row, person)) : [field.read(row)])
  .map(value => String(value ?? '').trim())

/** How a question is best narrowed down: ticking its answers, a range of numbers, or words to look for. */
export function conditionKind(field, signups) {
  const all = everyValue(field, signups)
  const values = all.filter(Boolean)
  if (values.length && values.every(value => /^\d{1,6}(\.\d+)?$/.test(value))) return { kind: 'number' }
  const found = [...new Set(values.flatMap(options))]
  const few = found.length <= CHOICES_AT_MOST && (found.length <= 3 || values.length >= found.length * 2)
  if (!values.length || !few) return { kind: 'text' }
  const choices = found.map(value => ({ value, label: value }))
  if (all.length > values.length) choices.push({ value: NO_ANSWER, label: 'No answer' })
  return { kind: 'choice', choices }
}

/** A condition with nothing chosen yet leaves everyone in. */
export function conditionIsSet(condition) {
  if (condition.kind === 'choice') return condition.values.length > 0
  if (condition.kind === 'number') return condition.from !== '' || condition.to !== ''
  return condition.match !== 'contains' || condition.text.trim() !== ''
}

export function newCondition(field, signups) {
  const { kind } = conditionKind(field, signups)
  if (kind === 'choice') return { field: field.id, kind, values: [] }
  if (kind === 'number') return { field: field.id, kind, from: '', to: '' }
  return { field: field.id, kind, match: 'contains', text: '' }
}

function matches(condition, raw) {
  const value = String(raw ?? '').trim()
  if (condition.kind === 'choice') return value ? options(value).some(option => condition.values.includes(option)) : condition.values.includes(NO_ANSWER)
  if (condition.kind === 'number') return value !== '' && (condition.from === '' || Number(value) >= Number(condition.from)) && (condition.to === '' || Number(value) <= Number(condition.to))
  if (condition.match === 'answered') return value !== ''
  if (condition.match === 'blank') return value === ''
  return value.toLocaleLowerCase().includes(condition.text.trim().toLocaleLowerCase())
}

/**
 * The rows that match every condition: one for each person, or one for each sign-up. In a list of
 * sign-ups, conditions about people need one person who fits them all.
 */
export function exportRows(signups, fields, { by = 'signup', statuses = ['confirmed'], conditions = [], columns = [] } = {}) {
  const byId = new Map(fields.map(field => [field.id, field]))
  const active = conditions.filter(condition => byId.has(condition.field) && conditionIsSet(condition))
  const aboutPeople = active.filter(condition => byId.get(condition.field).group === 'person')
  const aboutSignup = active.filter(condition => byId.get(condition.field).group !== 'person')
  const fits = (list, row, person) => list.every(condition => matches(condition, byId.get(condition.field).read(row, person)))
  const chosen = fields.filter(field => columns.includes(field.id))
  const rows = []
  for (const row of signups) {
    if (!statuses.includes(row.status) || !fits(aboutSignup, row)) continue
    // Someone may be coming whose own questions were never answered; they still count as a person.
    const people = Array.from({ length: Math.max(1, row.partySize || 1, row.people?.length ?? 0) }, (_, index) => row.people?.[index] ?? [])
    if (by === 'person') {
      for (const person of people) if (fits(aboutPeople, row, person)) rows.push(chosen.map(field => String(field.read(row, person) ?? '')))
    } else if (!aboutPeople.length || people.some(person => fits(aboutPeople, row, person))) {
      rows.push(chosen.map(field => field.group === 'person' ? people.map(person => field.read(row, person)).filter(Boolean).join('; ') : String(field.read(row) ?? '')))
    }
  }
  return { header: chosen.map(field => field.label), rows }
}

// Spreadsheets run a cell that starts with one of these as a formula.
const plain = value => /^[=+\-@\t\r]/.test(value) ? `'${value}` : value

/** The spreadsheet file. Its first character tells Excel the text is UTF-8, so Cyrillic names open correctly. */
export function csvText({ header, rows }) {
  return `\uFEFF${[header, ...rows].map(row => row.map(value => `"${plain(String(value)).replace(/"/g, '""')}"`).join(',')).join('\r\n')}\r\n`
}

/** The same list for the clipboard; it pastes into a spreadsheet as cells. */
export function clipboardText({ header, rows }) {
  return [header, ...rows].map(row => row.map(value => plain(String(value).replace(/\s+/g, ' ').trim())).join('\t')).join('\n')
}

export function exportFileName(title) {
  return `${String(title || '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'event'}-sign-ups.csv`
}

export function saveTextFile(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
