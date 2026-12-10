export declare function partyTotalCents(price: { cents: number; people?: Array<{ cents: number }> } | null | undefined, partySize: number): number
export type PriceSteps = { cents: number; amount: string; people?: Array<{ cents: number; amount: string }> }
/** The prices that apply to a sign-up with these answers: null when its answers hide the Payment section or nothing is due. */
export declare function priceFor(form: { sections?: unknown; questions?: unknown; maxPartySize?: number | null;
  price?: (PriceSteps & { currency: string; byAnswer?: { question: string; prices: Array<PriceSteps & { answer: string }> } | null }) | null } | null | undefined,
  answers?: Record<string, unknown>): (PriceSteps & { currency: string }) | null
