import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { addChildren, addPriceQuestion, addQuestion, addRuleQuestion, addSection, duplicateQuestion, emptyForm, explicitForm, moveQuestion, presetQuestions, removeSection, setAnswerNames, setQuestionType,
  setSectionText, sectionText, updateQuestion } from '../vendor/calendar-ui/formEditing.js'

vi.mock('./lib/church.js', () => ({ churchApi: vi.fn(), currentChurch: () => ({ origin: 'https://church.test' }) }))
const { churchApi } = await import('./lib/church.js')
const { default: FormPage } = await import('./pages/form/FormPage.jsx')
const { default: EventEditPage } = await import('./pages/EventEditPage.jsx')
const { default: SignupsPage } = await import('./pages/SignupsPage.jsx')

const event = { id: 7, title: 'Picnic', timeZone: 'America/Los_Angeles', recurrence: 'none', starts: '2027-06-05T12:00', allDay: false, location: '', address: '', description: '', visibility: 'public' }
const manage = 'community/manage/events/7'
const view = (form, extra = {}) => ({ event, form, builds: true, zeffy: false, onlinePayments: null, pages: form?.enabled ? ['sign-ups', ...form.tools] : [], can: { edit: true, signups: true, organizers: false }, organizers: [], ...extra })

let replies
beforeEach(() => {
  sessionStorage.clear(); replies = {}
  churchApi.mockImplementation(async (path, { method = 'GET', body } = {}) => {
    const reply = replies[`${method} ${path}`]
    if (!reply) throw new Error(`Unexpected ${method} ${path}`)
    return structuredClone(typeof reply === 'function' ? reply(body) : reply)
  })
  window.confirm = vi.fn(() => true); window.scrollTo = vi.fn()
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); churchApi.mockReset() })
const sent = method => churchApi.mock.calls.filter(([, init]) => init?.method === method).map(([path, init]) => [path, init.body])
const open = path => render(<MemoryRouter initialEntries={[path]}><Routes>
  <Route path="/events/:id/form/:tab?" element={<FormPage />} /><Route path="/events/:id/edit" element={<EventEditPage />} /><Route path="/events/new" element={<EventEditPage />} />
  <Route path="/events/:id/sign-ups" element={<SignupsPage />} /><Route path="/events/:id" element={<p>The event page</p>} /></Routes></MemoryRouter>)
const saves = () => { replies[`PATCH ${manage}`] = body => view(body.form) }

