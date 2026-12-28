import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { churchApi } from '../lib/church.js'
import { clearCache } from '../lib/cache.js'
import { failureText } from '../lib/toast.js'
import ThemePicker from './ThemePicker.jsx'

// Adding or changing an event from the app: the main things, on one page. Its sign-up form is built on
// a page of its own (form/FormPage); files and serving teams stay in the church workspace.

const VISIBILITY = [['inherit', 'Church default'], ['public', 'Everyone'], ['members', 'Members only'], ['leaders', 'Leaders only']]
const REPEATS = [['none', 'Does not repeat'], ['weekly', 'Every week'], ['monthly', 'Every month']]

const today = () => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

/** The editor's fields from the server's event (dates and times in the event's own time zone). */
export function formFromEvent(event) {
  const [startDate, startTime = ''] = String(event.starts || '').split('T')
  const [endDate = '', endTime = ''] = String(event.ends || '').split('T')
  return {
    title: event.title, allDay: event.allDay, startDate, startTime: event.allDay ? '' : startTime,
    endDate: event.allDay ? endDate : endDate && endDate !== startDate ? endDate : '', endTime: event.allDay ? '' : endTime,
    location: event.location, address: event.address, description: event.description, visibility: event.visibility,
    recurrence: event.recurrence, repeatUntil: event.repeatUntil || '', coverPreset: event.coverPreset || '', cancelled: event.cancelled,
    signup: Boolean(event.signup?.enabled), capacity: event.signup?.capacity ?? '', waitlist: Boolean(event.signup?.waitlist),
    closes: event.signup?.closes || '',
  }
}

/** What the server is sent: only fields this person may change. The sign-up form, where it is built in the app, saves itself. */
export function eventBody(form, { signup = true } = {}) {
  const starts = form.allDay ? form.startDate : `${form.startDate}T${form.startTime || '00:00'}`
  let ends = null
  if (form.allDay) ends = form.endDate && form.endDate > form.startDate ? form.endDate : null
  else if (form.endTime) ends = `${form.endDate || form.startDate}T${form.endTime}`
  return {
    title: form.title, allDay: form.allDay, starts, ends, location: form.location, address: form.address, description: form.description,
    visibility: form.visibility, cancelled: form.cancelled, recurrence: form.recurrence, repeatUntil: form.recurrence === 'none' ? null : form.repeatUntil || null,
    coverPreset: form.coverPreset || null,
    ...(signup ? { signup: { enabled: form.signup, capacity: form.capacity === '' ? null : Number(form.capacity), waitlist: form.waitlist, closes: form.closes || null } } : {}),
  }
}

/** The event's sign-up form in a line, and the way to it. What is changed on this page is saved first. */
function SignupForm({ view, repeats, changed, saving, open }) {
  const { form, zeffy } = view, questions = form?.questions.length ?? 0
  const about = form?.enabled ? `People sign up on the event page. Besides a name and email, the form asks ${questions ? `${questions} question${questions === 1 ? '' : 's'}` : 'nothing else yet'}.`
    : zeffy ? 'People sign up on Zeffy.' : form ? 'Sign-up is turned off. Its form is kept.' : 'This event does not take sign-ups.'
  const name = form || zeffy ? 'Open the sign-up form' : 'Add a sign-up form'
  if (repeats) return <p className="muted editor__hint">Sign-up forms work only on events that do not repeat.</p>
  return <>
    <p className="editor__hint">{about}</p>
    <div className="editor__actions">
      <button type="button" className="button" disabled={saving} onClick={() => open('')}>{changed ? `Save, then ${name[0].toLowerCase()}${name.slice(1)}` : name}</button>
      {form && <button type="button" className="button" disabled={saving} onClick={() => open('/settings')}>Form settings</button>}
    </div>
  </>
}

