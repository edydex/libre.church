// Dates in the reader's language and the church's time zone.
const locale = () => (typeof navigator !== 'undefined' && navigator.language) || 'en-US'
export const formatDay = (date, zone = 'UTC') => new Intl.DateTimeFormat(locale(), { weekday: 'long', month: 'long', day: 'numeric', timeZone: zone })
  .format(new Date(`${date}T12:00:00Z`))
export const formatTime = (instant, zone) => new Intl.DateTimeFormat(locale(), { hour: 'numeric', minute: '2-digit', timeZone: zone }).format(new Date(instant))
export const today = () => new Date().toISOString().slice(0, 10)
export const formatShortDay = (date, zone = 'UTC') => new Intl.DateTimeFormat(locale(), { weekday: 'short', month: 'short', day: 'numeric', timeZone: zone })
  .format(new Date(`${date}T12:00:00Z`))
export const money = (cents, currency = 'USD') => new Intl.NumberFormat(undefined, { style: 'currency', currency }).format((Number(cents) || 0) / 100)
