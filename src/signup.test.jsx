import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import RegistrationForm from '../vendor/calendar-ui/RegistrationForm.jsx'

vi.mock('./lib/church.js', () => ({ churchApi: vi.fn(), currentSession: vi.fn() }))
const church = await import('./lib/church.js')
const { signUpApi } = await import('./pages/CalendarPage.jsx')

afterEach(() => { cleanup(); vi.clearAllMocks(); localStorage.clear() })

const form = (patch = {}) => ({
  form: { questions: [], phone: 'off', maxPartySize: 6, hasPaymentOptions: false, waitlist: false,
    price: { cents: 10000, amount: '$100.00', currency: 'USD', people: [
      { cents: 10000, amount: '$100.00' }, { cents: 8000, amount: '$80.00' }, { cents: 5000, amount: '$50.00' }, { cents: 0, amount: '$0.00' }] },
    ...patch },
  availability: { state: 'open', spotsLeft: null }, emailEnabled: true, prefill: { name: 'Anna Member', email: 'anna@example.invalid' },
})

describe('event sign-up in the app', () => {
  it('shows family prices, fills in the member, and totals the family before sending', async () => {
    const calls = []
    const api = vi.fn(async (path, init = {}) => {
      calls.push([path, init.method || 'GET', init.body])
      if (!init.method) return { ok: true, status: 200, data: form() }
      return { ok: true, status: 201, data: { status: 'confirmed', reference: 'R-12', name: 'Anna Member', partySize: 3, emailSent: true,
        payment: { amountCents: 23000, amount: '$230.00', currency: 'USD', reference: 'R-12', breakdown: '$100.00 + $80.00 + $50.00',
          instructions: 'Pay at the church office.', options: [], online: false, checkoutUrl: null },
        confirmationMessage: '', manageUrl: 'https://church.example/registrations/manage#token' } }
    })
    render(<RegistrationForm eventId={7} api={api} />)
    expect(await screen.findByText('Price: $100.00 for the first person, $80.00 for the 2nd, $50.00 for the 3rd, free from the 4th on.')).toBeInTheDocument()
    expect(screen.getByLabelText('Your name')).toHaveValue('Anna Member')
    expect(screen.getByLabelText('Email')).toHaveValue('anna@example.invalid')
    fireEvent.change(screen.getByLabelText(/How many people are you signing up/), { target: { value: '3' } })
    expect(screen.getByText('Total for 3 people: $230.00')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/How many people are you signing up/), { target: { value: '5' } })
    expect(screen.getByText('Total for 5 people: $230.00')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/How many people are you signing up/), { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }))
    expect(await screen.findByText('You are signed up!')).toBeInTheDocument()
    expect(screen.getByText('($100.00 + $80.00 + $50.00)')).toBeInTheDocument()
    expect(screen.getByText('Pay at the church office.')).toBeInTheDocument()
    expect(screen.queryByText(/payment note/)).not.toBeInTheDocument()
    expect(calls).toEqual([
      ['community/calendar/events/7/registration', 'GET', undefined],
      ['community/calendar/events/7/registration', 'POST', expect.objectContaining({ name: 'Anna Member', email: 'anna@example.invalid', partySize: 3 })],
    ])
  })

  it('asks the per-person questions once for each person, with each person’s price, and sends them in order', async () => {
    let sent = null
    const questions = [
      { id: 'child', label: 'Child’s name', type: 'text', required: true, options: [], help: '', perPerson: true },
      { id: 'gender', label: 'Gender', type: 'choice', required: true, options: ['Boy', 'Girl'], help: '', perPerson: true },
    ]
    const api = vi.fn(async (path, init = {}) => {
      if (!init.method) return { ok: true, status: 200, data: form({ questions }) }
      sent = init.body
      return { ok: false, status: 400, data: { error: 'Person 2: Please answer “Gender”.', field: 'people.1.gender' } }
    })
    render(<RegistrationForm eventId={7} api={api} />)
    await screen.findByText(/Price: \$100\.00 for the first person/)
    expect(screen.getByText('Person 1 · $100.00')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(/How many people are you signing up/), { target: { value: '2' } })
    expect(screen.getByText('Person 2 · $80.00')).toBeInTheDocument()
    const names = screen.getAllByLabelText(/Child’s name/)
    fireEvent.change(names[0], { target: { value: 'Mark' } })
    fireEvent.change(names[1], { target: { value: 'Lena' } })
    fireEvent.click(screen.getAllByLabelText('Boy')[0])
    // The browser would stop at the empty required choice; send anyway to see the server's answer placed.
    fireEvent.submit(screen.getByRole('button', { name: 'Sign up' }).closest('form'))
    expect(await screen.findByText('Person 2: Please answer “Gender”.')).toBeInTheDocument()
    expect(sent.people).toEqual([{ child: 'Mark', gender: 'Boy' }, { child: 'Lena' }])
  })

  it('shows a follow-up question only after its answer, for the sign-up and for each person', async () => {
    let sent = null
    const questions = [
      { id: 'lodging', label: 'Need lodging?', type: 'choice', required: true, options: ['Yes', 'No'], help: '' },
      { id: 'roommate', label: 'Who would you like to share a room with?', type: 'text', required: false, options: [], help: '', showIf: { question: 'lodging', answer: 'Yes' } },
      { id: 'allergy', label: 'Any allergies?', type: 'checkbox', required: false, options: [], help: '', perPerson: true },
      { id: 'which', label: 'Which ones?', type: 'text', required: false, options: [], help: '', perPerson: true, showIf: { question: 'allergy', answer: true } },
    ]
    const api = vi.fn(async (path, init = {}) => {
      if (!init.method) return { ok: true, status: 200, data: form({ questions, price: null }) }
      sent = init.body
      return { ok: false, status: 400, data: { error: 'stop' } }
    })
    render(<RegistrationForm eventId={7} api={api} />)
    await screen.findByText(/Need lodging\?/)
    expect(screen.queryByLabelText(/share a room/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('Yes'))
    expect(screen.getByLabelText(/share a room/)).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('No'))
    expect(screen.queryByLabelText(/share a room/)).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Which ones?')).not.toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('Any allergies?'))
    fireEvent.change(screen.getByLabelText('Which ones?'), { target: { value: 'Nuts' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Sign up' }).closest('form'))
    await screen.findByText('stop')
    expect(sent.answers).toEqual({ lodging: 'No' })
    expect(sent.people).toEqual([{ allergy: true, which: 'Nuts' }])
  })

  it('fills Person 1’s “Name” from “Your name” until it is changed, but never a child’s name', async () => {
    const questions = [
      { id: 'n', label: 'Name', type: 'text', required: true, options: [], help: '', perPerson: true },
      { id: 'kid', label: 'Child’s name', type: 'text', required: false, options: [], help: '', perPerson: true },
    ]
    const api = vi.fn(async () => ({ ok: true, status: 200, data: { ...form({ questions, price: null }), prefill: null } }))
    render(<RegistrationForm eventId={7} api={api} />)
    const yours = await screen.findByLabelText('Your name')
    fireEvent.change(yours, { target: { value: 'Anna' } })
    const personName = screen.getByLabelText(/^Name/)
    expect(personName).toHaveValue('Anna')
    expect(screen.getByLabelText(/Child’s name/)).toHaveValue('')
    fireEvent.change(yours, { target: { value: 'Anna Sample' } })
    expect(personName).toHaveValue('Anna Sample')
    fireEvent.change(personName, { target: { value: 'Ann' } })
    fireEvent.change(yours, { target: { value: 'Anna S.' } })
    expect(personName).toHaveValue('Ann')
  })

  it('lets a phone set the number of people with one key, or with − and +', async () => {
    const api = vi.fn(async () => ({ ok: true, status: 200, data: form({ maxPartySize: 10 }) }))
    render(<RegistrationForm eventId={7} api={api} />)
    const count = await screen.findByLabelText('How many people are you signing up?')
    expect(count).toHaveValue('1')
    // The keypad appends to the old number when it isn't selected: the new key still wins.
    fireEvent.change(count, { target: { value: '13' } })
    expect(count).toHaveValue('3')
    expect(screen.getByText('Total for 3 people: $230.00')).toBeInTheDocument()
    fireEvent.change(count, { target: { value: '0' } })
    expect(count).toHaveValue('10')
    fireEvent.click(screen.getByRole('button', { name: '+1' }))
    expect(count).toHaveValue('10')
    fireEvent.click(screen.getByRole('button', { name: '−1' }))
    expect(count).toHaveValue('9')
    fireEvent.change(count, { target: { value: '' } })
    fireEvent.blur(count)
    expect(count).toHaveValue('9')
  })

  it('shows the server’s message next to the field it names', async () => {
    const api = vi.fn(async (path, init = {}) => !init.method ? { ok: true, status: 200, data: form({ price: null }) }
      : { ok: false, status: 400, data: { error: 'Enter a valid email address.', field: 'email' } })
    render(<RegistrationForm eventId={7} api={api} />)
    await screen.findByLabelText('Your name')
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }))
    expect(await screen.findByText('Enter a valid email address.')).toBeInTheDocument()
  })

  it('stays out of the way when the event takes no sign-ups', async () => {
    const api = vi.fn(async () => ({ ok: false, status: 404, data: { error: 'This event does not take sign-ups.' } }))
    const { container } = render(<RegistrationForm eventId={7} api={api} />)
    await waitFor(() => expect(api).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })
})

