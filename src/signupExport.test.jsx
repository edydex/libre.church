import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { NO_ANSWER, clipboardText, conditionKind, csvText, exportFields, exportFileName, exportRows, startingColumns } from './lib/signupExport.js'
import { ExportBuilder } from './pages/SignupsExportPage.jsx'

const person = (name, age, gender) => [{ label: 'Name', value: name }, { label: 'Age', value: String(age) }, ...(gender ? [{ label: 'Gender', value: gender }] : [])]
const signup = (id, name, extra = {}) => ({ id, status: 'confirmed', name, email: `${id}@example.org`, phone: null, partySize: extra.people?.length ?? 1, amountDueCents: null,
  paid: false, paidNote: '', createdAt: '2026-12-10T20:00:00.000Z', answers: [], people: [], ...extra })
const signups = [
  signup(1, 'Anna', { people: [person('Анна', 17, 'Female'), person('Boris', 9, 'Male')], answers: [{ label: 'From our church?', value: 'No' }, { label: 'Need lodging?', value: 'Yes' }], amountDueCents: 5000, paid: true }),
  signup(2, 'Carl', { people: [person('Carl', 15, 'Male')], answers: [{ label: 'From our church?', value: 'No' }, { label: 'Need lodging?', value: 'No' }], amountDueCents: 2500 }),
  signup(3, 'Dina', { people: [person('Dina', 16)], answers: [{ label: 'From our church?', value: 'Yes' }] }),
  signup(4, 'Egor', { status: 'cancelled', people: [person('Egor', 18, 'Male')], answers: [{ label: 'From our church?', value: 'No' }, { label: 'Need lodging?', value: 'Yes' }] }),
]
const list = (options, by = 'person') => exportRows(signups, exportFields(signups, { by }), { by, ...options })
const choice = (field, ...values) => ({ field, kind: 'choice', values })

