// Which Zeffy ticket types are paid another way (cash, check, Zelle). Pure, so both the
// event editor and the webhook use the same rule.

/** Names that say how people pay outside Zeffy. "check-in" and "checkout" are not payments. */
const PAID_ELSEWHERE = new RegExp([
  String.raw`\b(?:cash(?:\s?app)?|cheques?|checks?(?![- ]?in\b)|zelle|venmo|paypal|e-?transfer|interac|bank transfer|wire transfer)\b`,
  String.raw`\b(?:at the door|in person|pay(?:ing)? (?:at|later|on site)|offline)\b`,
  // Russian and Ukrainian: cash, by check, on site, by transfer.
  String.raw`налич|готівк|(?<![а-яёіїє])чек(?:ом|и)?(?![а-яёіїє])|на месте|на місці|переводом|переказом`,
].join('|'), 'i')

export type ZeffyRateLike = { id: string; title?: string | null; amount?: number | null; addOn?: boolean; is_add_on?: boolean }

/** A free ticket type whose name says people pay some other way. Free tickets like "Kids under 5" are not. */
export function paidOutsideZeffy(rate: ZeffyRateLike) {
  return !Number(rate.amount) && !(rate.addOn ?? rate.is_add_on) && PAID_ELSEWHERE.test(String(rate.title || ''))
}

/** Used until someone saves a choice for the event; after that their choice (even "none") stands. */
export function suggestedCashRateIds(rates: readonly ZeffyRateLike[] | null | undefined) {
  return (rates || []).filter(paidOutsideZeffy).map(rate => rate.id)
}