describe('reaching the church for sign-ups', () => {
  it('asks as the signed-in member, and as a visitor once that session has ended', async () => {
    church.currentSession.mockReturnValue({ token: 'session' })
    church.churchApi.mockResolvedValueOnce({ form: 'member' })
    expect(await signUpApi('community/calendar/events/7/registration')).toEqual({ ok: true, status: 200, data: { form: 'member' } })
    expect(church.churchApi).toHaveBeenLastCalledWith('community/calendar/events/7/registration', { method: 'GET', body: undefined, signedIn: true })

    church.churchApi.mockRejectedValueOnce(Object.assign(new Error('Sign in again.'), { status: 401 })).mockResolvedValueOnce({ form: 'public' })
    expect((await signUpApi('community/calendar/events/7/registration')).data).toEqual({ form: 'public' })
    expect(church.churchApi).toHaveBeenLastCalledWith('community/calendar/events/7/registration', { method: 'GET', body: undefined, signedIn: false })
  })

  it('passes the server’s refusals to the form with their field, and never resends a sign-up', async () => {
    church.currentSession.mockReturnValue(null)
    church.churchApi.mockRejectedValueOnce(Object.assign(new Error('Only 1 place is left.'), { status: 409, field: 'partySize' }))
    expect(await signUpApi('community/calendar/events/7/registration', { method: 'POST', body: { partySize: 3 } }))
      .toEqual({ ok: false, status: 409, data: { error: 'Only 1 place is left.', field: 'partySize' } })
    church.churchApi.mockRejectedValueOnce(Object.assign(new Error('Sign in again.'), { status: 401 }))
    expect((await signUpApi('community/calendar/events/7/registration', { method: 'POST', body: {} })).ok).toBe(false)
    expect(church.churchApi).toHaveBeenCalledTimes(2)
    church.churchApi.mockRejectedValueOnce(new Error('Failed to fetch'))
    expect((await signUpApi('community/calendar/events/7/registration')).status).toBe(0)
  })
})
