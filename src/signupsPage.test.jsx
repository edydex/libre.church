import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

vi.mock('./lib/church.js', () => ({ churchApi: vi.fn() }))
const { churchApi } = await import('./lib/church.js')
const { default: SignupsPage, signupSummary } = await import('./pages/SignupsPage.jsx')
const { amountDue, questionsFor } = await import('./pages/SignupEdit.jsx')
const { exportFields } = await import('./lib/signupExport.js')

const ours = 'I regularly attend', guest = 'No, I’m visiting'
const form = { maxPartySize: 10, price: null, sections: [{ id: 'about', kind: 'about', title: '' }, { id: 'people', kind: 'people', title: '' },
  { id: 'pay', kind: 'payment', title: '', showIf: { question: 'church', answers: [ours] } }],
questions: [{ id: 'church', label: 'Are you from our church?', type: 'choice', required: true, options: [ours, guest], section: 'about' },
  { id: 'name', label: 'Full name', type: 'text', required: true, options: [], section: 'people', perPerson: true },
  { id: 'how', label: 'It is $25. How will you pay?', type: 'choice', required: true, options: ['Cash', 'App'], section: 'pay' }] }
const row = (id, name, church, extra = {}) => ({ id, status: 'confirmed', name, email: null, phone: null, partySize: 1, amountDueCents: null, toPay: church === ours,
  paid: false, paidNote: '', createdAt: '2026-12-10T18:00:00Z', fromZeffy: false, paidOnline: false,
  answers: [{ label: 'Are you from our church?', value: church }], people: [[{ label: 'Full name', value: name }]], entry: { answers: { church }, people: [{ name }] }, ...extra })

let server
beforeEach(() => {
  server = { event: { id: 15, title: 'Retreat' }, currency: 'USD', capacity: null, form, signups: [row(1, 'Mark', guest), row(2, 'Lena Park', ours), row(3, 'Guest Family', guest)] }
  churchApi.mockImplementation(async (path, { method = 'GET', body } = {}) => {
    if (method === 'GET') return structuredClone(server)
    const item = server.signups.find(entry => String(entry.id) === path.split('/').at(-1))
    if (path.startsWith('community/manage/registrations/')) {
      Object.assign(item, body)
      return { signup: { id: item.id, status: item.status, paid: item.paid, paidNote: item.paidNote } }
    }
    if (body.name === 'Bad') throw Object.assign(new Error('Enter a valid email address.'), { field: 'email' })
    Object.assign(item, { name: body.name, toPay: body.answers.church === ours, entry: { answers: body.answers, people: body.people } })
    return { registration: {} }
  })
})
afterEach(() => { cleanup(); vi.clearAllMocks() })

