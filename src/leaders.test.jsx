import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

vi.mock('./lib/church.js', () => ({ churchApi: vi.fn(), currentChurch: () => ({ origin: 'https://church.test' }), currentSession: () => ({}), useChurch: () => ({ session: {}, refreshChurch: () => {} }) }))
const { churchApi } = await import('./lib/church.js')
const { default: LeadersPage } = await import('./pages/LeadersPage.jsx')
const { default: EventEditPage } = await import('./pages/EventEditPage.jsx')

const manage = 'community/manage/events/7'
const event = { id: 7, title: 'Kids Camp', timeZone: 'America/Los_Angeles', recurrence: 'none', starts: '2027-07-05T09:00', allDay: false, location: '', address: '', description: '', visibility: 'public' }
const PEOPLE = [{ id: 4, name: 'Boris' }, { id: 5, name: 'Galina' }, { id: 6, name: 'Hana' }]
const view = (extra = {}) => ({ event, form: { enabled: true, questions: [], tools: ['teams', 'check-in'] }, builds: true, zeffy: false, pages: ['sign-ups', 'teams', 'check-in'],
  can: { edit: true, signups: true, organizers: true, role: 'organizer' }, organizers: [{ id: 4, name: 'Boris', role: 'organizer' }], ...extra })
const team = (id, name, leaders = []) => ({ id, name, gender: null, ageFrom: 6, ageTo: 8, size: null, leaders, members: [{ registration: 1, person: 0, name: 'Mark' }] })

let church
beforeEach(() => {
  // A small church server that keeps what is saved.
  church = { view: view(), teams: { settings: { siblingsTogether: true }, teams: [team(1, 'Bears', [PEOPLE[1]]), team(2, 'Foxes')] } }
  churchApi.mockImplementation(async (path, { method = 'GET', body } = {}) => {
    if (path === 'community/manage/people') return { people: PEOPLE }
    if (path === `${manage}/teams`) {
      if (method === 'PUT') church.teams = { settings: body.settings, teams: body.teams.map(item => ({ ...item, leaders: item.leaders.map(id => PEOPLE.find(person => person.id === id)), members: [] })) }
      return structuredClone(church.teams)
    }
    if (path === manage) {
      if (method === 'PATCH' && body.organizers) church.view = { ...church.view, organizers: body.organizers.map(row => ({ ...PEOPLE.find(person => person.id === row.person), role: row.role })) }
      return structuredClone(church.view)
    }
    throw new Error(`Unexpected ${method} ${path}`)
  })
  window.confirm = vi.fn(() => true); window.scrollTo = vi.fn()
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); churchApi.mockReset() })
const sent = method => churchApi.mock.calls.filter(([, init]) => init?.method === method).map(([path, init]) => [path, init.body])
const open = (path = '/events/7/leaders') => render(<MemoryRouter initialEntries={[path]}><Routes>
  <Route path="/events/:id/leaders" element={<LeadersPage />} /><Route path="/events/:id/edit" element={<EventEditPage />} /></Routes></MemoryRouter>)

