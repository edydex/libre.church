'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { usePublicLanguage } from './eventRegistrationText'
import { homeGroupText, meetingDay } from './homeGroupText'

type Group = { id: number; name: string; weekday: string; audience: string; description: string | null; leaders: string[]
  next: { date: string; status: 'meeting' | 'not-meeting' | 'unknown'; note: string | null } }

const WEEKDAY_INDEX = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

function VisitForm({ group, language, onDone }: { group: Group; language: string; onDone: () => void }) {
  const text = homeGroupText(language)
  const [form, setForm] = useState({ name: '', contact: '', message: '', website: '' })
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle')
  const [error, setError] = useState('')
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setState('sending'); setError('')
    try {
      const response = await fetch(`/api/community/groups/${group.id}/visit`, { method: 'POST', credentials: 'omit', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, language }) })
      const value = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(value.error || text.failed)
      setState('sent')
    } catch (reason) { setError(reason instanceof Error ? reason.message : text.failed); setState('idle') }
  }
  if (state === 'sent') return <p className="home-groups__sent" role="status">{text.sent}</p>
  return <form className="home-groups__visit" onSubmit={submit}>
    <label>{text.name}<input required maxLength={100} value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} /></label>
    <label>{text.contact}<input required maxLength={200} value={form.contact} onChange={event => setForm({ ...form, contact: event.target.value })} /></label>
    <label>{text.message}<textarea rows={2} maxLength={1000} value={form.message} onChange={event => setForm({ ...form, message: event.target.value })} /></label>
    <label className="home-groups__trap" aria-hidden="true">Website<input tabIndex={-1} autoComplete="off" value={form.website} onChange={event => setForm({ ...form, website: event.target.value })} /></label>
    {error && <p role="alert" className="home-groups__error">{error}</p>}
    <div className="button-row">
      <button type="submit" className="button button--primary" disabled={state === 'sending'}>{state === 'sending' ? text.sending : text.send}</button>
      <button type="button" className="button" onClick={onDone}>{text.cancel}</button>
    </div>
    <small>{text.privacy}</small>
  </form>
}

/** The website's list of home groups, with this week's answer from each leader. */
export default function PublicHomeGroups() {
  const [language, setLanguage, languages] = usePublicLanguage()
  const text = homeGroupText(language)
  const [groups, setGroups] = useState<Group[] | null>(null)
  const [error, setError] = useState('')
  const [visiting, setVisiting] = useState<number | null>(null)
  useEffect(() => {
    fetch('/api/community/groups', { cache: 'no-store', credentials: 'omit' }).then(async response => {
      const value = await response.json()
      if (!response.ok) throw new Error(value.error || '')
      setGroups(value.groups)
    }).catch(() => setError(text.failed))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return <section className="home-groups">
    <div className="serving-page__languages" role="group" aria-label="Language">
      {languages.map(code => <button key={code} type="button" aria-pressed={code === language} onClick={() => setLanguage(code)}>{homeGroupText(code).languageName}</button>)}
    </div>
    <div className="page-heading"><h1>{text.title}</h1><p>{text.intro}</p></div>
    {!groups && !error && <p role="status">{text.loading}</p>}
    {error && <p role="alert">{error}</p>}
    {groups && groups.length === 0 && <p className="empty-state">{text.none}</p>}
    <div className="home-groups__list">
      {groups?.map(group => {
        const day = meetingDay(group.next.date, language)
        const status = group.next.status
        return <article key={group.id} className={`home-groups__card home-groups__card--${status}`}>
          <header>
            <p className="eyebrow">{text.weekdays[WEEKDAY_INDEX.indexOf(group.weekday)]}{group.audience !== 'all' ? ` · ${text.audiences[group.audience]}` : ''}</p>
            <h2>{group.name}</h2>
          </header>
          {group.leaders.length > 0 && <p className="home-groups__leaders">{text.leaders(group.leaders.join(', '))}</p>}
          {group.description && <p>{group.description}</p>}
          <p className="home-groups__status" role="status">
            <span aria-hidden="true">{status === 'meeting' ? '●' : status === 'not-meeting' ? '✕' : '○'}</span>{' '}
            {status === 'meeting' ? text.meeting(day) : status === 'not-meeting' ? text.notMeeting(day) : text.unknown(day)}
            {group.next.note && <span className="home-groups__note"> — {group.next.note}</span>}
          </p>
          {visiting === group.id
            ? <VisitForm group={group} language={language} onDone={() => setVisiting(null)} />
            : <button type="button" className="button" onClick={() => setVisiting(group.id)}>{text.visit}</button>}
        </article>
      })}
    </div>
  </section>
}
