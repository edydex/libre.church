import { describe, expect, it } from 'vitest'
import { optimisticQueue } from './optimistic.js'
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
