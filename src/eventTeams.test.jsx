import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

vi.mock('./lib/church.js', () => ({ churchApi: vi.fn() }))
const { churchApi } = await import('./lib/church.js')
const { default: TeamsPage, moved } = await import('./pages/TeamsPage.jsx')
const { default: MyTeamPage } = await import('./pages/MyTeamPage.jsx')
const { default: CheckInPage } = await import('./pages/CheckInPage.jsx')
const { default: MessagesPage } = await import('./pages/MessagesPage.jsx')
const { default: SignupsPage } = await import('./pages/SignupsPage.jsx')
const { paymentTotals, suggestTeams, teamTakes } = await import('./lib/teams.js')
const { pullRefresh } = await import('./lib/cache.js')

const event = { id: 7, title: 'Kids Camp', timeZone: 'America/Los_Angeles' }
const person = (registration, name, age, extra = {}) => ({ registration, person: 0, name, age, gender: 'Boy', signedUpBy: 'Olga', friend: null, ...extra })
const teamsView = () => ({ event, canSetUp: true, takesSignups: true, coming: 2, ages: [7, 9], people: [{ id: 4, name: 'Boris' }, { id: 5, name: 'Galina' }],
  settings: { nameQuestion: 'name', genderQuestion: 'gender', ageQuestion: 'age', pickupQuestion: 'pickup', friendQuestion: null, siblingsTogether: true, leadersSee: ['@phone'] },
  questions: [{ id: 'name', label: 'Name', type: 'text' }, { id: 'age', label: 'Age', type: 'number' }, { id: 'gender', label: 'Gender', type: 'choice', options: ['Boy', 'Girl'] }, { id: 'meds', label: 'Medications', type: 'text' }, { id: 'pickup', label: 'Pickup', type: 'text' }],
  teams: [{ id: 1, name: 'Boys 6–8', gender: 'Boy', ageFrom: 6, ageTo: 8, size: 8, leaders: [{ id: 4, name: 'Boris' }], members: [person(11, 'Mark', 7, { friend: 'Leo' })] }],
  waiting: [person(12, 'Artem', 13, { reason: 'No team takes them' })] })

let replies
beforeEach(() => {
  replies = {}
  churchApi.mockImplementation(async (path, { method = 'GET', body } = {}) => {
    const reply = replies[`${method} ${path}`]
    if (!reply) throw new Error(`Unexpected ${method} ${path}`)
    return structuredClone(typeof reply === 'function' ? reply(body) : reply)
  })
  window.confirm = vi.fn(() => true)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); churchApi.mockReset() })
const sent = method => churchApi.mock.calls.filter(([, init]) => init?.method === method).map(([path, init]) => [path, init.body])
const open = (path, route, Page) => render(<MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={<Page />} /></Routes></MemoryRouter>)

describe('teams from ages', () => {
  it('makes one for each age group and gender, up to the oldest', () => {
    expect(suggestTeams({ from: 6, to: 10, years: 3, genders: ['Boy', 'Girl'], size: 8 }).map(team => team.name)).toEqual(['Boys 6–8', 'Girls 6–8', 'Boys 9–10', 'Girls 9–10'])
    expect(suggestTeams({ from: 6, to: 6, years: 3 })[0]).toEqual({ id: null, name: 'Ages 6', gender: null, ageFrom: 6, ageTo: 6, size: null, leaders: [] })
    expect(teamTakes({ gender: null, ageFrom: null, ageTo: null })).toBe('Anyone')
    expect(teamTakes({ gender: 'Boy', ageFrom: 9, ageTo: null })).toBe('Boy, ages 9+')
  })
  it('adds up what is paid and owed by those coming', () => {
    const row = (amountDueCents, extra = {}) => ({ status: 'confirmed', amountDueCents, paid: false, paidOnline: false, ...extra })
    expect(paymentTotals([row(100, { paid: true, paidOnline: true }), row(200, { paid: true }), row(400), row(800, { status: 'cancelled' }), row(null)])).toEqual({ online: 100, other: 200, owed: 400 })
    expect(paymentTotals([row(null)])).toBeNull()
  })
})

