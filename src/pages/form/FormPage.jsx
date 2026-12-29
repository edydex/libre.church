import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import EventDetails from '../../../vendor/calendar-ui/EventDetails.jsx'
import RegistrationForm from '../../../vendor/calendar-ui/RegistrationForm.jsx'
import { addChildren, emptyForm } from '../../../vendor/calendar-ui/formEditing.js'
import { churchApi } from '../../lib/church.js'
import { clearCache, onPullRefresh } from '../../lib/cache.js'
import { useFormDraft } from '../../lib/formDraft.js'
import { failureText } from '../../lib/toast.js'
import { themeImage } from '../ThemePicker.jsx'
import FormQuestions from './FormQuestions.jsx'
import FormSettings, { Tools } from './FormSettings.jsx'

// An event's sign-up form, built in the app: its questions, its settings, and a preview that works like
// the real form. Nothing changes for visitors until Save. The church workspace edits the same form.

const TABS = [['', 'Questions'], ['settings', 'Form settings'], ['preview', 'Preview']]

/** What a new form can start from. */
function Start({ begin, zeffy }) {
  return <div className="form-start">
    <p>{zeffy ? 'People sign up for this event on Zeffy. A form made here takes its place.' : 'People will sign up on the event page. What should the form start with?'}</p>
    <button type="button" className="form-choice" onClick={() => begin(emptyForm())}>
      <strong>A simple form</strong><span>Name, email, and how many people are coming. Add your own questions next.</span></button>
    <button type="button" className="form-choice" onClick={() => begin(addChildren(emptyForm()))}>
      <strong>A children’s event</strong><span>For a camp or club: the parent, each child’s name, age, gender, allergies and medications, who may pick up, and permission.</span></button>
  </div>
}

/** The event page with the form as it is now, on its theme. The church's server answers the form without saving or sending anything. */
function Preview({ form, theme, eventId }) {
  const [run, setRun] = useState(0)
  const [problem, setProblem] = useState('')
  const load = useCallback(async path => {
    const result = await churchApi(path)
    return { ...result, event: { ...result.event, url: null, zeffyUrl: null, theme, themeImage: themeImage(theme) } }
  }, [theme])
  const api = useCallback(async (path, { method = 'GET', body } = {}) => {
    if (method !== 'GET' && !/\/registration$/.test(path)) return { ok: false, status: 400, data: { error: 'This is a preview: nothing is sent.' } }
    try { return { ok: true, status: 200, data: await churchApi('community/manage/form-preview', { method: 'POST', body: { form, ...(method === 'GET' ? {} : { submission: body }) } }) } }
    catch (error) {
      if (method === 'GET') setProblem(failureText(error))
      return { ok: false, status: error.status || 0, data: { error: error.message, field: error.field } }
    }
  }, [form])
  if (problem) return <p className="error" role="alert">Fix this first to see the form: {problem}</p>
  return <div className="form-preview">
    <p className="muted editor__hint">Try it: this is how the event page looks and the form works. Nothing is sent. <button type="button" className="export__link" onClick={() => setRun(run + 1)}>Start over</button></p>
    <div className="form-preview__page"><EventDetails key={run} eventId={eventId} load={load} renderActions={() => <RegistrationForm eventId="preview" api={api} openUrl={() => {}} />} /></div>
  </div>
}

