import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { churchApi } from '../lib/church.js'
import { failureText, showToast } from '../lib/toast.js'

// Who signed up for one event, for its organizers: find someone, see their answers, mark paid,
// and move a sign-up to the waitlist or cancel it. Kept off the device's saved copies, since it
// holds other people's details.

const STATUSES = [['confirmed', 'Signed up'], ['waitlisted', 'Waitlist'], ['cancelled', 'Canceled']]

export const money = (cents, currency = 'USD') => new Intl.NumberFormat(undefined, { style: 'currency', currency }).format((Number(cents) || 0) / 100)
const people = count => `${count} ${count === 1 ? 'person' : 'people'}`

/** The line under the title: how many are coming, the waitlist, and what is still unpaid. */
export function signupSummary(signups, { capacity = null, currency = 'USD' } = {}) {
  const coming = signups.filter(row => row.status === 'confirmed')
  const waiting = signups.filter(row => row.status === 'waitlisted')
  const count = coming.reduce((sum, row) => sum + row.partySize, 0)
  const due = coming.filter(row => !row.paid).reduce((sum, row) => sum + (Number(row.amountDueCents) || 0), 0)
  return [
    capacity ? `${count} of ${capacity} places taken` : `${people(count)} coming`,
    waiting.length ? `${people(waiting.reduce((sum, row) => sum + row.partySize, 0))} on the waitlist` : null,
    due ? `${money(due, currency)} not marked paid` : null,
  ].filter(Boolean).join(' · ')
}

function Signup({ row, currency, onChange }) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState(row.paidNote)
  const [busy, setBusy] = useState(false)
  useEffect(() => setNote(row.paidNote), [row.paidNote])
  // The row itself shows the change; the toast only says when one did not go through.
  const change = async patch => {
    setBusy(true)
    try {
      const result = await churchApi(`community/manage/registrations/${encodeURIComponent(row.id)}`, { method: 'PATCH', body: patch })
      onChange({ ...row, ...result.signup })
    } catch (reason) { showToast(failureText(reason)) } finally { setBusy(false) }
  }
  const owes = row.amountDueCents > 0
  return <li className={`signup${row.status === 'cancelled' ? ' signup--cancelled' : ''}`}>
    <button type="button" className="signup__head" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className="signup__name">{row.name}{row.partySize > 1 && <small> · {people(row.partySize)}</small>}</span>
      {owes && <span className={`signup__paid${row.paid ? ' signup__paid--yes' : ''}`}>{row.paid ? 'Paid' : `${money(row.amountDueCents, currency)} due`}</span>}
    </button>
    {open && <div className="signup__body">
      <p className="signup__contact">
        {row.email && <a href={`mailto:${row.email}`}>{row.email}</a>}
        {row.phone && <a href={`tel:${row.phone}`}>{row.phone}</a>}
        <span className="muted">Signed up {new Date(row.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
      </p>
      {row.answers.length > 0 && <dl className="signup__answers">
        {row.answers.map((answer, index) => <div key={index}><dt>{answer.label}</dt><dd>{answer.value}</dd></div>)}
      </dl>}
      {row.people.some(person => person.length) && <ol className="signup__people">
        {row.people.map((person, index) => <li key={index}><dl className="signup__answers">
          {person.map((answer, item) => <div key={item}><dt>{answer.label}</dt><dd>{answer.value}</dd></div>)}
        </dl></li>)}
      </ol>}
      {owes && <div className="signup__payment">
        <label className="editor__check"><input type="checkbox" checked={row.paid} disabled={busy || row.paidOnline || row.fromZeffy}
          onChange={event => change({ paid: event.target.checked })} /> Paid</label>
        {row.paidOnline && <span className="muted">Paid online</span>}
        {row.fromZeffy && <span className="muted">From Zeffy</span>}
        <label className="field signup__note"><span>Payment note</span>
          <input value={note} maxLength={200} placeholder="Cash on Sunday" onChange={event => setNote(event.target.value)}
            onBlur={() => { if (note !== row.paidNote) void change({ paidNote: note }) }} /></label>
      </div>}
      <div className="signup__actions">
        {row.status !== 'confirmed' && <button type="button" className="button" disabled={busy} onClick={() => change({ status: 'confirmed' })}>Sign up</button>}
        {row.status === 'confirmed' && <button type="button" className="button" disabled={busy} onClick={() => change({ status: 'waitlisted' })}>Move to waitlist</button>}
        {row.status !== 'cancelled' && <button type="button" className="button signup__cancel" disabled={busy}
          onClick={() => window.confirm(`Cancel ${row.name}’s sign-up? No email is sent.`) && change({ status: 'cancelled' })}>Cancel sign-up</button>}
      </div>
    </div>}
  </li>
}

export default function SignupsPage() {
  const { id } = useParams()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('confirmed')
  const [search, setSearch] = useState('')
  useEffect(() => {
    let live = true
    churchApi(`community/manage/events/${encodeURIComponent(id)}/registrations`).then(result => live && setData(result), reason => live && setError(failureText(reason)))
    return () => { live = false }
  }, [id])
  const shown = useMemo(() => {
    const words = search.trim().toLowerCase()
    return (data?.signups ?? []).filter(row => row.status === status && (!words || [row.name, row.email, row.phone].some(value => value?.toLowerCase().includes(words))))
  }, [data, status, search])

  const back = <Link to={`/events/${id}`}>← Back to the event</Link>
  if (error) return <section className="stack">{back}<p className="error" role="alert">{error}</p></section>
  if (!data) return <section className="stack">{back}<p className="muted">Loading…</p></section>
  const replace = row => setData({ ...data, signups: data.signups.map(item => item.id === row.id ? row : item) })
  const count = key => data.signups.filter(row => row.status === key).length
  return <section className="stack">
    {back}
    <div className="signups__top">
      <div>
        <h1 className="signups__title">{data.event.title}</h1>
        <p className="muted signups__summary">{data.signups.length ? signupSummary(data.signups, data) : 'No one has signed up yet.'}</p>
      </div>
      {data.signups.length > 0 && <Link className="button signups__export" to={`/events/${encodeURIComponent(id)}/sign-ups/export`}>Export</Link>}
    </div>
    {data.signups.length > 0 && <>
      <div className="segments signups__statuses" role="tablist" aria-label="Sign-ups">
        {STATUSES.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={status === key}
          className={`segments__item${status === key ? ' segments__item--on' : ''}`} onClick={() => setStatus(key)}>{label} ({count(key)})</button>)}
      </div>
      {data.signups.length > 8 && <label className="field"><span className="sr-only">Find someone</span>
        <input type="search" placeholder="Find by name, email or phone" value={search} onChange={event => setSearch(event.target.value)} /></label>}
      {shown.length ? <ul className="signups">{shown.map(row => <Signup key={row.id} row={row} currency={data.currency} onChange={replace} />)}</ul>
        : <p className="muted">{search ? 'No one matches.' : 'No one here.'}</p>}
    </>}
  </section>
}
