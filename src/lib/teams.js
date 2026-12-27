// Teams at an event: making them from ages and gender, and how they are described.

const PLURAL = { boy: 'Boys', girl: 'Girls', male: 'Men', female: 'Women', man: 'Men', woman: 'Women', 'мальчик': 'Мальчики', 'девочка': 'Девочки' }
export const plural = gender => PLURAL[gender.trim().toLowerCase()] || gender

export function ageText({ ageFrom, ageTo }) {
  if (ageFrom == null && ageTo == null) return ''
  if (ageFrom == null) return `up to ${ageTo}`
  if (ageTo == null) return `${ageFrom}+`
  return ageFrom === ageTo ? String(ageFrom) : `${ageFrom}–${ageTo}`
}

/** "Boy, ages 6–8" (who a team takes); "Anyone" without limits. */
export function teamTakes(team) {
  const ages = ageText(team)
  return [team.gender, ages && `${team.gender ? 'ages' : 'Ages'} ${ages}`].filter(Boolean).join(', ') || 'Anyone'
}

/** One team per age group (and per gender, when they are separate). */
export function suggestTeams({ from, to, years, genders = [], size = null }) {
  const teams = []
  for (let start = from; start <= to && teams.length < 40; start += years) {
    const group = { ageFrom: start, ageTo: Math.min(to, start + years - 1) }
    for (const gender of genders.length ? genders : [null]) {
      teams.push({ id: null, name: `${gender ? plural(gender) : 'Ages'} ${ageText(group)}`, gender, ...group, size, leaders: [] })
    }
  }
  return teams.slice(0, 40)
}

/** What has been paid and what is still owed by those coming. Null when nothing has a price. */
export function paymentTotals(signups) {
  const priced = signups.filter(row => row.status === 'confirmed' && Number(row.amountDueCents) > 0)
  if (!priced.length) return null
  const sum = rows => rows.reduce((total, row) => total + Number(row.amountDueCents), 0)
  const paid = priced.filter(row => row.paid)
  return { online: sum(paid.filter(row => row.paidOnline)), other: sum(paid.filter(row => !row.paidOnline)), owed: sum(priced.filter(row => !row.paid)) }
}
