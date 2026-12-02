import { afterEach, describe, expect, it, vi } from 'vitest'
import { chooseChurch, churchApi, currentSession, finishSignIn, manifestUrl, requestSignIn, validateManifest } from './church.js'

const manifest = (patch = {}) => ({ kind: 'heritage-community', schemaVersion: 1, id: 'wotbc', name: 'Word of Truth', apiBaseUrl: 'https://wotbc.example/api',
  contentServerUrl: 'https://wotbc.example/heritage-content.json',
  auth: { method: 'email-magic-link', requestPath: '/api/community/auth/magic-link', sessionPath: '/api/community/auth/session', logoutPath: '/api/community/auth/logout' }, ...patch })
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear() })

describe('finding a church', () => {
  it('turns a typed address into the church server’s description address', () => {
    expect(manifestUrl('wotbc.heritage.faith')).toBe('https://wotbc.heritage.faith/.well-known/heritage-community.json')
    expect(manifestUrl(' https://wotbc.heritage.faith/calendar?x=1#top ')).toBe('https://wotbc.heritage.faith/.well-known/heritage-community.json')
    expect(manifestUrl('http://localhost:3000')).toBe('http://localhost:3000/.well-known/heritage-community.json')
    for (const bad of ['', 'javascript:alert(1)', 'ftp://church.example', 'https://user:pass@church.example']) expect(() => manifestUrl(bad)).toThrow()
  })
  it('accepts only a real Heritage Community whose addresses stay on its own site', () => {
    expect(validateManifest(manifest(), 'https://wotbc.example/.well-known/heritage-community.json'))
      .toMatchObject({ id: 'wotbc', name: 'Word of Truth', origin: 'https://wotbc.example', apiBaseUrl: 'https://wotbc.example/api' })
    expect(() => validateManifest({ ...manifest(), kind: 'other' })).toThrow(/not a Heritage Community/)
    expect(() => validateManifest(manifest({ id: 'Bad ID' }))).toThrow()
    expect(() => validateManifest(manifest({ auth: { ...manifest().auth, sessionPath: 'https://evil.example/steal' } }))).toThrow(/another site/)
    expect(() => validateManifest(manifest(), 'https://imposter.example/.well-known/heritage-community.json')).toThrow(/another site/)
  })
})

describe('signing in', () => {
  it('asks the church for a link that opens libre.church, then keeps the session for that church only', async () => {
    const calls = []
    vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
      calls.push([String(url), init])
      if (String(url).endsWith('heritage-community.json')) return Response.json(manifest())
      if (String(url).endsWith('/auth/magic-link')) return Response.json({ ok: true }, { status: 202 })
      if (String(url).endsWith('/auth/session')) return Response.json({ token: 'session-token', expiresAt: new Date(Date.now() + 86400000).toISOString(), member: { email: 'anna@example.test' } })
      if (String(url).endsWith('/serving/me')) return Response.json({ assignments: [] })
      return Response.json({}, { status: 404 })
    }))
    chooseChurch(validateManifest(manifest()))
    await requestSignIn(' anna@example.test ')
    const asked = JSON.parse(calls.at(-1)[1].body)
    expect(asked).toMatchObject({ email: 'anna@example.test', flow: 'community', app: 'church', platform: 'web' })
    expect(asked.deviceId).toMatch(/^libre-church-/)
    await finishSignIn({ server: 'https://wotbc.example', token: 'one-time' })
    expect(currentSession()).toMatchObject({ origin: 'https://wotbc.example', token: 'session-token' })
    await churchApi('community/serving/me', { method: 'POST', body: {} })
    expect(calls.at(-1)[1].headers.Authorization).toBe('Community session-token')
    expect(calls.at(-1)[1].credentials).toBe('omit')
    // Choosing another church forgets the session.
    chooseChurch(validateManifest(manifest({ id: 'other', apiBaseUrl: 'https://other.example/api', contentServerUrl: undefined,
      auth: { method: 'email-magic-link' } })))
    expect(currentSession()).toBe(null)
  })
  it('forgets a session the church no longer accepts', async () => {
    chooseChurch(validateManifest(manifest()))
    localStorage.setItem('libre-church:session-v1', JSON.stringify({ origin: 'https://wotbc.example', token: 'old', expiresAt: new Date(Date.now() + 86400000).toISOString() }))
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'Sign in again.' }, { status: 401 })))
    await expect(churchApi('community/serving/me', { method: 'POST', body: {} })).rejects.toMatchObject({ status: 401 })
    expect(currentSession()).toBe(null)
  })
})

describe('the Android app', () => {
  it('turns its sign-in link into the app’s own page, and nothing else', async () => {
    const { appLink, appRoute } = await import('./native.js')
    expect(appRoute('church.libre.app://callback?server=https%3A%2F%2Fwotbc.example&token=abc')).toBe('/callback?server=https%3A%2F%2Fwotbc.example&token=abc')
    expect(appRoute('church.libre.app://elsewhere?token=abc')).toBe(null)
    expect(appRoute('https://libre.church/callback?token=abc')).toBe(null)
    expect(appRoute('not a link')).toBe(null)
    expect(appLink('?server=x&token=y')).toBe('church.libre.app://callback?server=x&token=y')
  })
})
