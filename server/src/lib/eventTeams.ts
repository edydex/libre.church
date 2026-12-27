// Teams at an event: who goes in which team by gender and age, and what a team's leaders may see.
// Pure: no Node or database imports. The endpoints load and store; everything decided here is tested
// on its own.
import { answerText, type RegistrationAnswer, type RegistrationPerson, type RegistrationQuestion, type RegistrationSettings } from './eventRegistration'

/** Not questions of the form: the parent who signed up. */
export const CONTACT_PHONE = '@phone'
export const CONTACT_EMAIL = '@email'

export const TEAM_LIMITS = { teams: 40, name: 80, leaders: 12, age: 120, size: 500 } as const

export type TeamSettings = {
  /** Questions that say who someone is. Null: the form does not ask. */
  nameQuestion: string | null
  genderQuestion: string | null
  ageQuestion: string | null
  /** Who may pick a child up. */
  pickupQuestion: string | null
  /** A friend they would like to be with: shown to organizers, who decide. */
  friendQuestion: string | null
  /** Brothers (or sisters) in the same age range go in the same team when it has room. */
  siblingsTogether: boolean
  /** Question ids, CONTACT_PHONE and CONTACT_EMAIL that team leaders see besides name, age, gender and who may pick up. */
  leadersSee: string[]
}
export type EventTeam = {
  id: number; name: string; gender: string | null; ageFrom: number | null; ageTo: number | null; size: number | null
}
export type SignupRow = {
  id: number; status: string; name: string; email?: string | null; phone?: string | null; partySize?: number | null; paid?: boolean | null
  answers?: RegistrationAnswer[] | null; people?: RegistrationPerson[] | null
}
/** One person coming: their sign-up and their place in it. */
export type Participant = { registration: number; person: number; name: string; gender: string | null; age: number | null; friend: string | null; signedUpBy: string }
export type Placement = { registration: number; person: number; team: number | null; byHand: boolean }

export const participantKey = (item: { registration: number; person: number }) => `${item.registration}:${item.person}`

export class TeamError extends Error {
  constructor(message: string, readonly field?: string) { super(message); this.name = 'TeamError' }
}

const looksLike = (question: RegistrationQuestion, pattern: RegExp) =>
  pattern.test([question.label, ...Object.values(question.translations ?? {}).map(text => text?.label ?? '')].join(' '))