describe('a list from the sign-ups', () => {
  it('holds only the chosen columns, one row for each person coming', () => {
    expect(list({ columns: ['person:Name', 'person:Age'] })).toEqual({ header: ['Name', 'Age'], rows: [['Анна', '17'], ['Boris', '9'], ['Carl', '15'], ['Dina', '16']] })
  })

  it('narrows to the people who match every condition', () => {
    const lodging = choice('answer:Need lodging?', 'Yes')
    expect(list({ columns: ['person:Name'], conditions: [lodging] }).rows).toEqual([['Анна'], ['Boris']])
    expect(list({ columns: ['person:Name'], conditions: [lodging, choice('person:Gender', 'Male')] }).rows).toEqual([['Boris']])
    expect(list({ columns: ['person:Name'], conditions: [{ field: 'person:Age', kind: 'number', from: '16', to: '' }] }).rows).toEqual([['Анна'], ['Dina']])
    expect(list({ columns: ['person:Name'], conditions: [{ field: 'person:Age', kind: 'number', from: '15', to: '16' }] }).rows).toEqual([['Carl'], ['Dina']])
    expect(list({ columns: ['person:Name'], conditions: [{ field: 'person:Name', kind: 'text', match: 'contains', text: 'АНН' }] }).rows).toEqual([['Анна']])
    expect(list({ columns: ['person:Name'], conditions: [{ field: 'person:Gender', kind: 'text', match: 'blank', text: '' }] }).rows).toEqual([['Dina']])
    expect(list({ columns: ['person:Name'], conditions: [choice('answer:Need lodging?', NO_ANSWER)] }).rows).toEqual([['Dina']])
    expect(list({ columns: ['person:Name'], conditions: [choice('paid', 'Not paid')] }).rows).toEqual([['Carl']])
  })

  it('leaves everyone in while a condition has nothing chosen, and follows the chosen statuses', () => {
    expect(list({ columns: ['person:Name'], conditions: [choice('answer:Need lodging?')] }).rows).toHaveLength(4)
    expect(list({ columns: ['person:Name'], statuses: ['cancelled'] }).rows).toEqual([['Egor']])
    expect(list({ columns: ['person:Name'], statuses: [] }).rows).toEqual([])
  })

  it('lists sign-ups with their people together, where one person must match every condition about people', () => {
    expect(list({ columns: ['name', 'person:Name'] }, 'signup').rows[0]).toEqual(['Anna', 'Анна; Boris'])
    expect(list({ columns: ['name'], conditions: [choice('person:Gender', 'Male'), { field: 'person:Age', kind: 'number', from: '16', to: '' }] }, 'signup').rows).toEqual([])
    expect(list({ columns: ['name'], conditions: [choice('person:Gender', 'Male')] }, 'signup').rows).toEqual([['Anna'], ['Carl']])
  })

  it('counts someone whose own questions were never answered', () => {
    const rows = [signup(9, 'Family', { partySize: 3, people: [person('Olha', 40)] })]
    expect(exportRows(rows, exportFields(rows, { by: 'person' }), { by: 'person', columns: ['person:Name', 'name'] }).rows).toEqual([['Olha', 'Family'], ['', 'Family'], ['', 'Family']])
  })

  it('offers answers to tick, a range for numbers, and words for names', () => {
    const kind = id => conditionKind(exportFields(signups, { by: 'person' }).find(field => field.id === id), signups)
    expect(kind('person:Age')).toEqual({ kind: 'number' })
    expect(kind('person:Name')).toEqual({ kind: 'text' })
    expect(kind('person:Gender').choices.map(item => item.label)).toEqual(['Female', 'Male', 'No answer'])
    const days = [signup(1, 'A', { answers: [{ label: 'Days', value: 'Friday; Saturday' }] }), signup(2, 'B', { answers: [{ label: 'Days', value: 'Saturday' }] })]
    const field = exportFields(days).find(item => item.id === 'answer:Days')
    expect(conditionKind(field, days).choices.map(item => item.label)).toEqual(['Friday', 'Saturday'])
    expect(exportRows(days, exportFields(days), { columns: ['name'], conditions: [choice('answer:Days', 'Friday')] }).rows).toEqual([['A']])
  })

  it('keeps the form’s order when early sign-ups skipped a question', () => {
    const rows = [signup(1, 'A', { answers: [{ label: 'First', value: '1' }, { label: 'Third', value: '3' }] }), signup(2, 'B', { answers: [{ label: 'First', value: '1' }, { label: 'Second', value: '2' }, { label: 'Third', value: '3' }] })]
    expect(exportFields(rows).filter(field => field.group === 'answer').map(field => field.label)).toEqual(['First', 'Second', 'Third'])
  })

  it('does not tick contact details in a list of people', () => {
    const fields = exportFields(signups, { by: 'person' })
    expect(startingColumns(fields, 'person')).toEqual(['person:Name', 'person:Age', 'person:Gender'])
    expect(fields.some(field => field.id === 'phone')).toBe(false)
  })

  it('writes a file Excel reads, with nothing run as a formula', () => {
    const listing = { header: ['Name', 'Note'], rows: [['Анна "Аня"', '=1+1'], ['Bo\nris', '+1 555']] }
    expect(csvText(listing)).toBe('\uFEFF"Name","Note"\r\n"Анна ""Аня""","\'=1+1"\r\n"Bo\nris","\'+1 555"\r\n')
    expect(clipboardText(listing)).toBe('Name\tNote\nАнна "Аня"\t\'=1+1\nBo ris\t\'+1 555')
    expect(exportFileName('Youth: New Year’s / Молодёжь')).toBe('Youth-New-Year-s-Молодёжь-sign-ups.csv')
  })
})

describe('the export screen', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals() })
  const cells = () => within(screen.getByRole('table')).getAllByRole('row').map(row => [...row.children].map(cell => cell.textContent))

  it('shows the list as it will be saved, and copies it', async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    render(<ExportBuilder data={{ event: { id: 5, title: 'Retreat' }, currency: 'USD', signups }} />)
    expect(screen.getByRole('status')).toHaveTextContent('4 people')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Gender' }))
    fireEvent.change(screen.getByLabelText('Add a condition'), { target: { value: 'answer:Need lodging?' } })
    fireEvent.click(within(screen.getByRole('group', { name: 'Need lodging?' })).getByRole('checkbox', { name: 'Yes (2)' }))
    expect(cells()).toEqual([['Name', 'Age'], ['Анна', '17'], ['Boris', '9']])
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    expect(writeText).toHaveBeenCalledWith('Name\tAge\nАнна\t17\nBoris\t9')
    fireEvent.click(screen.getByRole('button', { name: /Remove the condition/ }))
    expect(cells()).toHaveLength(5)
  })

  it('says what is missing instead of saving an empty file', () => {
    render(<ExportBuilder data={{ event: { id: 5, title: 'Retreat' }, currency: 'USD', signups }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.getByText('Choose at least one column.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download spreadsheet' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Choose all' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Signed up (4)' }))
    expect(screen.getByText('No one matches.')).toBeInTheDocument()
  })

  it('switches to one row for each sign-up', () => {
    render(<ExportBuilder data={{ event: { id: 5, title: 'Retreat' }, currency: 'USD', signups }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Sign-up' }))
    expect(screen.getByRole('status')).toHaveTextContent('3 sign-ups')
    expect(cells()[0]).toEqual(['Name', 'Email', 'People in the sign-up'])
  })
})
