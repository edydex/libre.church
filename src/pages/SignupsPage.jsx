import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { churchApi } from '../lib/church.js'
import { useOnPull } from '../lib/cache.js'
import { money } from '../lib/format.js'
import { pays } from '../lib/signupExport.js'
import { paymentTotals } from '../lib/teams.js'
import { afterChanges, useOptimistic, useSettle } from '../lib/optimistic.js'
import { failureText, showToast } from '../lib/toast.js'
import RowMenu from '../show/RowMenu.jsx'
import EventPeopleNav, { EVERY_PAGE } from './EventPeopleNav.jsx'
import SignupEdit from './SignupEdit.jsx'

// Who signed up for one event, for its organizers: find someone, see their answers, mark paid,
// correct a sign-up, and move it to the waitlist or cancel it. Kept off the device's saved copies, since it
// holds other people's details.

const STATUSES = [['confirmed', 'Signed up'], ['waitlisted', 'Waitlist'], ['cancelled', 'Canceled']]

const people = count => `${count} ${count === 1 ? 'person' : 'people'}`

/** The line under the title: how many are coming, the waitlist, and what is still unpaid. */
export function signupSummary(signups, { capacity = null, currency = 'USD', owed = true } = {}) {
  const coming = signups.filter(row => row.status === 'confirmed')
  const waiting = signups.filter(row => row.status === 'waitlisted')
  const count = coming.reduce((sum, row) => sum + row.partySize, 0)
  const unpaid = coming.filter(row => pays(row) && !row.paid)
  const due = unpaid.reduce((sum, row) => sum + (Number(row.amountDueCents) || 0), 0)
  return [
    capacity ? `${count} of ${capacity} places taken` : `${people(count)} coming`,
    waiting.length ? `${people(waiting.reduce((sum, row) => sum + row.partySize, 0))} on the waitlist` : null,
    owed && unpaid.length ? `${due ? money(due, currency) : `${unpaid.length} ${unpaid.length === 1 ? 'sign-up' : 'sign-ups'}`} not marked paid` : null,
  ].filter(Boolean).join(' · ')
}

function Payment({ row, currency }) {
  if (row.paid) return <span className="signup__paid signup__paid--yes">Paid</span>
  if (!pays(row) || row.status === 'cancelled') return null
  return <span className="signup__paid">{row.amountDueCents > 0 ? `${money(row.amountDueCents, currency)} due` : 'Not paid'}</span>
}

/** What did not go through, for the message when a change is undone. */
const attempt = (name, { paid, status }) => paid !== undefined ? `Marking ${name} as ${paid ? 'paid' : 'not paid'} didn’t go through`
  : status === 'waitlisted' ? `Moving ${name} to the waitlist didn’t go through` : status === 'cancelled' ? `Canceling ${name}’s sign-up didn’t go through` : `Signing up ${name} didn’t go through`

function Signup({ row, form, currency, onChange, onReload }) {
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [note, setNote] = useState(row.paidNote)
  const [settling, settle] = useSettle()
  useEffect(() => setNote(row.paidNote), [row.paidNote])
  // The row shows the change at once; a message at the top says when one did not go through, and undoes it.
  const change = patch => { settle(); void onChange(row, patch, { failed: attempt(row.name, patch) }) }
  // A note that could not be saved stays in its box, so it is not typed again.
  const saveNote = () => { if (note !== row.paidNote) void onChange(row, { paidNote: note }, { failed: `The payment note for ${row.name} wasn’t saved`, shows: false }) }
  const settled = row.paidOnline || row.fromZeffy
  // An older church server does not send what the editor needs.
  const canEdit = Boolean(form && row.entry && !row.fromZeffy)
  const canUnmark = row.paid && !settled
  return <li className={`signup${row.status === 'cancelled' ? ' signup--cancelled' : ''}`}>
    <button type="button" className="signup__head" aria-expanded={open} onClick={() => { if (!editing) setOpen(!open) }}>
      <span className="signup__name">{row.name}{row.partySize > 1 && <small> · {people(row.partySize)}</small>}</span>
      <Payment row={row} currency={currency} />
    </button>
    {open && editing && <div className="signup__body">
      <SignupEdit row={row} form={form} currency={currency} onCancel={() => setEditing(false)} onSaved={async () => { await onReload(); setEditing(false) }} />
    </div>}
    {open && !editing && <div className="signup__body">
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
      {(pays(row) || row.paid) && <div className="signup__payment">
        <label className="field signup__note"><span>Payment note</span>
          <input value={note} maxLength={200} placeholder="Cash on Sunday" onChange={event => setNote(event.target.value)}
            onBlur={saveNote} /></label>
      </div>}
      {settled && <p className="muted signup__source">{row.fromZeffy ? 'From Zeffy. Change its details there.' : 'Paid online.'}</p>}
      <div className={`signup__actions${settling ? ' is-settling' : ''}`}>
        {row.status === 'confirmed' && pays(row) && !row.paid && <button type="button" className="button button--primary" onClick={() => change({ paid: true })}>Mark as paid</button>}
        {row.status !== 'confirmed' && <button type="button" className="button" onClick={() => change({ status: 'confirmed' })}>Sign up</button>}
        {(canEdit || canUnmark || row.status !== 'cancelled') && <RowMenu label="Sign-up actions" below={70} buttonClassName="button signup__menu" trigger={<>Sign-up actions
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg></>}>
          {canEdit && <button type="button" role="menuitem" onClick={() => setEditing(true)}>Edit sign-up</button>}
          {canUnmark && <button type="button" role="menuitem" onClick={() => change({ paid: false })}>Mark as not paid</button>}
          {row.status === 'confirmed' && <button type="button" role="menuitem" onClick={() => change({ status: 'waitlisted' })}>Move to waitlist</button>}
          {row.status !== 'cancelled' && <button type="button" role="menuitem" className="show-menu__danger"
            onClick={() => window.confirm(`Cancel ${row.name}’s sign-up? No email is sent.`) && change({ status: 'cancelled' })}>Cancel sign-up</button>}
        </RowMenu>}
      </div>
    </div>}
  </li>
}

