import { useRef } from 'react'
import { failureText, showToast } from './toast.js'

/**
 * Changes that show at once. Each change is applied to what is on screen right away and sent to the church;
 * when the church answers, its answer becomes the new starting point and changes still on their way are
 * applied on top of it again. A change the church refuses is dropped (so it is undone on screen) and a
 * message at the top says so. `current()` gives the cached value from useCached: { data, keep, reload }.
 */
export function optimisticQueue(current, { notify = showToast } = {}) {
  let pending = []
  let base
  let overlapped = false
  const show = () => {
    if (base === undefined) return
    current().keep(pending.reduce((value, item) => (item.change ? item.change(value) : value), base))
  }
  return async (change, send, { failed = 'That didn’t go through', undone = Boolean(change) } = {}) => {
    if (!pending.length) { base = current().data; overlapped = false } else overlapped = true
    const entry = { change }
    pending.push(entry)
    show()
    try {
      const result = await send()
      if (result !== undefined && result !== null) base = result
      return { ok: true, result }
    } catch (reason) {
      notify(`${failed}: ${failureText(reason)}${undone ? ' It has been undone.' : ''}`)
      return { ok: false, reason }
    } finally {
      pending = pending.filter(item => item !== entry)
      show()
      // Answers to overlapping changes can arrive in any order; once they have all arrived, ask for the truth.
      if (!pending.length && overlapped) { overlapped = false; void current().reload() }
    }
  }
}

/** The queue above for one cached value, kept for the life of the screen. */
export function useOptimistic(saved) {
  const latest = useRef(saved)
  latest.current = saved
  const queue = useRef(null)
  if (!queue.current) queue.current = optimisticQueue(() => latest.current)
  return queue.current
}
