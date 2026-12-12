import { describe, expect, test } from 'vitest'
import { decodeHandoff, encodeHandoff, handoffTargetAllowed } from './handoff.js'

describe('libre.church shares its sign-in only with libre.show', () => {
  test('only libre.show’s own /handoff page may receive it', () => {
    expect(handoffTargetAllowed('https://libre.show/handoff')).toBe(true)
    expect(handoffTargetAllowed('https://evil.example/handoff')).toBe(false)
    expect(handoffTargetAllowed('https://libre.show.evil.example/handoff')).toBe(false)
    expect(handoffTargetAllowed('https://libre.show/somewhere-else')).toBe(false)
    expect(handoffTargetAllowed('https://libre.show/handoff?next=x')).toBe(false)
    expect(handoffTargetAllowed('http://libre.show/handoff')).toBe(false)
    expect(handoffTargetAllowed('not a link')).toBe(false)
  })
  test('the sign-in travels intact, names included', () => {
    const value = { state: 'a'.repeat(32), church: { origin: 'https://wotbc.heritage.faith' }, session: { token: 't'.repeat(43), member: { name: 'Олег' } } }
    const text = encodeHandoff(value)
    expect(text).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(decodeHandoff(text)).toEqual(value)
  })
})