const open = async name => {
  render(<MemoryRouter initialEntries={['/events/15/sign-ups']}><Routes><Route path="/events/:id/sign-ups" element={<SignupsPage />} /></Routes></MemoryRouter>)
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${name}`) }))
  return screen.getByRole('button', { name: new RegExp(`^${name}`) }).closest('li')
}
const actions = item => {
  fireEvent.click(within(item).getByRole('button', { name: 'Sign-up actions' }))
  return within(item).getAllByRole('menuitem').map(button => button.textContent)
}
const sent = () => churchApi.mock.calls.filter(([, init]) => init?.method === 'PATCH').map(([path, init]) => [path, init.body])

describe('marking who paid', () => {
  it('offers it to someone asked to pay even with no price set, and can take it back', async () => {
    const item = await open('Lena Park')
    expect(screen.getByText('3 people coming · 1 sign-up not marked paid')).toBeInTheDocument()
    expect(within(item).getByText('Not paid')).toBeInTheDocument()
    fireEvent.click(within(item).getByRole('button', { name: 'Mark as paid' }))
    expect(await within(item).findByText('Paid')).toBeInTheDocument()
    expect(within(item).queryByRole('button', { name: 'Mark as paid' })).not.toBeInTheDocument()
    expect(screen.getByText('3 people coming')).toBeInTheDocument()
    expect(actions(item)).toEqual(['Edit sign-up', 'Mark as not paid', 'Move to waitlist', 'Cancel sign-up'])
    fireEvent.click(within(item).getByRole('menuitem', { name: 'Mark as not paid' }))
    expect(await within(item).findByRole('button', { name: 'Mark as paid' })).toBeInTheDocument()
    expect(sent()).toEqual([['community/manage/registrations/2', { paid: true }], ['community/manage/registrations/2', { paid: false }]])
  })
  it('shows at once, also right after a note was typed, and both are saved', async () => {
    const item = await open('Lena Park'), note = within(item).getByLabelText('Payment note')
    const answer = churchApi.getMockImplementation(); let go; const held = new Promise(done => { go = done })
    churchApi.mockImplementation(async (...asked) => { await held; return answer(...asked) })
    fireEvent.change(note, { target: { value: 'Cash' } }); fireEvent.blur(note)
    fireEvent.click(within(item).getByRole('button', { name: 'Mark as paid' }))
    expect(within(item).getByText('Paid')).toBeInTheDocument()
    expect(sent()).toEqual([['community/manage/registrations/2', { paidNote: 'Cash' }]])
    go(); await waitFor(() => expect(sent()).toEqual([['community/manage/registrations/2', { paidNote: 'Cash' }], ['community/manage/registrations/2', { paid: true }]]))
    await waitFor(() => expect(within(item).getByText('Paid')).toBeInTheDocument()); expect(note).toHaveValue('Cash')
  })
  it('is undone when the church cannot be reached; a note stays typed', async () => {
    const item = await open('Lena Park'), note = within(item).getByLabelText('Payment note')
    churchApi.mockRejectedValueOnce(new TypeError('Failed to fetch')); fireEvent.click(within(item).getByRole('button', { name: 'Mark as paid' }))
    expect(within(item).getByText('Paid')).toBeInTheDocument()
    expect(await within(item).findByRole('button', { name: 'Mark as paid' })).toBeInTheDocument()
    churchApi.mockRejectedValueOnce(new TypeError('Failed to fetch')); fireEvent.change(note, { target: { value: 'Cash' } }); fireEvent.blur(note)
    await new Promise(done => setTimeout(done, 20)); expect(note).toHaveValue('Cash')
  })
  it('does not ask a guest from another church', async () => {
    const item = await open('Guest Family')
    expect(within(item).queryByRole('button', { name: 'Mark as paid' })).not.toBeInTheDocument()
    expect(within(item).queryByText('Not paid')).not.toBeInTheDocument()
    expect(within(item).queryByLabelText('Payment note')).not.toBeInTheDocument()
    expect(actions(item)).toEqual(['Edit sign-up', 'Move to waitlist', 'Cancel sign-up'])
  })
  it('leaves payments made online or in Zeffy alone', async () => {
    server.signups = [row(4, 'Zed', ours, { paid: true, fromZeffy: true })]
    const item = await open('Zed')
    expect(within(item).getByText('From Zeffy. Change its details there.')).toBeInTheDocument()
    expect(actions(item)).toEqual(['Move to waitlist', 'Cancel sign-up'])
  })
  it('still works with a church server that has not been updated', async () => {
    delete server.form
    server.signups = [{ ...row(5, 'Olga', ours, { amountDueCents: 2500 }), toPay: undefined, entry: undefined }]
    const item = await open('Olga')
    expect(within(item).getByText('$25.00 due')).toBeInTheDocument()
    expect(within(item).getByRole('button', { name: 'Mark as paid' })).toBeInTheDocument()
    expect(actions(item)).toEqual(['Move to waitlist', 'Cancel sign-up'])
  })
})

describe('editing a sign-up', () => {
  it('adds a last name and corrects the church, after which they are asked to pay', async () => {
    const item = await open('Mark')
    actions(item)
    fireEvent.click(within(item).getByRole('menuitem', { name: 'Edit sign-up' }))
    expect(within(item).queryByText('It is $25. How will you pay?')).not.toBeInTheDocument()
    fireEvent.change(within(item).getByLabelText('Name'), { target: { value: 'Mark Lee' } })
    fireEvent.change(within(item).getByLabelText('Full name'), { target: { value: 'Mark Lee' } })
    fireEvent.click(within(item).getByLabelText(ours))
    expect(within(item).getByText('It is $25. How will you pay?')).toBeInTheDocument()
    fireEvent.click(within(item).getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('button', { name: /^Mark Lee/ })).toBeInTheDocument()
    expect(await within(item).findByRole('button', { name: 'Mark as paid' })).toBeInTheDocument()
    expect(sent()).toEqual([['community/registrations/1', { name: 'Mark Lee', email: '', phone: '', partySize: 1, answers: { church: ours }, people: [{ name: 'Mark Lee' }] }]])
  })
  it('shows what is wrong beside its field and keeps what was typed; Cancel changes nothing', async () => {
    const item = await open('Mark')
    actions(item)
    fireEvent.click(within(item).getByRole('menuitem', { name: 'Edit sign-up' }))
    fireEvent.change(within(item).getByLabelText('Name'), { target: { value: 'Bad' } })
    fireEvent.click(within(item).getByRole('button', { name: 'Save' }))
    expect((await within(item).findByRole('alert')).closest('label')).toHaveTextContent('Email')
    expect(within(item).getByLabelText('Name')).toHaveValue('Bad')
    fireEvent.click(within(item).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(within(item).queryByLabelText('Name')).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: /^Mark/ })).toBeInTheDocument()
  })
  it('keeps a choice picked before it was reworded, and follows the price for each answer', () => {
    const church = questionsFor(form, { answers: { church: 'Yes' }, people: [] })[0]
    expect(church.options).toEqual([ours, guest, 'Yes'])
    expect(church.required).toBe(false)
    const priced = { ...form, price: { cents: 2500, currency: 'USD', people: [{ cents: 2500 }], byAnswer: null } }
    expect(amountDue(priced, { church: ours }, 2)).toBe(5000)
    expect(amountDue(priced, { church: guest }, 2)).toBe(0)
  })
})

it('the export has a Paid column when the price is only in words', () => {
  const paid = exportFields(server.signups, { by: 'signup', currency: 'USD' }).find(field => field.id === 'paid')
  expect(server.signups.map(item => paid.read(item))).toEqual(['Nothing due', 'Not paid', 'Nothing due'])
  expect(signupSummary([row(1, 'A', ours, { amountDueCents: 2500 })])).toBe('1 person coming · $25.00 not marked paid')
})
