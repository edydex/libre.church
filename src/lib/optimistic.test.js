import { afterEach, describe, expect, it, vi } from 'vitest'
import { afterChanges, optimisticQueue } from './optimistic.js'
import { applyLead } from '../pages/Lead.jsx'

/** A cached value like useCached's, recording what was on screen. */
function cached(data) {
  const saved = { data, shown: [data], reloads: 0 }
  saved.keep = value => { saved.data = value; saved.shown.push(value) }
  saved.reload = async () => { saved.reloads++ }
  return saved
}
const later = () => { let settle; const promise = new Promise((resolve, reject) => { settle = { resolve, reject } }); return { promise, ...settle } }

describe('changes that show at once', () => {
  it('show before the church answers, then take the church’s answer', async () => {
    const saved = cached({ count: 1 }), messages = [], reply = later()
    const run = optimisticQueue(() => saved, { notify: text => messages.push(text) })
    const done = run(value => ({ count: value.count + 1 }), () => reply.promise)
    expect(saved.data).toEqual({ count: 2 })
    reply.resolve({ count: 2, fromServer: true })
    expect(await done).toMatchObject({ ok: true })
    expect(saved.data).toEqual({ count: 2, fromServer: true })
    expect(messages).toEqual([])
  })
  it('are undone with a message when the church refuses', async () => {
    const saved = cached({ count: 1 }), messages = []
    const run = optimisticQueue(() => saved, { notify: text => messages.push(text) })
    const outcome = await run(value => ({ count: value.count + 1 }), async () => { throw new Error('Only team leaders can do that.') }, { failed: 'Couldn’t schedule them' })
    expect(outcome.ok).toBe(false)
    expect(saved.data).toEqual({ count: 1 })
    expect(messages).toEqual(['Couldn’t schedule them: Only team leaders can do that. It has been undone.'])
  })
  it('keep a later change on screen when an earlier one is refused, then check with the church', async () => {
    const saved = cached({ a: 0, b: 0 }), first = later(), second = later()
    const run = optimisticQueue(() => saved, { notify: () => {} })
    const one = run(value => ({ ...value, a: 1 }), () => first.promise)
    const two = run(value => ({ ...value, b: 1 }), () => second.promise)
    expect(saved.data).toEqual({ a: 1, b: 1 })
    first.reject(new TypeError('Failed to fetch'))
    await one
    expect(saved.data).toEqual({ a: 0, b: 1 })
    second.resolve({ a: 0, b: 1 })
    await two
    expect(saved.data).toEqual({ a: 0, b: 1 })
    expect(saved.reloads).toBe(1)
  })
  it('say a dropped connection in words', async () => {
    const saved = cached({}), messages = []
    await optimisticQueue(() => saved, { notify: text => messages.push(text) })(value => value, async () => { throw new TypeError('Failed to fetch') })
    expect(messages[0]).toContain('No connection to the church server.')
  })
})

describe('when the church is slow', () => {
  afterEach(() => vi.useRealTimers())
  const never = () => new Promise(() => {})
  it('undoes a change after five seconds without an answer, says so, and asks what was saved', async () => {
    vi.useFakeTimers()
    const saved = cached({ paid: false }), messages = []
    let signal
    const done = optimisticQueue(() => saved, { notify: text => messages.push(text) })(value => ({ ...value, paid: true }), given => { signal = given; return never() }, { failed: 'Marking Anna as paid didn’t go through' })
    await vi.advanceTimersByTimeAsync(4900)
    expect([saved.data.paid, messages]).toEqual([true, []])
    await vi.advanceTimersByTimeAsync(200)
    expect((await done).ok).toBe(false)
    expect([saved.data.paid, signal.aborted, saved.reloads]).toEqual([false, true, 1])
    expect(messages).toEqual(['Marking Anna as paid didn’t go through: The church server did not answer within 5 seconds. It has been undone.'])
  })
  it('sends changes to one list in order, and says once that those waiting were undone too', async () => {
    vi.useFakeTimers()
    const saved = cached({ list: [] }), messages = [], sent = []
    const run = optimisticQueue(() => saved, { notify: text => messages.push(text) })
    const add = (name, send) => run(value => ({ list: [...value.list, name] }), () => { sent.push(name); return send() }, { lane: 'leaders', failed: `Adding ${name}` })
    const first = later(), one = add('A', () => first.promise), two = add('B', never), three = add('C', async () => null)
    expect(saved.data.list).toEqual(['A', 'B', 'C']); expect(sent).toEqual(['A'])
    first.resolve({ list: ['A'] }); await one; await vi.advanceTimersByTimeAsync(0)
    expect(saved.data.list).toEqual(['A', 'B', 'C']); expect(sent).toEqual(['A', 'B'])
    await vi.advanceTimersByTimeAsync(5000); await two; await three
    expect([saved.data.list, sent, messages.length]).toEqual([['A'], ['A', 'B'], 1]); expect(messages[0]).toContain('and so has what came after it')
    // The next one starts afresh.
    expect((await add('D', async () => ({ list: ['A', 'D'] }))).ok).toBe(true); expect(saved.data.list).toEqual(['A', 'D'])
  })
})