export default function FormPage() {
  const { id, tab = '' } = useParams()
  const [view, setView] = useState(null)
  const [error, setError] = useState('')
  const [problem, setProblem] = useState('')
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState(false)
  // Which question or part is open, kept while looking at the other tabs.
  const [open, setOpen] = useState(null)
  const [language, setLanguage] = useState(null)
  const { form, dirty, start, change: keep, undo, redo, discard } = useFormDraft(id)
  const path = `community/manage/events/${encodeURIComponent(id)}`
  const change = (next, key) => { setDone(false); setProblem(''); keep(next, key) }

  const show = useCallback(result => { setView(result); start(result.form) }, [start])
  useEffect(() => {
    let live = true
    churchApi(path).then(result => live && show(result), reason => live && setError(failureText(reason)))
    return () => { live = false }
  }, [path, show])
  // Someone else may have changed it; what is typed here and not saved stays.
  useEffect(() => dirty ? undefined : onPullRefresh(() => churchApi(path).then(show, () => {})), [path, dirty, show])
  useEffect(() => {
    if (!dirty) return undefined
    const stay = event => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', stay)
    return () => window.removeEventListener('beforeunload', stay)
  }, [dirty])
  useEffect(() => { window.scrollTo(0, 0) }, [tab])

  const back = <Link to={`/events/${id}`}>← Back to the event</Link>
  if (error) return <section className="stack">{back}<p className="error" role="alert">{error}</p></section>
  if (!view) return <section className="stack">{back}<p className="muted">Loading…</p></section>
  const head = <>{back}<div><h1 className="signups__title">Sign-up form</h1><p className="muted signups__summary">{view.event.title}</p></div></>
  if (!view.can.edit) return <section className="stack">{head}<p>Only people with “Events” and this event’s organizers change its form.</p></section>
  if (!view.builds) return <section className="stack">{head}<p>This church’s server needs an update before forms can be built here.{view.workspaceUrl && <> <a href={view.workspaceUrl} target="_blank" rel="noopener noreferrer">Open the form in the church workspace</a></>}</p></section>
  if (view.event.recurrence !== 'none') return <section className="stack">{head}<p>Sign-up forms work only on events that do not repeat. Add a separate event for the date people sign up for.</p></section>

  // The theme is the event's, not the form's: it is kept beside the unsaved form only once it is changed.
  const { coverPreset, ...built } = form ?? {}
  const theme = coverPreset === undefined ? view.event.coverPreset ?? null : coverPreset
  const setTheme = next => change(next === (view.event.coverPreset ?? null) ? built : { ...built, coverPreset: next })
  const save = async () => {
    setSaving(true); setProblem('')
    try {
      const result = await churchApi(path, { method: 'PATCH', body: { form: built, ...(coverPreset === undefined ? {} : { coverPreset }) } })
      clearCache()
      show(result); setDone(true)
    } catch (reason) { setProblem(failureText(reason)) } finally { setSaving(false) }
  }
  // A server from before overnight check-in would not keep the choice.
  const nights = Boolean(view.overnight && view.event.ends && view.event.ends.slice(0, 10) > view.event.starts.slice(0, 10))
  const writing = language ?? form?.language ?? 'en'
  const bar = (dirty || done || undo || redo) && <div className="form-bar">
    {problem && <p className="error" role="alert">{problem}</p>}
    <div className="form-bar__row">
      <button type="button" className="button button--primary" disabled={saving || !dirty} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</button>
      <span className="muted" role="status">{saving ? '' : dirty ? 'Not saved' : done ? 'Saved' : ''}</span>
      <span className="form-bar__steps">
        {dirty && <button type="button" className="export__link" onClick={() => window.confirm('Discard what you changed since the last save?') && discard()}>Discard</button>}
        <button type="button" className="button" aria-label="Undo" title="Undo" disabled={!undo} onClick={undo ?? undefined}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 7 4 12l5 5M4 12h11a5 5 0 0 1 0 10h-2" /></svg></button>
        <button type="button" className="button" aria-label="Redo" title="Redo" disabled={!redo} onClick={redo ?? undefined}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 7 5 5-5 5M20 12H9a5 5 0 0 0 0 10h2" /></svg></button>
      </span>
    </div>
  </div>
  // On Zeffy, only the pages for organizers are chosen here.
  if (!form || (view.zeffy && !form.enabled)) return <section className="stack editor form-builder">{head}
    <Start zeffy={view.zeffy} begin={next => { change({ ...next, tools: form?.tools ?? [] }); setOpen(null) }} />
    {view.zeffy && <Tools form={form ?? { ...emptyForm(), enabled: false }} change={change} nights={nights} />}
    {bar}
  </section>
  return <section className="stack editor form-builder">
    {head}
    <nav className="segments people-nav" aria-label="Sign-up form">
      {TABS.map(([key, label]) => <Link key={key} replace to={`/events/${encodeURIComponent(id)}/form${key && `/${key}`}`} aria-current={tab === key ? 'page' : undefined}
        className={`segments__item${tab === key ? ' segments__item--on' : ''}`}>{label}</Link>)}
    </nav>
    {!form.enabled && <p className="form-off">Sign-up is turned off, so the form is not on the event page. <button type="button" className="export__link" onClick={() => change({ ...form, enabled: true })}>Turn it on</button></p>}
    {tab === 'preview' ? <Preview form={built} theme={theme} eventId={id} />
      : tab === 'settings' ? <FormSettings form={form} change={change} zone={view.event.timeZone} language={writing} setLanguage={setLanguage} stripe={view.onlinePayments} theme={theme} setTheme={setTheme} nights={nights} />
        : <FormQuestions form={form} change={change} language={writing} setLanguage={setLanguage} open={open} setOpen={setOpen} stripe={view.onlinePayments} />}
    {bar}
  </section>
}