/** What has come in and what has not, and whether card payments are real yet. */
function Payments({ data }) {
  const totals = paymentTotals(data.signups)
  if (!totals && data.onlinePayments !== 'test') return null
  const amount = cents => money(cents, data.currency)
  return <div className="payments">
    {totals && <dl>
      <div><dt>Paid online</dt><dd>{amount(totals.online)}</dd></div>
      <div><dt>Paid other ways</dt><dd>{amount(totals.other)}</dd></div>
      <div><dt>Still owed</dt><dd>{amount(totals.owed)}</dd></div>
    </dl>}
    {data.onlinePayments === 'test' && <p className="muted">Card payments are in test mode: no real money moves.</p>}
  </div>
}

export default function SignupsPage() {
  const { id } = useParams()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('confirmed')
  const [search, setSearch] = useState('')
  const list = () => afterChanges(() => churchApi(`community/manage/events/${encodeURIComponent(id)}/registrations`))
  // The change is saved by now; if only the fresh list fails to load, say so instead of asking to save again.
  const reload = async () => { try { setData(await list()) } catch { showToast('Saved. Open this page again to see the change.') } }
  const optimistic = useOptimistic({ data, keep: setData, reload: () => list().then(value => optimistic.arrived(value), () => {}) })
  const change = (row, patch, { failed, shows = true }) => {
    const put = more => value => ({ ...value, signups: value.signups.map(item => item.id === row.id ? { ...item, ...more } : item) })
    return optimistic(shows ? put(patch) : null, signal => churchApi(`community/manage/registrations/${encodeURIComponent(row.id)}`, { method: 'PATCH', body: patch, signal })
      .then(result => put(result.signup)), { lane: row.id, failed })
  }
  useEffect(() => {
    let live = true
    list().then(result => live && setData(result), reason => live && setError(failureText(reason)))
    return () => { live = false }
  }, [id])
  useOnPull(list, { setData: optimistic.arrived, setError })
  const shown = useMemo(() => {
    const words = search.trim().toLowerCase()
    return (data?.signups ?? []).filter(row => row.status === status && (!words || [row.name, row.email, row.phone].some(value => value?.toLowerCase().includes(words))))
  }, [data, status, search])

  const back = <Link to={`/events/${id}`}>← Back to the event</Link>
  if (error) return <section className="stack">{back}<p className="error" role="alert">{error}</p></section>
  if (!data) return <section className="stack">{back}<p className="muted">Loading…</p></section>
  const count = key => data.signups.filter(row => row.status === key).length
  return <section className="stack">
    {back}
    <div className="signups__top">
      <div>
        <h1 className="signups__title">{data.event.title}</h1>
        <p className="muted signups__summary">{data.signups.length ? signupSummary(data.signups, { ...data, owed: !paymentTotals(data.signups) }) : data.pages?.length === 0 ? 'This event has no sign-up form.' : 'No one has signed up yet.'}</p>
      </div>
      <div className="signups__links">
        {data.canBuild && data.pages.length > 0 && <Link className="button signups__export" to={`/events/${encodeURIComponent(id)}/form/settings`}>Form settings</Link>}
        {data.signups.length > 0 && <Link className="button signups__export" to={`/events/${encodeURIComponent(id)}/sign-ups/export`}>Export</Link>}
      </div>
    </div>
    <EventPeopleNav id={id} pages={data.pages ?? (data.offers?.includes('teams') ? EVERY_PAGE.organizer : [])} />
    {data.signups.length > 0 && <Payments data={data} />}
    {data.signups.length > 0 && <>
      <div className="segments signups__statuses" role="tablist" aria-label="Sign-ups">
        {STATUSES.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={status === key}
          className={`segments__item${status === key ? ' segments__item--on' : ''}`} onClick={() => setStatus(key)}>{label} ({count(key)})</button>)}
      </div>
      {data.signups.length > 8 && <label className="field"><span className="sr-only">Find someone</span>
        <input type="search" placeholder="Find by name, email or phone" value={search} onChange={event => setSearch(event.target.value)} /></label>}
      {shown.length ? <ul className="signups">{shown.map(row => <Signup key={row.id} row={row} form={data.form} currency={data.currency} onChange={change} onReload={reload} />)}</ul>
        : <p className="muted">{search ? 'No one matches.' : 'No one here.'}</p>}
    </>}
  </section>
}