describe('answers from several places', () => {
  it('each put in only their own part, in any order', async () => {
    const saved = cached({ a: 0, b: 0 }), a = later(), b = later(), run = optimisticQueue(() => saved, { notify: () => {} })
    const one = run(value => ({ ...value, a: 1 }), () => a.promise, { lane: 'a' }), two = run(value => ({ ...value, b: 1 }), () => b.promise, { lane: 'b' })
    b.resolve(value => ({ ...value, b: 2 })); await two
    expect(saved.data).toEqual({ a: 1, b: 2 })
    a.resolve(value => ({ ...value, a: 2 })); await one
    expect(saved.data).toEqual({ a: 2, b: 2 }); expect(saved.reloads).toBe(0)
  })
  it('a refresh keeps what is on its way, and one from before a change is left out', async () => {
    const saved = cached({ here: [], other: 1 }), reply = later(), run = optimisticQueue(() => saved, { notify: () => {} }), before = run.now()
    const done = run(value => ({ ...value, here: ['Mark'] }), () => reply.promise)
    expect(run.arrived({ here: [], other: 2 }, before)).toBe(false)
    run.arrived({ here: [], other: 3 }, run.now())
    expect(saved.data).toEqual({ here: ['Mark'], other: 3 })
    reply.resolve(value => ({ ...value, here: ['Mark'] })); await done
    expect(saved.data).toEqual({ here: ['Mark'], other: 3 })
  })
  it('asking what was saved, after no answer, keeps a change made meanwhile', async () => {
    vi.useFakeTimers()
    const saved = cached({ a: 0, b: 0 }), truth = later(), run = optimisticQueue(() => ({ ...saved, data: saved.data, keep: saved.keep, reload: () => truth.promise.then(value => run.arrived(value)) }), { notify: () => {} })
    const one = run(value => ({ ...value, a: 1 }), () => new Promise(() => {})); await vi.advanceTimersByTimeAsync(5000); await one; vi.useRealTimers()
    const reply = later(), two = run(value => ({ ...value, b: 1 }), () => reply.promise)
    truth.resolve({ a: 1, b: 0 }); await new Promise(done => setTimeout(done)); expect(saved.data).toEqual({ a: 1, b: 1 })
    reply.resolve(value => ({ ...value, b: 1 })); await two; expect(saved.data).toEqual({ a: 1, b: 1 })
  })
  it('a page opened next waits for the change, and the browser asks before closing', async () => {
    const reply = later(), done = optimisticQueue(() => cached({}), { notify: () => {} })(value => value, () => reply.promise), load = vi.fn(async () => 'fresh')
    const page = afterChanges(load), leave = () => { const event = new Event('beforeunload', { cancelable: true }); globalThis.window?.dispatchEvent(event); return event.defaultPrevented }
    expect(load).not.toHaveBeenCalled(); if (globalThis.window) expect(leave()).toBe(true)
    reply.resolve(null); await done
    expect(await page).toBe('fresh'); if (globalThis.window) expect(leave()).toBe(false)
  })
})

describe('a leader’s changes, as they will look', () => {
  const data = {
    teams: [{ id: 1, name: 'Media Booth', positions: [{ id: 'p1', name: 'Audio Mixer', needed: 1 }], members: [7] }],
    services: [{ key: '2:2026-12-13', teams: [1], usual: [1], changed: false, mayReset: false,
      assignments: [{ id: 50, team: 1, positionId: 'p1', position: 'Audio Mixer', person: 7, status: 'pending', asked: false }] }],
  }
  it('schedule someone, change an answer, remove someone', () => {
    const added = applyLead(data, { action: 'assign', service: '2:2026-12-13', teamId: 1, positionId: 'p1', personId: 8 }).services[0].assignments
    expect(added.at(-1)).toMatchObject({ person: 8, position: 'Audio Mixer', status: 'pending', asked: false, saving: true })
    expect(applyLead(data, { action: 'answer', assignmentId: 50, status: 'accepted' }).services[0].assignments[0].status).toBe('accepted')
    expect(applyLead(data, { action: 'remove', assignmentId: 50 }).services[0].assignments).toEqual([])
  })
  it('change a date’s teams and a team’s members', () => {
    const service = applyLead(data, { action: 'date-teams', service: '2:2026-12-13', teams: [] }).services[0]
    expect([service.teams, service.changed, service.mayReset]).toEqual([[], true, true])
    expect(applyLead(data, { action: 'members', teamId: 1, members: [7, 9] }).teams[0].members).toEqual([7, 9])
  })
})
