// Kept apart from the form (which loads its stylesheet) so tests and other code can use it directly.

/** What a sign-up of this many people costs, from the per-person prices the server lists (the last repeats). */
export function partyTotalCents(price, partySize) {
  if (!price) return 0
  const people = price.people?.length ? price.people : [{ cents: price.cents }]
  let total = 0
  for (let index = 0; index < Math.max(1, partySize); index++) total += people[Math.min(index, people.length - 1)].cents
  return total
}