describe('organizers', () => {
  const path = 'community/manage/events/7/teams'
  it('see who is not in a team and why, and place them by hand', async () => {
    replies[`GET ${path}`] = teamsView()
    replies[`POST ${path}/place`] = () => ({ ...teamsView(), waiting: [], teams: [{ ...teamsView().teams[0], members: [person(11, 'Mark', 7), person(12, 'Artem', 13, { byHand: true })] }] })
    open('/events/7/teams', '/events/:id/teams', TeamsPage)
    expect(await screen.findByText(/No team takes them/)).toBeInTheDocument()
    expect(screen.getByText(/Asked to be with Leo/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Artem’s team'), { target: { value: '1' } })
    expect(await screen.findByText(/Placed by hand/)).toBeInTheDocument()
    expect(sent('POST')).toEqual([[`${path}/place`, { registration: 12, person: 0, team: 1 }]])
  })
  it('choose leaders and what those see', async () => {
    replies[`GET ${path}`] = teamsView()
    replies[`PUT ${path}`] = () => teamsView()
    open('/events/7/teams', '/events/:id/teams', TeamsPage)
    fireEvent.click(await screen.findByRole('button', { name: 'Edit teams' }))
    fireEvent.change(screen.getByLabelText('Add a leader to Boys 6–8'), { target: { value: '5' } })
    // What is always shown is not offered as a choice.
    expect(screen.queryByLabelText('Pickup')).not.toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('Medications'))
    fireEvent.click(screen.getByRole('button', { name: 'Save teams' }))
    await screen.findByRole('button', { name: 'Edit teams' })
    const [[, body]] = sent('PUT')
    expect(body.teams).toEqual([{ id: 1, name: 'Boys 6–8', gender: 'Boy', ageFrom: 6, ageTo: 8, size: 8, leaders: [4, 5] }])
    expect(body.settings.leadersSee).toEqual(['@phone', 'meds'])
  })
  it('make a first set of teams from the ages of those who signed up', async () => {
    replies[`GET ${path}`] = { ...teamsView(), teams: [], waiting: [] }
    replies[`PUT ${path}`] = () => teamsView()
    open('/events/7/teams', '/events/:id/teams', TeamsPage)
    fireEvent.click(await screen.findByRole('button', { name: 'Set up teams' }))
    fireEvent.click(screen.getByRole('button', { name: 'Make teams' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save teams' }))
    await waitFor(() => expect(sent('PUT')).toHaveLength(1))
    expect(sent('PUT')[0][1].teams.map(team => team.name)).toEqual(['Boys 7–9', 'Girls 7–9'])
  })
  it('get no links to pages an older church server does not have', async () => {
    replies['GET community/manage/events/7/registrations'] = { event, currency: 'USD', capacity: null, form: null, signups: [] }
    open('/events/7/sign-ups', '/events/:id/sign-ups', SignupsPage)
    expect(await screen.findByText('No one has signed up yet.')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Teams' })).not.toBeInTheDocument()
  })
})

it('a team’s leader sees their people as the server sends them', async () => {
  replies['GET community/events/7/my-teams'] = { event, preview: false, teams: [{ id: 1, name: 'Boys 6–8', gender: 'Boy', ageFrom: 6, ageTo: 8, leaders: ['Boris'], members: [
    { registration: 11, person: 0, name: 'Mark', age: 7, gender: 'Boy', details: [{ id: 'meds', label: 'Medications', value: 'Inhaler' }], contact: { name: 'Olga', phone: '206-555-0100', email: null } }] }] }
  open('/events/7/my-team', '/events/:id/my-team', MyTeamPage)
  expect(await screen.findByText('Inhaler')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: '206-555-0100' })).toHaveAttribute('href', 'tel:206-555-0100')
  expect(screen.queryByText('Email')).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Sign-ups' })).not.toBeInTheDocument()
})

it('check-in: someone arrives, and leaves only with a name written down', async () => {
  const path = 'community/events/7/check-in'
  const mark = { inAt: '2027-07-31T16:00:00.000Z', inBy: 'Boris', outAt: null, outBy: null, pickedUpBy: null }
  replies[`GET ${path}`] = { event, day: '2027-07-31', days: ['2027-07-31', '2027-08-01'], all: false, asksPickup: true,
    people: [{ registration: 11, person: 0, name: 'Mark', age: 7, team: 'Boys 6–8', parent: { name: 'Olga', phone: null }, pickup: 'Olga, Grandma', mark: null }] }
  replies[`POST ${path}`] = body => ({ mark: body.action === 'in' ? mark : body.action === 'out' ? { ...mark, outAt: '2027-07-31T22:00:00.000Z', pickedUpBy: body.pickedUpBy } : null })
  open('/events/7/check-in', '/events/:id/check-in', CheckInPage)
  fireEvent.click(await screen.findByRole('button', { name: 'Check in Mark' }))
  expect(await screen.findByText(/Here since/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Pick up Mark' }))
  expect(screen.getByText('Olga, Grandma')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Picked up' })).toBeDisabled()
  fireEvent.change(screen.getByLabelText(/Who is picking/), { target: { value: 'Grandma' } })
  fireEvent.click(screen.getByRole('button', { name: 'Picked up' }))
  expect(await screen.findByText(/Picked up by Grandma/)).toBeInTheDocument()
  expect(sent('POST').map(([, body]) => body)).toEqual([{ registration: 11, person: 0, day: '2027-07-31', action: 'in' }, { registration: 11, person: 0, day: '2027-07-31', action: 'out', pickedUpBy: 'Grandma' }])
})

it('check-in where people stay overnight: here until picked up, and an earlier day is not undone by accident', async () => {
  const path = 'community/events/7/check-in', mark = { day: '2027-07-31', inAt: '2027-07-31T16:00:00.000Z', inBy: 'Boris', outAt: null, outBy: null, pickedUpBy: null, outDay: null, leftOn: null }
  const people = (...marks) => ['Mark', 'Peter'].map((name, index) => ({ registration: 11 + index, person: 0, name, age: 7, team: null, parent: { name: 'Olga', phone: null }, pickup: null, mark: marks[index] }))
  replies[`GET ${path}`] = { event, day: '2027-08-02', days: ['2027-07-31', '2027-08-01', '2027-08-02'], stays: true, canBuild: true, all: true, asksPickup: false, people: people(mark, null) }
  replies[`GET ${path}?day=2027-07-31`] = { ...replies[`GET ${path}`], day: '2027-07-31', people: people({ ...mark, leftOn: '2027-08-02' }, null) }
  open('/events/7/check-in', '/events/:id/check-in', CheckInPage)
  expect(await screen.findByText(/^Here since .*31/)).toBeInTheDocument(); expect(screen.getByText('1 here · 1 not here')).toBeInTheDocument()
  expect(screen.getByText(/stay checked in until they are picked up/)).toBeInTheDocument(); expect(screen.getByRole('link', { name: 'Change' })).toHaveAttribute('href', '/events/7/form/settings')
  expect(screen.queryByRole('button', { name: 'Undo for Mark' })).toBeNull()
  let go
  churchApi.mockImplementationOnce(() => new Promise(done => { go = () => done({ mark: { ...mark, outAt: '2027-08-02T19:00:00.000Z', outDay: '2027-08-02' } }) }))
  fireEvent.click(screen.getByRole('button', { name: 'Pick up Mark' }))
  expect(screen.getByText(/^Picked up at/)).toBeInTheDocument(); expect(screen.getByRole('button', { name: 'Undo for Mark' }).parentElement).toHaveClass('is-settling')
  expect(sent('POST').at(-1)[1]).toEqual({ registration: 11, person: 0, day: '2027-08-02', action: 'out' }); go()
  fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2027-07-31' } })
  expect(screen.getByLabelText('Day')).toHaveValue('2027-07-31'); expect(screen.queryByText('Mark')).toBeNull()
  expect(await screen.findByText(/^Here since .*, picked up .*2/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Pick up Mark' })).toBeNull(); expect(screen.queryByRole('button', { name: 'Undo for Mark' })).toBeNull()
})

it('a refresh waits for a move on its way, so it does not bring back the list from before', async () => {
  const path = 'community/manage/events/7/teams', moving = teamsView()
  replies[`GET ${path}`] = teamsView(); open('/events/7/teams', '/events/:id/teams', TeamsPage)
  const choice = await screen.findByLabelText('Artem’s team'), gets = () => churchApi.mock.calls.filter(([, init]) => !init?.method).length, before = gets()
  let go; churchApi.mockImplementationOnce(() => new Promise(done => { go = () => { replies[`GET ${path}`] = moved(moving, moving.waiting[0], 1); done(replies[`GET ${path}`]) } }))
  fireEvent.change(choice, { target: { value: '1' } })
  const refreshed = pullRefresh(); await new Promise(done => setTimeout(done, 10)); expect(gets()).toBe(before)
  expect(screen.getByLabelText('Artem’s team')).toHaveValue('1')
  go(); await refreshed; expect(gets()).toBe(before + 1); expect(screen.getByLabelText('Artem’s team')).toHaveValue('1')
})

it('a move between teams shows at once', () => {
  const data = teamsView(), artem = data.waiting[0], there = moved(data, artem, 1)
  expect([there.waiting, there.teams[0].members.map(item => item.name), there.teams[0].members[1].byHand]).toEqual([[], ['Mark', 'Artem'], true])
  expect(moved(there, there.teams[0].members[1], 'none').waiting[0].reason).toBe('Left out by hand')
  expect(moved(data, artem, 'auto').waiting[0]).toMatchObject({ name: 'Artem', placing: true })
})

it('a message goes out only after confirming who gets it', async () => {
  const path = 'community/events/7/messages'
  const view = { event, all: true, emailEnabled: true, replyTo: 'alex@example.invalid', messages: [],
    audiences: [{ kind: 'all', team: null, name: 'Everyone signed up', families: 14, madeUp: 0 }, { kind: 'team', team: 1, name: 'Boys 6–8', families: 4, madeUp: 1 }] }
  replies[`GET ${path}`] = view
  replies[`POST ${path}`] = body => ({ ...view, messages: [{ id: 1, to: 'Boys 6–8', subject: body.subject, body: body.body, from: 'Alex', total: 4, sent: 3, failed: 1, finished: true, createdAt: '2026-12-27T10:00:00Z' }] })
  open('/events/7/messages', '/events/:id/messages', MessagesPage)
  fireEvent.change(await screen.findByLabelText('To'), { target: { value: 'team:1' } })
  expect(screen.getByText(/1 of these are made-up addresses/)).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'What to pack' } })
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'A hat.' } })
  window.confirm.mockReturnValueOnce(false)
  fireEvent.click(screen.getByRole('button', { name: 'Send to 4 families' }))
  expect(sent('POST')).toEqual([])
  fireEvent.click(screen.getByRole('button', { name: 'Send to 4 families' }))
  expect(await screen.findByText(/Sent to 3 of 4 families; 1 could not be sent/)).toBeInTheDocument()
  expect(window.confirm).toHaveBeenLastCalledWith('Email 4 families (Boys 6–8)?')
  expect(sent('POST')).toEqual([[path, { kind: 'team', team: 1, subject: 'What to pack', body: 'A hat.' }]])
})
