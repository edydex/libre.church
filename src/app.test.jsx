import { describe, expect, it } from 'vitest'
import { inAppPath } from './App.jsx'
import { neighbourMonths } from './pages/CalendarPage.jsx'

const click = (html, patch = {}) => {
  document.body.innerHTML = html
  const target = document.querySelector('[data-target]')
  return { target, button: 0, defaultPrevented: false, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...patch }
}

describe('links in the shared calendar', () => {
  it('open inside the app instead of reloading it', () => {
    expect(inAppPath(click('<a href="/events/5?date=2026-12-05"><span data-target>Bible School</span></a>'))).toBe('/events/5?date=2026-12-05')
    expect(inAppPath(click('<a class="church-event__back" href="/calendar" data-target>Back</a>'))).toBe('/calendar')
  })
  it('leave other sites, downloads, new tabs and modified clicks to the browser', () => {
    expect(inAppPath(click('<a href="https://maps.example/x" data-target>Map</a>'))).toBeNull()
    expect(inAppPath(click('<a href="/files/1" download data-target>File</a>'))).toBeNull()
    expect(inAppPath(click('<a href="/events/1" target="_blank" data-target>New tab</a>'))).toBeNull()
    expect(inAppPath(click('<a href="/events/1" data-target>Event</a>', { ctrlKey: true }))).toBeNull()
    expect(inAppPath(click('<button data-target>Not a link</button>'))).toBeNull()
  })
})

describe('loading months ahead', () => {
  it('finds the months either side of a month grid, across years', () => {
    expect(neighbourMonths('community/calendar?from=2026-11-29&to=2027-01-09')).toEqual(['2026-11', '2027-01'])
    expect(neighbourMonths('community/calendar?from=2026-12-27&to=2027-02-06')).toEqual(['2026-12', '2027-02'])
    expect(neighbourMonths('community/calendar/events/5')).toEqual([])
  })
})

describe('invitations', async () => {
  const { inviteMessage } = await import('./components/InviteForm.jsx')
  const person = { id: 7, name: 'Nina New' }
  it('say what the church did, and which team they are on', () => {
    expect(inviteMessage({ outcome: 'invited', person, team: { id: 1, name: 'Media' } })).toBe('Invitation sent to Nina New. They’re on Media now.')
    expect(inviteMessage({ outcome: 'invited', person, team: null })).toBe('Invitation sent to Nina New.')
    expect(inviteMessage({ outcome: 'resent', person })).toBe('Invitation sent to Nina New again.')
    expect(inviteMessage({ outcome: 'member', person, team: { id: 1, name: 'Media' } })).toBe('Nina New already uses the app. They’re on Media.')
    expect(inviteMessage({ outcome: 'waiting', person, team: null })).toBe('Nina New already has an invitation waiting.')
  })
})
