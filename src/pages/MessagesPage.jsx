import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { churchApi } from '../lib/church.js'
import { useOnPull } from '../lib/cache.js'
import { afterChanges } from '../lib/optimistic.js'
import { failureText } from '../lib/toast.js'
import EventPeopleNav, { EVERY_PAGE } from './EventPeopleNav.jsx'

// Email the families of an event: organizers write to everyone, one team, those who have not paid or
// the waitlist; a team's leaders to their own team. Nobody sees the addresses here.

const families = count => `${count} ${count === 1 ? 'family' : 'families'}`
const keyOf = audience => `${audience.kind}:${audience.team ?? ''}`

function progress(message) {
  if (!message.finished) return `Sending… ${message.sent + message.failed} of ${message.total}`
  return message.failed ? `Sent to ${message.sent} of ${families(message.total)}; ${message.failed} could not be sent` : `Sent to ${families(message.sent)}`
}

export default function MessagesPage() {
  const { id } = useParams()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [form, setForm] = useState({ to: '', subject: '', body: '' })
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState('')
  const path = `community/events/${encodeURIComponent(id)}/messages`
  useEffect(() => {
    let live = true
    afterChanges(() => churchApi(path)).then(result => live && setData(result), reason => live && setError(failureText(reason)))
    return () => { live = false }
  }, [path])
  useOnPull(() => afterChanges(() => churchApi(path)), { setData, setError })
  // The copies go out one by one; follow along until the last.
  const going = data?.messages.some(message => !message.finished && Date.now() - Date.parse(message.createdAt) < 60 * 60 * 1000)
  useEffect(() => {
    if (!going) return undefined
    const timer = setTimeout(() => { churchApi(path).then(setData, () => {}) }, 2500)
    return () => clearTimeout(timer)
  }, [going, data, path])

  const back = <Link to={`/events/${id}`}>← Back to the event</Link>
  if (error) return <section className="stack">{back}<p className="error" role="alert">{error}</p></section>
  if (!data) return <section className="stack">{back}<p className="muted">Loading…</p></section>
  const to = data.audiences.find(item => keyOf(item) === form.to) ?? data.audiences[0]
  const set = patch => setForm({ ...form, ...patch })
  const send = async event => {
    event.preventDefault()
    if (!window.confirm(`Email ${families(to.families)} (${to.name})?`)) return
    setSending(true); setProblem('')
    try {
      setData(await churchApi(path, { method: 'POST', body: { kind: to.kind, team: to.team, subject: form.subject, body: form.body } }))
      setForm({ ...form, subject: '', body: '' })
    } catch (reason) { setProblem(failureText(reason)) } finally { setSending(false) }
  }
  return <section className="stack">
    {back}
    <h1 className="signups__title">{data.event.title}</h1>
    <EventPeopleNav id={id} pages={data.pages ?? EVERY_PAGE[data.all ? 'organizer' : 'leader']} />
    {!data.emailEnabled ? <p>This church’s server is not set up to send email.</p> : !data.audiences.some(item => item.families) ? <p>No one to write to yet.</p>
      : <form className="stack editor" onSubmit={send}>
        <label className="field"><span>To</span><select value={keyOf(to)} onChange={event => set({ to: event.target.value })}>
          {data.audiences.map(item => <option key={keyOf(item)} value={keyOf(item)} disabled={!item.families}>{item.name} ({families(item.families)})</option>)}</select></label>
        <label className="field"><span>Subject</span><input value={form.subject} maxLength={150} required onChange={event => set({ subject: event.target.value })} /></label>
        <label className="field"><span>Message</span><textarea rows={7} value={form.body} maxLength={5000} required onChange={event => set({ body: event.target.value })} /></label>
        <p className="muted editor__hint">Each family gets its own email.{to.kind === 'unpaid' && ' It says what they still owe and their reference number.'}{data.replyTo && ` Answers go to ${data.replyTo}.`}
          {to.madeUp > 0 && ` ${to.madeUp === to.families ? 'These are' : `${to.madeUp} of these are`} made-up addresses, so nothing is sent to them.`}</p>
        {problem && <p className="error" role="alert">{problem}</p>}
        <div className="editor__actions"><button type="submit" className="button button--primary" disabled={sending || !form.subject.trim() || !form.body.trim()}>{sending ? 'Sending…' : `Send to ${families(to.families)}`}</button></div>
      </form>}
    {data.messages.length > 0 && <section className="team">
      <h2>Sent</h2>
      <ul className="signups">{data.messages.map(message => <li key={message.id} className="signup"><details className="sent">
        <summary><strong>{message.subject}</strong>
          <small className="muted">To {message.to} · {message.from} · {new Date(message.createdAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · {progress(message)}</small></summary>
        <p className="sent__body">{message.body}</p>
      </details></li>)}</ul>
    </section>}
  </section>
}
