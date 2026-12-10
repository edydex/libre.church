// A copy of a Payload field that a text box can be bound to. Payload passes a new value back a render after the
// keystroke; a text box bound straight to it was drawn once with the old text, which put the caret at the end.

export type LiveField<T> = { value: T; seen: T; sent: T[] }

export const startLiveField = <T>(value: T): LiveField<T> => ({ value, seen: value, sent: [] })

/** After a local edit: show it now and remember it was sent to Payload. */
export const editLiveField = <T>(live: LiveField<T>, next: T): LiveField<T> => ({ ...live, value: next, sent: [...live.sent, next].slice(-50) })

/** When Payload's value is `value`: one this copy sent is ignored (ours may already be ahead); any other value
 * (the saved event after Save, say) replaces ours. */
export function followLiveField<T>(live: LiveField<T>, value: T): LiveField<T> {
  if (Object.is(value, live.seen)) return live
  const echo = live.sent.indexOf(value)
  return echo >= 0 ? { ...live, seen: value, sent: live.sent.slice(echo + 1) } : startLiveField(value)
}
