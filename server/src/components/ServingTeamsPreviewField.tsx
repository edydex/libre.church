'use client'

import { useAllFormFields } from '@payloadcms/ui'
import { reduceFieldsToValues } from 'payload/shared'
import { useEffect, useMemo, useState } from 'react'
import { canonicalTimeZone, localDate } from '../../packages/calendar-core/index.js'
import { nextDates } from '../lib/repeatWording'
import { refId, servingRows, usualTeams, type EventRecord } from '../lib/serving'
import { useWorkspaceText } from './useWorkspaceText'

/** Under the event's serving teams: which team serves on each of the next dates, so turns can be checked before saving. */
export default function ServingTeamsPreviewField() {
  const t = useWorkspaceText()
  const [fields] = useAllFormFields()
  const event = useMemo(() => reduceFieldsToValues(fields, true) as Record<string, any>, [fields])
  const [names, setNames] = useState<Map<number, string>>(new Map())
  const wanted = useMemo(() => [...new Set((event.servingTeams || []).flatMap((row: { teams?: unknown[] }) => (row.teams || []).map(value => refId(value as number))).filter(Boolean))] as number[], [event.servingTeams])
  const key = wanted.join(',')
  useEffect(() => {
    if (!key) return
    let active = true
    fetch(`/api/teams?depth=0&limit=100&where[id][in]=${key}&select[name]=true`, { credentials: 'include', cache: 'no-store' })
      .then(response => response.ok ? response.json() : { docs: [] })
      .then(result => { if (active) setNames(new Map((result.docs || []).map((team: { id: number; name: string }) => [team.id, team.name]))) })
      .catch(() => {})
    return () => { active = false }
  }, [key])
  const zone = canonicalTimeZone(event.timeZone) || 'UTC'
  const record = { ...event, id: Number(event.id) || 0 } as EventRecord
  const dates = useMemo(() => {
    if (!event.startsAt || !Number.isFinite(Date.parse(event.startsAt))) return []
    try {
      const today = localDate(Date.now(), zone)
      return event.recurrence && event.recurrence !== 'none'
        ? nextDates(event, today, 6).filter(item => !item.cancelled).map(item => localDate(String(item.startsAt), zone))
        : [localDate(event.startsAt, zone)]
    } catch { return [] }
  }, [event, zone])
  if (!servingRows(record).length || !dates.length) return null
  const format = new Intl.DateTimeFormat(t.language === 'ru' ? 'ru-RU' : 'en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
  return <div className="field-type heritage-repeat-preview" role="status">
    <p><strong>{t('Who serves on the next dates:')}</strong></p>
    <ul className="heritage-serving-preview">
      {dates.map(date => <li key={date}>
        <span>{format.format(new Date(`${date}T12:00:00Z`))}</span>{' — '}
        {usualTeams(record, date).map(id => names.get(id) || t('Team')).join(', ')}
      </li>)}
    </ul>
  </div>
}