export default function EventEditPage() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const adding = !id
  const [view, setView] = useState(null)
  const [form, setForm] = useState(adding ? { title: '', allDay: false, startDate: params.get('date') || today(), startTime: '18:00', endDate: '', endTime: '',
    location: '', address: '', description: '', visibility: 'inherit', recurrence: 'none', repeatUntil: '', coverPreset: '', cancelled: false,
    signup: false, capacity: '', waitlist: false, closes: '' } : null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  // Forms are built in the app with a church server that keeps them whole; an older one has only on, off and places.
  const [builds, setBuilds] = useState(false)

  useEffect(() => {
    let live = true
    if (adding) {
      churchApi('community/manage/events').then(result => live && setBuilds(result.builds === true), () => {})
      return () => { live = false }
    }
    churchApi(`community/manage/events/${encodeURIComponent(id)}`).then(result => {
      if (!live) return
      setView(result); setForm(formFromEvent(result.event)); setBuilds(result.builds === true)
    }, reason => live && setError(failureText(reason)))
    return () => { live = false }
  }, [adding, id])

  if (error && !form) return <section className="stack"><Link to={id ? `/events/${id}` : '/calendar'}>← Back</Link><p className="error" role="alert">{error}</p></section>
  if (!form) return <section className="stack"><p className="muted">Loading…</p></section>
  if (view && !view.can.edit) return <section className="stack"><Link to={`/events/${id}`}>← Back to the event</Link>
    <p>Only people with “Events” and this event’s organizers change it.</p></section>

  const set = patch => setForm(current => ({ ...current, ...patch }))
  const field = name => ({ value: form[name] ?? '', onChange: event => set({ [name]: event.target.value }) })
  const body = eventBody(form, { signup: !builds })
  const changed = Boolean(view) && JSON.stringify(body) !== JSON.stringify(eventBody(formFromEvent(view.event), { signup: !builds }))
  /** `next`: a page of the event to go on to ("/form", "/leaders"), instead of the event itself. */
  const save = async (next = null) => {
    setSaving(true); setError('')
    try {
      const result = adding ? await churchApi('community/manage/events', { method: 'POST', body })
        : await churchApi(`community/manage/events/${encodeURIComponent(id)}`, { method: 'PATCH', body })
      // The calendar and this event show the change at once (the app's toast is for failures).
      clearCache()
      const page = `/events/${result.event.id}`
      // Back from the form of a new event is the event, not an empty "New event".
      if (next !== null && adding) navigate(page, { replace: true })
      navigate(next === null ? page : `${page}${next}`, { replace: next === null && !adding })
    } catch (reason) { setError(failureText(reason)) } finally { setSaving(false) }
  }

  const goTo = next => changed ? void save(next) : navigate(`/events/${encodeURIComponent(id)}${next}`)

  return <form className="stack editor" noValidate onSubmit={event => { event.preventDefault(); void save(adding && builds && form.signup && form.recurrence === 'none' ? '/form' : null) }}>
    <Link to={id ? `/events/${id}` : '/calendar'}>← {id ? 'Back to the event' : 'Back to calendar'}</Link>
    <h1>{adding ? 'New event' : 'Edit event'}</h1>

    <label className="field"><span>Title</span><input required maxLength={200} autoFocus={adding} {...field('title')} /></label>

    <fieldset className="editor__group">
      <legend>When</legend>
      <label className="editor__check"><input type="checkbox" checked={form.allDay} onChange={event => set({ allDay: event.target.checked })} /> All day</label>
      <div className="editor__row">
        <label className="field"><span>{form.allDay ? 'First day' : 'Date'}</span><input type="date" required {...field('startDate')} /></label>
        {!form.allDay && <label className="field"><span>Starts</span><input type="time" required {...field('startTime')} /></label>}
      </div>
      <div className="editor__row">
        {form.allDay ? <label className="field"><span>Last day (if more than one)</span><input type="date" min={form.startDate} {...field('endDate')} /></label> : <>
          <label className="field"><span>Ends (optional)</span><input type="time" {...field('endTime')} /></label>
          <label className="field"><span>End date (if later)</span><input type="date" min={form.startDate} {...field('endDate')} /></label>
        </>}
      </div>
      <label className="field"><span>Repeats</span>
        <select {...field('recurrence')}>{REPEATS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      {form.recurrence !== 'none' && <label className="field"><span>Last date (optional)</span><input type="date" min={form.startDate} {...field('repeatUntil')} /></label>}
      {!adding && view?.event.recurrence !== 'none' && <p className="muted editor__hint">Changes here apply to every date. Single dates are changed in the church workspace.</p>}
    </fieldset>

    <fieldset className="editor__group">
      <legend>Where</legend>
      <label className="field"><span>Place</span><input maxLength={200} placeholder="Fellowship hall" {...field('location')} /></label>
      <label className="field"><span>Address (for maps, optional)</span><input maxLength={300} {...field('address')} /></label>
    </fieldset>

    <label className="field"><span>Description</span><textarea rows={5} {...field('description')} /></label>

    <label className="field"><span>Who can see it</span>
      <select {...field('visibility')}>{VISIBILITY.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>

    <fieldset className="editor__group">
      <legend>Page theme</legend>
      <ThemePicker value={form.coverPreset} onChange={theme => set({ coverPreset: theme || '' })} />
    </fieldset>

    <fieldset className="editor__group">
      <legend>Sign-ups</legend>
      {builds && !adding ? <SignupForm view={view} repeats={form.recurrence !== 'none'} changed={changed} saving={saving} open={next => goTo(`/form${next}`)} />
        : builds && form.recurrence !== 'none' ? <p className="muted editor__hint">Sign-up forms work only on events that do not repeat.</p> : <>
      <label className="editor__check"><input type="checkbox" checked={form.signup} onChange={event => set({ signup: event.target.checked })} /> People sign up on the event page</label>
      {builds && form.signup && <p className="muted editor__hint">After adding the event, you build its sign-up form.</p>}
      {!builds && form.signup && <>
        <div className="editor__row">
          <label className="field"><span>Places (blank: no limit)</span><input type="number" inputMode="numeric" min="1" {...field('capacity')} /></label>
          <label className="field"><span>Sign-up closes (optional)</span><input type="datetime-local" {...field('closes')} /></label>
        </div>
        {form.capacity !== '' && <label className="editor__check"><input type="checkbox" checked={form.waitlist} onChange={event => set({ waitlist: event.target.checked })} /> Waitlist when full</label>}
        <p className="muted editor__hint">{view?.event.signup?.questions
          ? `The form asks ${view.event.signup.questions} question${view.event.signup.questions === 1 ? '' : 's'} besides name and email.` : 'The form asks for a name and email.'}
          {' '}Questions, prices and payment are set in the church workspace{view?.workspaceUrl ? <>: <a href={view.workspaceUrl} target="_blank" rel="noopener noreferrer">open the form there</a></> : ''}.</p>
      </>}
      </>}
    </fieldset>

    {!adding && view?.can.organizers && <fieldset className="editor__group">
      <legend>Leaders</legend>
      <p className="editor__hint">{view.organizers.length ? `Organized by ${view.organizers.map(person => person.name).join(', ')}.` : 'No organizers yet.'} Organizers and team leaders are chosen on their own page.</p>
      <div className="editor__actions"><button type="button" className="button" disabled={saving} onClick={() => goTo('/leaders')}>{changed ? 'Save, then choose leaders' : 'Choose leaders'}</button></div>
    </fieldset>}
    {adding && <p className="muted editor__hint">You will organize this event, so you see its sign-ups. After saving, choose other organizers with “Leaders” on the event page.</p>}

    {!adding && <label className="editor__check editor__cancel"><input type="checkbox" checked={form.cancelled} onChange={event => set({ cancelled: event.target.checked })} /> This event is canceled</label>}

    {error && <p className="error" role="alert">{error}</p>}
    <div className="editor__actions">
      <button type="submit" className="button button--primary" disabled={saving}>{saving ? 'Saving…' : adding ? builds && form.signup && form.recurrence === 'none' ? 'Next: the sign-up form' : 'Add event' : 'Save'}</button>
      <Link className="button" to={id ? `/events/${id}` : '/calendar'}>Cancel</Link>
    </div>
  </form>
}
