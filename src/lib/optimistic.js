import { useEffect, useRef, useState } from 'react'
import { failureText, showToast } from './toast.js'

/** How long a change may stay on screen without an answer from the church, in milliseconds. */
export const ANSWER_WITHIN = 5000

class NoAnswer extends Error {
  constructor(within) { super(`The church server did not answer within ${Math.round(within / 1000)} seconds.`) }
}

// Changes shown but not answered yet, on any page. Closing the app now could lose them, so the browser asks first.
let waiting = 0
const idle = new Set()
const stay = event => { event.preventDefault(); event.returnValue = '' }
function count(step) {
  waiting += step
  if (step > 0 && waiting === 1) globalThis.window?.addEventListener('beforeunload', stay)
  if (waiting) return
  globalThis.window?.removeEventListener('beforeunload', stay)
  for (const go of idle) go()
  idle.clear()
}

/** Loads once every change has been answered: a page opened, or refreshed, right after one would show what was before it. */
export const afterChanges = load => (waiting ? new Promise(go => idle.add(go)).then(load) : load())

/** The church's answer, or an error once it has taken too long. */
async function answered(send, within) {
  const stop = new AbortController()
  let timer
  const late = new Promise((_, refuse) => { timer = setTimeout(() => { refuse(new NoAnswer(within)); stop.abort() }, within) })
  try { return await Promise.race([send(stop.signal), late]) } finally { clearTimeout(timer) }
}

/**
 * Changes that show at once. Each change is applied to what is on screen right away and sent to the church;
 * when the church answers, its answer becomes the new starting point and changes still on their way are
 * applied on top of it again. A change the church refuses, or does not answer in time, is dropped (so it is
 * undone on screen) and a message at the top says so. `current()` gives the value: { data, keep, reload }.
 *
 * `send` answers with the whole new value, or with a function that puts its part into the value.
 * Changes in the same `lane` (one person, one list) are sent one after another, in the order they were made.
 */
export function optimisticQueue(current, { notify = showToast, within = ANSWER_WITHIN } = {}) {
  let pending = []
  let base
  let unsure = false // the screen may not be what the church has: ask once nothing is on its way
  let version = 0
  const lanes = new Map() // lane → its last change; gives the reason when the church stopped answering
  const told = new WeakSet()
  const show = () => {
    if (base === undefined) return
    current().keep(pending.reduce((value, item) => (item.change ? item.change(value) : value), base))
  }
  const run = async (change, send, { failed = 'That didn’t go through', undone = Boolean(change), lane, wait = within } = {}) => {
    if (!pending.length) { base = current().data; unsure = false }
    const alone = pending.every(item => lane !== undefined && item.lane === lane)
    const entry = { change, lane }
    pending.push(entry)
    version++
    count(1)
    show()
    const before = lane === undefined ? undefined : lanes.get(lane)
    // When the church does not answer, what was to follow is not sent either.
    const work = before ? before.then(stopped => { if (stopped) throw stopped; return answered(send, wait) }) : answered(send, wait)
    const turn = work.then(() => undefined, reason => (reason instanceof NoAnswer ? reason : undefined))
    if (lane !== undefined) lanes.set(lane, turn)
    try {
      const result = await work
      if (typeof result === 'function') base = result(base)
      else if (result !== undefined && result !== null) { base = result; if (!alone) unsure = true }
      return { ok: true, result }
    } catch (reason) {
      const late = reason instanceof NoAnswer
      if (late || !alone) unsure = true
      if (!told.has(reason)) {
        if (late) told.add(reason)
        const more = late && lane !== undefined && pending.some(item => item !== entry && item.lane === lane)
        notify(`${failed}: ${failureText(reason)}${!undone ? '' : more ? ' It has been undone, and so has what came after it.' : ' It has been undone.'}`, { seconds: 10 })
      }
      return { ok: false, reason }
    } finally {
      pending = pending.filter(item => item !== entry)
      if (lanes.get(lane) === turn) lanes.delete(lane)
      version++
      show()
      // Answers can arrive in any order, and one that never came may have been saved all the same: ask for the truth.
      if (!pending.length && unsure) { unsure = false; void current().reload() }
      count(-1)
    }
  }
  /** For a refresh: `now()` before asking the church, then `arrived(answer, then)`. An answer from before a change is left out. */
  run.now = () => version
  run.arrived = (value, since) => {
    if (since !== undefined && since !== version) return false
    if (pending.length) { base = value; show() } else current().keep(value)
    return true
  }
  return run
}

/** The queue above for one value (useCached's, or a page's own { data, keep, reload }), kept for the life of the screen. */
export function useOptimistic(saved) {
  const latest = useRef(saved)
  latest.current = saved
  const queue = useRef(null)
  if (!queue.current) queue.current = optimisticQueue(() => latest.current)
  return queue.current
}

/**
 * A button that turns into another one at once would take the second click of a double click. For a moment
 * after `settle()`, `settling` is true: give the buttons' box the class "is-settling", which lets clicks fall through.
 */
export function useSettle(ms = 400) {
  const [settling, setSettling] = useState(false)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  return [settling, () => { setSettling(true); clearTimeout(timer.current); timer.current = setTimeout(() => setSettling(false), ms) }]
}