describe('the Leaders page', () => {
  it('adds, changes and removes organizers, each saved at once', async () => {
    open()
    fireEvent.change(await screen.findByLabelText('Add an organizer'), { target: { value: '6' } })
    fireEvent.change(await screen.findByLabelText('What Hana can do'), { target: { value: 'signups' } })
    await waitFor(() => expect(screen.getByLabelText('What Hana can do')).toHaveValue('signups'))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Remove Boris' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Remove Boris' }))
    await waitFor(() => expect(screen.queryByText('Boris', { selector: 'span' })).toBeNull())
    expect(sent('PATCH').map(([, body]) => body.organizers)).toEqual([
      [{ person: 4, role: 'organizer' }, { person: 6, role: 'organizer' }], [{ person: 4, role: 'organizer' }, { person: 6, role: 'signups' }], [{ person: 6, role: 'signups' }]])
  })
  it('chooses a team’s leaders and leaves the rest of the teams alone', async () => {
    open()
    const foxes = await screen.findByRole('region', { name: 'Foxes' })
    expect(foxes.textContent).toContain('No leader yet')
    // Meanwhile someone else gave Bears another leader.
    church.teams.teams[0].leaders.push(PEOPLE[2])
    fireEvent.change(within(foxes).getByLabelText('Add a leader to Foxes'), { target: { value: '4' } })
    await screen.findByRole('button', { name: 'Remove Boris as a leader of Foxes' })
    expect(sent('PUT')).toEqual([[`${manage}/teams`, { settings: { siblingsTogether: true }, teams: [
      { id: 1, name: 'Bears', gender: null, ageFrom: 6, ageTo: 8, size: null, leaders: [5, 6] }, { id: 2, name: 'Foxes', gender: null, ageFrom: 6, ageTo: 8, size: null, leaders: [4] }] }]])
    expect(screen.getByText(/check them in and out/).textContent).not.toContain('write to')
  })
  it('shows each choice before the church answers, and quick ones all arrive', async () => {
    const answer = churchApi.getMockImplementation(), waiting = []
    open()
    const foxes = await screen.findByRole('region', { name: 'Foxes' }), add = () => within(foxes).getByLabelText('Add a leader to Foxes')
    churchApi.mockImplementation(async (...asked) => { await new Promise(go => waiting.push(go)); return answer(...asked) })
    fireEvent.change(add(), { target: { value: '4' } }); fireEvent.change(add(), { target: { value: '6' } })
    expect(within(foxes).getByRole('button', { name: 'Remove Boris as a leader of Foxes' })).toBeEnabled()
    expect(within(foxes).getByRole('button', { name: 'Remove Hana as a leader of Foxes' })).toBeEnabled()
    expect(sent('PUT')).toEqual([])
    const timer = setInterval(() => waiting.shift()?.(), 1)
    await screen.findByText('· Saved'); clearInterval(timer)
    expect(church.teams.teams[1].leaders.map(person => person.name)).toEqual(['Boris', 'Hana'])
  })
  it('undoes a choice the church refuses', async () => {
    open()
    const foxes = await screen.findByRole('region', { name: 'Foxes' })
    churchApi.mockRejectedValueOnce(new Error('Only organizers can do that.'))
    fireEvent.change(within(foxes).getByLabelText('Add a leader to Foxes'), { target: { value: '4' } })
    expect(within(foxes).getByText('Boris')).toBeInTheDocument()
    await waitFor(() => expect(within(foxes).queryByText('Boris', { selector: 'span' })).toBeNull())
  })
  it('says what is missing before a team can have leaders', async () => {
    church.view = view({ form: null, pages: [] }); open()
    expect(await screen.findByRole('link', { name: 'Add a sign-up form' })).toHaveAttribute('href', '/events/7/form'); cleanup()
    church.view = view({ pages: ['sign-ups'] }); open()
    expect(await screen.findByRole('link', { name: 'Turn on Teams in Form settings' })).toHaveAttribute('href', '/events/7/form/settings'); cleanup()
    church.view = view(); church.teams.teams = []; open()
    expect(await screen.findByRole('link', { name: 'Set up teams' })).toHaveAttribute('href', '/events/7/teams')
  })
  it('only shows the organizers to someone who may not choose them', async () => {
    church.view = view({ can: { edit: true, signups: false, organizers: false, role: null } }); open()
    expect(await screen.findByText('Boris')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull(); expect(screen.queryByText('Team leaders')).toBeNull()
    expect(churchApi.mock.calls.map(([path]) => path)).toEqual([manage])
  })
  it('is reached from Edit event, which saves first', async () => {
    open('/events/7/edit')
    expect(await screen.findByText(/Organized by Boris\./)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Summer Camp' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save, then choose leaders' }))
    expect(await screen.findByRole('heading', { name: 'Leaders' })).toBeInTheDocument()
    expect(sent('PATCH')[0][1].title).toBe('Summer Camp'); expect(sent('PATCH')[0][1]).not.toHaveProperty('organizers')
  })
})