describe('form rules', () => {
  const labels = form => form.questions.map(question => question.label)
  it('builds a children’s form in the language it is written in, ready for the other one', () => {
    const form = addChildren(emptyForm('ru'))
    expect(form.sections.map(section => [section.kind, section.title])).toEqual([['about', 'Родитель'], ['people', 'Дети'], ['custom', 'Безопасность и согласие']])
    expect(labels(form)[0]).toBe('Имя и фамилия ребёнка')
    expect(form.questions[0].translations.en.label).toBe('Child’s full name')
    expect(form).toMatchObject({ phone: 'required', tools: [], maxPartySize: 10 })
    expect(form.sections[0].translations.en.title).toBe('Parent')
    expect(addChildren(form)).toBe(form)
    const named = setSectionText(emptyForm(), 'about', 'Mom or dad', 'en', 'About you')
    expect(addChildren(named).sections[0].title).toBe('Mom or dad')
  })
  it('keeps rules and prices pointing at renamed answers, and drops them with the question', () => {
    let form = addSection(addSection(emptyForm(), 'stay'), 'payment')
    form = addPriceQuestion(addRuleQuestion(form, form.sections[2].id, presetQuestions(form)[0]), presetQuestions(form)[1])
    const member = form.questions[0]
    expect(form.sections[2].showIf).toEqual({ question: member.id, answers: ['No'] })
    form = { ...form, priceBy: { ...form.priceBy, prices: [{ answer: 'I regularly attend', priceCents: 500 }] } }
    form = updateQuestion(form, form.priceBy.question, { options: ['One of us', 'Guest'] })
    expect(form.priceBy.prices).toEqual([{ answer: 'One of us', priceCents: 500 }])
    form = updateQuestion(form, member.id, { options: ['Yes', 'Not yet'] })
    expect(form.sections[2].showIf.answers).toEqual(['Not yet'])
    form = removeSection(form, form.sections.at(-1).id)
    expect(form).toMatchObject({ priceBy: null, priceCents: null, paymentMethods: [] })
    // The lodging question moves below the one that depends on it: that rule cannot work, so it goes.
    const stay = form.questions.filter(question => question.section === form.sections[2].id)
    expect(stay[1].showIf).toEqual({ question: stay[0].id, answer: 'Yes' })
    expect(moveQuestion(form, stay[0].id, 1).questions.find(question => question.id === stay[1].id).showIf).toBeNull()
  })
  it('adds, copies and translates questions within the limits', () => {
    const { form, id } = addQuestion(emptyForm(), 'people', { perPerson: true })
    const choice = setQuestionType(form, id, 'choice')
    expect(choice.questions[0]).toMatchObject({ perPerson: true, section: 'people', options: ['Yes', 'No'] })
    const russian = setAnswerNames(choice, choice.questions[0], ['Да', 'Нет'], 'ru')
    expect(russian.questions[0]).toMatchObject({ options: ['Yes', 'No'], translations: { ru: { options: { Yes: 'Да', No: 'Нет' } } } })
    expect(duplicateQuestion(russian, id).form.questions[1].label).toBe('New question (copy)')
    const full = { ...form, questions: Array.from({ length: 30 }, (_, index) => ({ ...form.questions[0], id: `q${index}` })) }
    expect(addQuestion(full, 'about')).toEqual({ form: full, id: null })
    // A section's own name stays empty, so it follows the visitor's language.
    const named = setSectionText(form, 'about', 'About you', 'en', 'About you')
    expect(named.sections[0].title).toBe('')
    expect(sectionText(named, named.sections[0], 'en', 'About you')).toBe('About you')
  })
  it('opens a form saved before sections and tabs could be chosen', () => {
    const old = explicitForm({ enabled: true, maxPartySize: 4, priceCents: 500, questions: [{ id: 'a', label: 'Food', type: 'text', required: false, options: [] }] })
    expect(old.tools).toEqual([])
    expect(old.sections.map(section => section.kind)).toContain('payment')
    expect(old.sections.some(section => section.id === old.questions[0].section)).toBe(true)
  })
})

