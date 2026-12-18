'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { leaderIds, sortGroups, upcomingMeetingDates, weekStatus, type GroupWeekRecord, type HomeGroupRecord, type MeetingStatus } from '../lib/homeGroups'
import type { PersonRecord } from '../lib/peopleProfiles'
import { formatServiceDay } from '../lib/serving'
import { useWorkspaceText } from './useWorkspaceText'

export type HomeGroupsData = { groups: HomeGroupRecord[]; weeks: GroupWeekRecord[]; today: string }

async function post(path: string, body: unknown) {
  const response = await fetch(path, { method: 'POST', credentials: 'include', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const value = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(value.error || 'Something went wrong. Please try again.')
  return value
}

const WEEKDAY_NAMES: Record<string, string> = { sunday: 'Sunday', monday: 'Monday', tuesday: 'Tuesday', wednesday: 'Wednesday', thursday: 'Thursday', friday: 'Friday', saturday: 'Saturday' }
const AUDIENCE_NAMES: Record<string, string> = { all: 'For everyone', 'young-adults': 'Young adults', teens: 'Teens' }

/** Home groups on the People page: leaders, the next meetings and each week's answer. */
export default function HomeGroupsPanel({ data, people }: { data: HomeGroupsData; people: PersonRecord[] }) {
  const t = useWorkspaceText()
  const router = useRouter()
  const [refreshing, startRefresh] = useTransition()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [notes, setNotes] = useState<Record<string, string>>({})
  const personById = new Map(people.map(person => [person.id, person]))
  const groups = sortGroups(data.groups)
  const working = busy || refreshing

  const run = async (work: () => Promise<string | null>) => {
    setBusy(true)
    try {
      const text = await work()
      setMessage(text ? { kind: 'ok', text } : null)
      startRefresh(() => router.refresh())
    } catch (error) {
      setMessage({ kind: 'error', text: t(error instanceof Error ? error.message : 'Something went wrong. Please try again.') })
    } finally { setBusy(false) }
  }

  const answer = (group: HomeGroupRecord, date: string, status: MeetingStatus | null, note: string) => run(async () => {
    await post(`/api/community/groups/${group.id}/week`, { date, status, note })
    return null
  })

  const copyLink = (personId: number) => run(async () => {
    const result = await post('/api/community/serving/link', { personId })
    try { await navigator.clipboard.writeText(result.url) } catch { window.prompt(t('Copy this private link:'), result.url); return null }
    return t('Link for {name} copied. They use it to say each week whether the group meets.', { name: result.name })
  })

  return <section className="heritage-home-groups">
    <div className="heritage-home-groups__heading">
      <p>{t('Leaders say each week whether their group meets, from their private link. The church website shows the answer and their note, never phone numbers or addresses.')}</p>
      <Link className="heritage-people__invite" href="/admin/collections/home-groups/create">{t('Add home group')}</Link>
    </div>
    {message && <p className={`heritage-home-groups__message heritage-home-groups__message--${message.kind}`} role={message.kind === 'error' ? 'alert' : 'status'}>{message.text}</p>}
    {groups.length === 0 && <p className="heritage-serving__empty">{t('No home groups yet. Add one for each group in the bulletin.')}</p>}
    <div className="heritage-directory__households">
      {groups.map(group => {
        const leaders = leaderIds(group).map(id => personById.get(id)).filter((person): person is PersonRecord => Boolean(person))
        return <article key={group.id} className="heritage-home-groups__card">
          <header>
            <div>
              <small>{t(WEEKDAY_NAMES[group.weekday])}{group.audience && group.audience !== 'all' ? ` · ${t(AUDIENCE_NAMES[group.audience])}` : ''}</small>
              <h2>{group.name}</h2>
            </div>
            <Link href={`/admin/collections/home-groups/${group.id}`}>{t('Edit')}</Link>
          </header>
          {(group.active === false || group.showOnWebsite === false) && <p className="heritage-home-groups__flags">
            {group.active === false ? t('On a break') : ''}{group.active === false && group.showOnWebsite === false ? ' · ' : ''}{group.showOnWebsite === false ? t('Not on the website') : ''}
          </p>}
          <ul className="heritage-home-groups__leaders">
            {leaders.map(person => <li key={person.id}>
              <span><strong>{person.fullName}</strong><small>{[person.phone, person.email].filter(Boolean).join(' · ') || t('No email or phone')}</small></span>
              <button type="button" disabled={working} onClick={() => void copyLink(person.id)}>{t('Copy link')}</button>
            </li>)}
          </ul>
          <ul className="heritage-home-groups__weeks">
            {upcomingMeetingDates(group.weekday, data.today || new Date().toISOString().slice(0, 10), 3).map(date => {
              const week = weekStatus(group.id, date, data.weeks)
              const key = `${group.id}:${date}`
              const note = notes[key] ?? week.note ?? ''
              return <li key={date} className={`heritage-home-groups__week heritage-home-groups__week--${week.status}`}>
                <div className="heritage-home-groups__week-line">
                  <strong>{formatServiceDay(date, t.language)}</strong>
                  <span>{week.status === 'meeting' ? t('Meeting') : week.status === 'not-meeting' ? t('No meeting') : t('Not answered yet')}</span>
                  <span className="heritage-serving__controls">
                    <button type="button" disabled={working} aria-pressed={week.status === 'meeting'} onClick={() => void answer(group, date, 'meeting', note)}>✓</button>
                    <button type="button" disabled={working} aria-pressed={week.status === 'not-meeting'} onClick={() => void answer(group, date, 'not-meeting', note)}>✕</button>
                    {week.status !== 'unknown' && <button type="button" disabled={working} aria-label={t('Clear')} onClick={() => void answer(group, date, null, '')}>↺</button>}
                  </span>
                </div>
                {week.status !== 'unknown' && <div className="heritage-home-groups__note">
                  <input value={note} maxLength={140} placeholder={t('Public note, for example: Pavel’s house, 7pm')}
                    onChange={event => setNotes(current => ({ ...current, [key]: event.target.value }))} />
                  {note !== (week.note || '') && <button type="button" disabled={working} onClick={() => void answer(group, date, week.status as MeetingStatus, note)}>{t('Save')}</button>}
                </div>}
              </li>
            })}
          </ul>
        </article>
      })}
    </div>
  </section>
}