/** The questions that most likely ask for each thing, so organizers rarely have to choose. */
export function guessTeamSettings(form: Pick<RegistrationSettings, 'questions'> | null): TeamSettings {
  const questions = form?.questions ?? []
  // What is asked about each person comes before what is asked once for the sign-up.
  const find = (types: string[], pattern: RegExp, perPersonOnly = false) => {
    const fits = questions.filter(question => types.includes(question.type) && looksLike(question, pattern) && (question.perPerson || !perPersonOnly))
    return (fits.find(question => question.perPerson) ?? fits[0])?.id ?? null
  }
  return {
    nameQuestion: find(['text'], /\bname\b|(^|\s)имя|(^|\s)ім['’ʼ]?я/i, true),
    genderQuestion: find(['choice'], /\bgender\b|\bsex\b|\bboy\b.*\bgirl\b|(^|\s)пол(\s|$|\?)|мальчик/i),
    ageQuestion: find(['number'], /\bage\b|how old|возраст|сколько лет/i),
    pickupQuestion: find(['text', 'paragraph'], /pick(ed)?[\s-]*up|забирать|забрать|забер/i),
    friendQuestion: find(['text'], /\bfriends?\b|друз|(^|\s)друг/i, true),
    siblingsTogether: true,
    leadersSee: [CONTACT_PHONE],
  }
}

/** The settings as stored or sent, with anything the form no longer asks left out. */
export function normalizeTeamSettings(raw: unknown, form: Pick<RegistrationSettings, 'questions'> | null): TeamSettings {
  const value = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : null
  const guess = guessTeamSettings(form)
  if (!value) return guess
  const questions = new Map((form?.questions ?? []).map(question => [question.id, question]))
  const pick = (key: 'nameQuestion' | 'genderQuestion' | 'ageQuestion' | 'pickupQuestion' | 'friendQuestion', types: string[]) => {
    const id = value[key]
    // Never chosen, or taken off the form since: guess again. Null is a choice ("the form does not ask").
    if (id === null) return null
    const question = typeof id === 'string' ? questions.get(id) : undefined
    return question && types.includes(question.type) ? question.id : guess[key]
  }
  const seen = Array.isArray(value.leadersSee) ? value.leadersSee : guess.leadersSee
  return {
    nameQuestion: pick('nameQuestion', ['text']), genderQuestion: pick('genderQuestion', ['choice']),
    ageQuestion: pick('ageQuestion', ['number']), pickupQuestion: pick('pickupQuestion', ['text', 'paragraph', 'choice', 'choices']),
    friendQuestion: pick('friendQuestion', ['text']),
    siblingsTogether: value.siblingsTogether !== false,
    leadersSee: [...new Set(seen.filter((id): id is string => typeof id === 'string' && (id === CONTACT_PHONE || id === CONTACT_EMAIL || questions.has(id))))],
  }
}

export type TeamInput = Omit<EventTeam, 'id'> & { id: number | null; leaders: number[] }

/** The teams an organizer saves, in their order. */
export function normalizeTeams(raw: unknown, genders: string[]): TeamInput[] {
  if (!Array.isArray(raw)) throw new TeamError('Teams are invalid.')
  if (raw.length > TEAM_LIMITS.teams) throw new TeamError(`Use at most ${TEAM_LIMITS.teams} teams.`)
  const names = new Set<string>()
  return raw.map((item, index) => {
    const row = item && typeof item === 'object' ? item as Record<string, unknown> : {}
    const field = `teams.${index}`
    const name = String(row.name ?? '').replace(/\s+/g, ' ').trim()
    if (!name) throw new TeamError('Give every team a name.', field)
    if (name.length > TEAM_LIMITS.name) throw new TeamError(`A team’s name can be up to ${TEAM_LIMITS.name} characters.`, field)
    if (names.has(name.toLocaleLowerCase())) throw new TeamError(`Two teams are named “${name}”.`, field)
    names.add(name.toLocaleLowerCase())
    const whole = (value: unknown, max: number, min: number, what: string) => {
      if (value === null || value === undefined || value === '') return null
      const number = Number(value)
      if (!Number.isInteger(number) || number < min || number > max) throw new TeamError(`${name}: ${what} must be a whole number from ${min} to ${max}.`, field)
      return number
    }
    const ageFrom = whole(row.ageFrom, TEAM_LIMITS.age, 0, 'the youngest age'), ageTo = whole(row.ageTo, TEAM_LIMITS.age, 0, 'the oldest age')
    if (ageFrom !== null && ageTo !== null && ageFrom > ageTo) throw new TeamError(`${name}: the youngest age is above the oldest.`, field)
    const gender = typeof row.gender === 'string' && row.gender ? row.gender : null
    if (gender && !genders.includes(gender)) throw new TeamError(`${name}: choose one of the form’s answers for gender.`, field)
    const leaders = [...new Set((Array.isArray(row.leaders) ? row.leaders : []).map(Number).filter(id => Number.isSafeInteger(id) && id > 0))]
    if (leaders.length > TEAM_LIMITS.leaders) throw new TeamError(`${name}: at most ${TEAM_LIMITS.leaders} leaders.`, field)
    const id = Number(row.id)
    return { id: Number.isSafeInteger(id) && id > 0 ? id : null, name, gender, ageFrom, ageTo, size: whole(row.size, TEAM_LIMITS.size, 1, 'the team’s size'), leaders }
  })
}

/** One person's answer to a question, asked about them or once for their whole sign-up. */
function answerOf(row: SignupRow, person: number, id: string | null, form: Pick<RegistrationSettings, 'questions'> | null) {
  if (!id) return undefined
  const question = form?.questions.find(item => item.id === id)
  const own = (Array.isArray(row.people) ? row.people[person]?.answers : undefined)?.find(answer => answer?.id === id)
  if (question?.perPerson) return own?.value
  return own?.value ?? (Array.isArray(row.answers) ? row.answers : []).find(answer => answer?.id === id)?.value
}

/** Everyone with a place, in the order they signed up. */
export function participants(form: RegistrationSettings | null, settings: TeamSettings, rows: SignupRow[]): Participant[] {
  return rows.filter(row => row.status === 'confirmed').flatMap(row => {
    const count = Math.max(1, Number(row.partySize) || 1)
    return Array.from({ length: count }, (_, person) => {
      const name = answerText(answerOf(row, person, settings.nameQuestion, form)).trim()
      const age = Number(answerOf(row, person, settings.ageQuestion, form) ?? NaN)
      return { registration: Number(row.id), person, name: name || (count === 1 ? row.name : `${row.name} (person ${person + 1})`),
        gender: answerText(answerOf(row, person, settings.genderQuestion, form)) || null, age: Number.isFinite(age) && age >= 0 ? Math.floor(age) : null,
        friend: answerText(answerOf(row, person, settings.friendQuestion, form)).trim() || null, signedUpBy: row.name }
    })
  })
}

/** Whether this team takes this person, leaving room aside. */
export function teamFits(team: EventTeam, person: Pick<Participant, 'gender' | 'age'>) {
  if (team.gender !== null && team.gender !== person.gender) return false
  if (team.ageFrom === null && team.ageTo === null) return true
  return person.age !== null && person.age >= (team.ageFrom ?? 0) && person.age <= (team.ageTo ?? Infinity)
}

/**
 * Everyone's team. People placed by hand stay where they were put; people placed automatically stay
 * while their team still takes them, so a new sign-up never moves someone else. The rest go, in the
 * order they signed up, to the emptiest team that takes them and has room (or to a brother's or
 * sister's team, when siblings stay together).
 */
export function placeEveryone(teams: EventTeam[], people: Participant[], current: Placement[], { siblingsTogether = true } = {}): Placement[] {
  const byId = new Map(teams.map(team => [team.id, team]))
  const now = new Map(current.map(item => [participantKey(item), item]))
  const counts = new Map(teams.map(team => [team.id, 0]))
  const families = new Map<number, Set<number>>()
  const put = (person: Participant, team: number) => {
    counts.set(team, (counts.get(team) ?? 0) + 1)
    families.set(person.registration, (families.get(person.registration) ?? new Set()).add(team))
  }
  const placed = new Map<string, Placement>()
  for (const person of people) {
    const before = now.get(participantKey(person))
    if (!before) continue
    const team = before.team === null ? null : byId.get(before.team)
    const stays = before.byHand ? before.team === null || Boolean(team) : Boolean(team && teamFits(team, person))
    if (!stays) continue
    placed.set(participantKey(person), { ...before })
    if (before.team !== null) put(person, before.team)
  }
  for (const person of people) {
    const key = participantKey(person)
    if (placed.has(key)) continue
    const open = teams.filter(team => teamFits(team, person) && (team.size === null || (counts.get(team.id) ?? 0) < team.size))
    const family = siblingsTogether ? open.filter(team => families.get(person.registration)?.has(team.id)) : []
    const choice = (family.length ? family : open).reduce<EventTeam | null>((best, team) => !best || (counts.get(team.id) ?? 0) < (counts.get(best.id) ?? 0) ? team : best, null)
    placed.set(key, { registration: person.registration, person: person.person, team: choice?.id ?? null, byHand: false })
    if (choice) put(person, choice.id)
  }
  return people.map(person => placed.get(participantKey(person))!)
}

/** Why someone is in no team, in words for the organizer. */
export function noTeamReason(teams: EventTeam[], person: Participant, placement: Placement | undefined) {
  if (placement?.byHand) return 'Left out by hand'
  if (teams.some(team => teamFits(team, person))) return 'Every team for them is full'
  if (person.age === null && teams.some(team => team.ageFrom !== null || team.ageTo !== null)) return 'No age given'
  if (person.gender === null && teams.some(team => team.gender !== null)) return 'No gender given'
  return 'No team takes them'
}

/** What leaders see about one person besides name, age and gender: only what the organizers chose. */
export function leaderDetails(form: RegistrationSettings | null, settings: TeamSettings, row: SignupRow, person: number) {
  // Whoever hands a child over needs to know who may pick them up, so that is never left out.
  const shown = new Set([...settings.leadersSee, ...(settings.pickupQuestion ? [settings.pickupQuestion] : [])])
  const basics = new Set([settings.nameQuestion, settings.genderQuestion, settings.ageQuestion])
  const details = (form?.questions ?? []).filter(question => shown.has(question.id) && !basics.has(question.id)).flatMap(question => {
    const value = answerText(answerOf(row, person, question.id, form))
    return value ? [{ id: question.id, label: question.label, value }] : []
  })
  return { details, contact: { name: row.name, phone: shown.has(CONTACT_PHONE) ? row.phone || null : null, email: shown.has(CONTACT_EMAIL) ? row.email || null : null } }
}

/** Who may pick this child up, as the parent wrote it. */
export const pickupNames = (form: RegistrationSettings | null, settings: TeamSettings, row: SignupRow, person: number) =>
  answerText(answerOf(row, person, settings.pickupQuestion, form)) || null

/** For the public form: the questions whose answers team leaders will see, so parents know before they answer. */
export function leadersSeeForParents(form: RegistrationSettings, settings: TeamSettings) {
  const always = [settings.nameQuestion, settings.ageQuestion, settings.genderQuestion, settings.pickupQuestion]
  const ids = new Set([...always, ...settings.leadersSee])
  return { questions: form.questions.filter(question => ids.has(question.id)).map(question => question.id),
    phone: settings.leadersSee.includes(CONTACT_PHONE), email: settings.leadersSee.includes(CONTACT_EMAIL) }
}

/** An event's days ("2027-07-31", …), at most a month. */
export function eventDays(first: string, last: string) {
  const days: string[] = []
  for (let at = Date.parse(`${first}T12:00:00Z`); days.length < 31 && at <= Date.parse(`${last}T12:00:00Z`); at += 86_400_000) days.push(new Date(at).toISOString().slice(0, 10))
  return days.length ? days : [first]
}

/** Addresses that can never receive mail (RFC 2606's .example), used for made-up families in a demonstration. */
export const madeUpAddress = (email: string) => /\.example$/i.test(email.trim())