describe('building a form', () => {
  it('starts from a simple form, adds a question with answers, and saves it', async () => {
    replies[`GET ${manage}`] = view(null); saves()
    open('/events/7/form')
    fireEvent.click(await screen.findByRole('button', { name: /A simple form/ }))
    fireEvent.click(screen.getByRole('button', { name: '+ Add a question' }))
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'What will you bring?' } })
    fireEvent.change(screen.getByLabelText('Kind of answer'), { target: { value: 'choice' } })
    fireEvent.change(screen.getByLabelText('Answer 1'), { target: { value: 'Salad' } })
    fireEvent.change(screen.getByLabelText('Answer 2'), { target: { value: 'Bread' } })
    fireEvent.keyDown(screen.getByLabelText('Answer 2'), { key: 'Enter' })
    fireEvent.change(screen.getByLabelText('Answer 3'), { target: { value: 'Drinks' } })
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.getByText('One choice: Salad, Bread, Drinks')).toBeInTheDocument()
    expect(screen.getByText('Not saved')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Saved')).toBeInTheDocument()
    const [[path, body]] = sent('PATCH')
    expect(path).toBe(manage)
    expect(body.form).toMatchObject({ enabled: true, tools: [], questions: [{ label: 'What will you bring?', type: 'choice', options: ['Salad', 'Bread', 'Drinks'], section: 'about' }] })
  })
  it('starts a children’s event with the parent’s name, email and phone', async () => {
    replies[`GET ${manage}`] = view(null); saves()
    open('/events/7/form')
    fireEvent.click(await screen.findByRole('button', { name: /A children’s event/ }))
    const parent = screen.getByRole('region', { name: 'Parent' })
    for (const label of ['Your name', 'Email']) expect(within(parent).getByText(label).closest('li').textContent).toContain('Required')
    fireEvent.click(within(parent).getByRole('button', { name: /Phone/ }))
    fireEvent.change(within(parent).getByLabelText('Phone number'), { target: { value: 'optional' } })
    fireEvent.click(within(parent).getByRole('button', { name: 'Done' }))
    expect(within(parent).getByRole('button', { name: /Phone/ }).textContent).not.toContain('Required')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Saved')
    const [[, { form }]] = sent('PATCH')
    expect(form.sections[0]).toMatchObject({ kind: 'about', title: 'Parent', translations: { ru: { title: 'Родитель' } } }); expect(form.phone).toBe('optional')
  })
  it('undoes, redoes, and keeps what was not saved when the page is opened again', async () => {
    replies[`GET ${manage}`] = view(emptyForm())
    const first = open('/events/7/form')
    fireEvent.click(await screen.findByRole('button', { name: '+ Add a question' }))
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.queryByLabelText('Question')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }))
    expect(screen.getByLabelText('Question')).toBeInTheDocument()
    first.unmount()
    open('/events/7/form')
    expect(await screen.findByRole('button', { name: /New question/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.queryByRole('button', { name: /New question/ })).not.toBeInTheDocument()
    expect(sessionStorage.length).toBe(0)
  })
  it('turns the event’s extra pages on in Form settings, and sets times in the event’s own time zone', async () => {
    replies[`GET ${manage}`] = view(emptyForm()); saves()
    open('/events/7/form/settings')
    const teams = await screen.findByRole('checkbox', { name: /Teams/ })
    for (const name of [/Teams/, /Check-in/, /Messages/]) expect(screen.getByRole('checkbox', { name })).not.toBeChecked()
    fireEvent.click(screen.getByRole('checkbox', { name: /Messages/ })); fireEvent.click(teams)
    fireEvent.change(screen.getByLabelText('Closes (optional)'), { target: { value: '2027-06-01T21:00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Saved')
    expect(sent('PATCH')[0][1].form).toMatchObject({ tools: ['teams', 'messages'], closesAt: '2027-06-02T04:00:00.000Z' })
  })
  it('says what is wrong and keeps the changes when the church’s server refuses', async () => {
    replies[`GET ${manage}`] = view(emptyForm()); replies[`PATCH ${manage}`] = () => { throw Object.assign(new Error('Question 1 needs a label.'), { status: 400 }) }
    open('/events/7/form')
    fireEvent.click(await screen.findByRole('button', { name: '+ Add a question' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Question 1 needs a label.')
    expect(screen.getByText('Not saved')).toBeInTheDocument()
  })
  it('sets a price, with Stripe saying whether it is connected', async () => {
    replies[`GET ${manage}`] = view(emptyForm()); saves()
    open('/events/7/form')
    fireEvent.click(await screen.findByRole('button', { name: 'Add a section' })); fireEvent.click(screen.getByRole('button', { name: /^Payment/ }))
    fireEvent.change(screen.getByLabelText('Price per person (USD)'), { target: { value: '45' } })
    fireEvent.click(screen.getByLabelText('Lower prices for families signed up together'))
    expect(screen.getByText('$36.00')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Add a way to pay' }))
    fireEvent.change(screen.getByLabelText('Way to pay 1'), { target: { value: 'stripe' } })
    expect(screen.getByText(/Stripe is not connected yet/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save' })); await screen.findByText('Saved')
    expect(sent('PATCH')[0][1].form).toMatchObject({ priceCents: 4500, groupPricing: [80, 50, 0], paymentMethods: [{ kind: 'stripe' }] })
  })
  it('asks whether people stay overnight, only where that makes a difference', async () => {
    const camp = (extra, ends = '2027-06-09') => ({ ...view({ ...emptyForm(), tools: ['check-in'] }), overnight: true, event: { ...event, allDay: true, starts: '2027-06-05', ends }, ...extra })
    replies[`GET ${manage}`] = camp({}, '2027-06-05'); open('/events/7/form/settings')
    expect(await screen.findByRole('checkbox', { name: /Check-in/ })).toBeChecked(); expect(screen.queryByLabelText(/At the end of each day/)).toBeNull(); cleanup()
    replies[`GET ${manage}`] = camp({ overnight: undefined }); open('/events/7/form/settings')
    await screen.findByRole('checkbox', { name: /Check-in/ }); expect(screen.queryByLabelText(/At the end of each day/)).toBeNull(); cleanup()
    replies[`GET ${manage}`] = camp({}); saves(); open('/events/7/form/settings')
    fireEvent.change(await screen.findByLabelText(/At the end of each day/), { target: { value: 'stay' } })
    expect(screen.getByText('Once checked in, people stay checked in until they are picked up.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(sent('PATCH')[0][1].form.checkIn).toBe('stay'))
  })
  it('sets prices and ways to pay on the Form settings page itself', async () => {
    replies[`GET ${manage}`] = view(emptyForm()); saves()
    open('/events/7/form/settings')
    fireEvent.click(await screen.findByRole('button', { name: 'Set a price' }))
    fireEvent.change(screen.getByLabelText('Price per person (USD)'), { target: { value: '150' } })
    fireEvent.click(screen.getByLabelText('Lower prices for families signed up together'))
    fireEvent.change(screen.getByLabelText('Percent of the price for person 3'), { target: { value: '60' } })
    fireEvent.click(screen.getByRole('button', { name: 'Remove the last' }))
    // In the other language only what people read changes; the prices stay in reach.
    fireEvent.click(screen.getByRole('radio', { name: 'Русский' }))
    fireEvent.change(screen.getByLabelText('How to pay, in your words (optional)'), { target: { value: 'Наличными в воскресенье' } })
    expect(screen.getByLabelText('Price per person (USD)')).toHaveValue(150)
    fireEvent.click(screen.getByRole('button', { name: 'Save' })); await screen.findByText('Saved')
    expect(sent('PATCH')[0][1].form).toMatchObject({ priceCents: 15000, groupPricing: [80, 60], translations: { ru: { paymentInstructions: 'Наличными в воскресенье' } } })
    fireEvent.click(screen.getByRole('link', { name: 'Questions' }))
    expect(screen.getByText(/\$150\.00 for the first person, \$120\.00 for the 2nd, \$90\.00 for the 3rd and each one after\./)).toBeInTheDocument()
  })
  it('chooses the page theme, and shows the event page on it in Preview before saving', async () => {
    replies[`GET ${manage}`] = view(emptyForm()); saves()
    replies['GET community/calendar/events/7'] = { event: { ...event, id: '7', startsAt: '2027-06-05T19:00:00.000Z', theme: null, themeImage: null } }
    replies['POST community/manage/form-preview'] = { form: { language: 'en', sections: [{ id: 'about', kind: 'about', title: '', showIf: null }], questions: [], phone: 'off', maxPartySize: 1, price: null, hasPaymentOptions: false, waitlist: false },
      availability: { state: 'open', spotsLeft: null, opensAt: null, closesAt: null }, leadersSee: null, prefill: null }
    const { container } = open('/events/7/form/settings')
    expect(await screen.findByRole('radio', { name: 'None' })).toBeChecked()
    fireEvent.click(screen.getByRole('radio', { name: 'Winter' }))
    fireEvent.click(screen.getByRole('link', { name: 'Preview' }))
    expect(await screen.findByRole('heading', { name: 'Picnic', level: 1 })).toBeInTheDocument()
    expect(container.querySelector('.church-event--winter .church-event__theme').style.backgroundImage).toContain('https://church.test/covers/winter.svg')
    // The theme is not part of the form: the server gets it as the event's own.
    expect(sent('POST')[0][1].form).not.toHaveProperty('coverPreset')
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(container.querySelector('.church-event__theme')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' })); await waitFor(() => expect(sent('PATCH')).toHaveLength(1))
    expect(sent('PATCH')[0][1]).toMatchObject({ coverPreset: 'winter' })
    expect(sent('PATCH')[0][1].form).not.toHaveProperty('coverPreset')
  })
  it('leaves the theme alone when only the form changed', async () => {
    replies[`GET ${manage}`] = { ...view(emptyForm()), event: { ...event, coverPreset: 'night' } }; saves()
    open('/events/7/form/settings')
    fireEvent.click(await screen.findByRole('radio', { name: 'Autumn' })); fireEvent.click(screen.getByRole('radio', { name: 'Night lights' }))
    expect(screen.queryByText('Not saved')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: /Teams/ })); fireEvent.click(screen.getByRole('button', { name: 'Save' })); await screen.findByText('Saved')
    expect(sent('PATCH')[0][1]).not.toHaveProperty('coverPreset')
  })
  it('writes the other language beside the form’s own', async () => {
    replies[`GET ${manage}`] = view(addQuestion(emptyForm(), 'about').form); saves()
    open('/events/7/form')
    fireEvent.click(await screen.findByRole('radio', { name: 'Русский' }))
    expect(screen.queryByRole('button', { name: 'Add a section' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /New question/ }))
    expect(screen.queryByLabelText('Kind of answer')).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'Что вы принесёте?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' })); await screen.findByText('Saved')
    expect(sent('PATCH')[0][1].form.questions[0]).toMatchObject({ label: 'New question', translations: { ru: { label: 'Что вы принесёте?' } } })
  })
  it('explains when a form cannot be built here', async () => {
    replies[`GET ${manage}`] = view(null, { builds: undefined })
    open('/events/7/form')
    expect(await screen.findByText(/server needs an update/)).toBeInTheDocument()
    cleanup()
    replies[`GET ${manage}`] = view(null, { event: { ...event, recurrence: 'weekly' } })
    open('/events/7/form')
    expect(await screen.findByText(/only on events that do not repeat/)).toBeInTheDocument()
    cleanup()
    // On Zeffy, only the extra pages are chosen here.
    replies[`GET ${manage}`] = view(null, { zeffy: true }); saves()
    open('/events/7/form')
    fireEvent.click(await screen.findByRole('checkbox', { name: /Messages/ })); fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(sent('PATCH')[0][1].form).toMatchObject({ enabled: false, tools: ['messages'] }))
  })
})

describe('around the form', () => {
  it('a new event goes on to its form; an older church server keeps the short fields', async () => {
    replies['GET community/manage/events'] = { canAdd: true, builds: true, events: [] }
    replies['POST community/manage/events'] = () => view(null); replies[`GET ${manage}`] = view(null)
    open('/events/new')
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Picnic' } })
    fireEvent.click(screen.getByLabelText('People sign up on the event page'))
    fireEvent.click(await screen.findByRole('button', { name: 'Next: the sign-up form' }))
    expect(await screen.findByRole('button', { name: /A simple form/ })).toBeInTheDocument()
    expect(sent('POST')[0][1]).not.toHaveProperty('signup')
    cleanup()
    replies['GET community/manage/events'] = { canAdd: true, events: [] }
    open('/events/new')
    fireEvent.click(screen.getByLabelText('People sign up on the event page'))
    expect(screen.getByLabelText(/^Places/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add event' })).toBeInTheDocument()
  })
  it('saves the event before opening its form, only when something changed', async () => {
    replies[`GET ${manage}`] = view(emptyForm()); replies[`PATCH ${manage}`] = () => view(emptyForm())
    open('/events/7/edit')
    fireEvent.click(await screen.findByRole('button', { name: 'Open the sign-up form' }))
    expect(await screen.findByRole('heading', { name: 'Sign-up form' })).toBeInTheDocument()
    expect(sent('PATCH')).toEqual([])
    cleanup()
    open('/events/7/edit')
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Big picnic' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save, then open the sign-up form' }))
    await screen.findByRole('heading', { name: 'Sign-up form' })
    expect(sent('PATCH')[0][1]).toMatchObject({ title: 'Big picnic' })
  })
  it('shows only the tabs the event uses', async () => {
    const list = `${manage}/registrations`, data = { event, signups: [], canEdit: true, canBuild: true, capacity: null }
    replies[`GET ${list}`] = { ...data, pages: ['sign-ups', 'messages'] }
    open('/events/7/sign-ups')
    const tabs = within(await screen.findByRole('navigation', { name: 'People at this event' }))
    expect(tabs.getAllByRole('link').map(link => link.textContent)).toEqual(['Sign-ups', 'Messages'])
    expect(screen.getByRole('link', { name: 'Form settings' })).toHaveAttribute('href', '/events/7/form/settings')
    cleanup()
    replies[`GET ${list}`] = { ...data, pages: ['sign-ups'] }
    open('/events/7/sign-ups')
    await screen.findByText('No one has signed up yet.')
    expect(screen.queryByRole('navigation', { name: 'People at this event' })).not.toBeInTheDocument()
    cleanup()
    // A church server from before the tabs could be chosen has all of them.
    replies[`GET ${list}`] = { ...data, offers: ['teams', 'check-in', 'messages'], canBuild: undefined }
    open('/events/7/sign-ups')
    expect((await screen.findAllByRole('link', { name: /Teams|Check-in|Messages/ })).length).toBe(3)
  })
})
