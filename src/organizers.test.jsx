import { describe, expect, test } from 'vitest'
import { eventBody, formFromEvent } from './pages/EventEditPage.jsx'
import { signupSummary } from './pages/SignupsPage.jsx'

const event = { id: 5, title: 'Youth retreat', allDay: false, starts: '2027-01-15T18:00', ends: '2027-01-15T21:00', timeZone: 'America/Los_Angeles',
  location: 'Hall', address: '', description: '', visibility: 'members', cancelled: false, recurrence: 'none', repeatUntil: null, coverPreset: 'winter',
  signup: { enabled: true, capacity: 30, waitlist: false, closes: null, questions: 2 } }

describe('the event editor', () => {
  test('reads and sends times in the event’s own time zone, unchanged', () => {
    const form = formFromEvent(event)
    expect(form).toMatchObject({ startDate: '2027-01-15', startTime: '18:00', endDate: '', endTime: '21:00', signup: true, capacity: 30 })
    expect(eventBody(form)).toMatchObject({ starts: '2027-01-15T18:00', ends: '2027-01-15T21:00', coverPreset: 'winter',
      signup: { enabled: true, capacity: 30, waitlist: false, closes: null } })
    expect(eventBody(form)).not.toHaveProperty('organizers')
  })
  test('an event into the next day, a whole-day event and no end', () => {
    expect(eventBody({ ...formFromEvent(event), endDate: '2027-01-16', endTime: '01:00' }).ends).toBe('2027-01-16T01:00')
    const camp = formFromEvent({ ...event, allDay: true, starts: '2027-07-01', ends: '2027-07-05' })
    expect(camp).toMatchObject({ startDate: '2027-07-01', endDate: '2027-07-05', startTime: '' })
    expect(eventBody(camp)).toMatchObject({ starts: '2027-07-01', ends: '2027-07-05', allDay: true })
    expect(eventBody({ ...camp, endDate: '' }).ends).toBe(null)
    expect(eventBody({ ...formFromEvent(event), endTime: '' }).ends).toBe(null)
  })
  test('organizers are sent only when this person chooses them', () => {
    expect(eventBody(formFromEvent(event), { organizers: [{ id: 7, name: 'Hana', role: 'signups' }] }).organizers).toEqual([{ person: 7, role: 'signups' }])
  })
})

test('the sign-ups summary counts people, the waitlist and what is unpaid', () => {
  const rows = [{ status: 'confirmed', partySize: 2, paid: false, amountDueCents: 5000 }, { status: 'confirmed', partySize: 1, paid: true, amountDueCents: 2500 },
    { status: 'waitlisted', partySize: 1, paid: false, amountDueCents: 2500 }, { status: 'cancelled', partySize: 3, paid: false, amountDueCents: 0 }]
  expect(signupSummary(rows, { capacity: 30, currency: 'USD' })).toBe('3 of 30 places taken · 1 person on the waitlist · $50.00 not marked paid')
  expect(signupSummary(rows.slice(1, 2))).toBe('1 person coming')
})
