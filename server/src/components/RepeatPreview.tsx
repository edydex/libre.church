'use client'

import { useMemo } from 'react'
import { canonicalTimeZone, localDate } from '../../packages/calendar-core/index.js'
import { nextDates, repeatSummary } from '../lib/repeatWording'
import { useWorkspaceText } from './useWorkspaceText'

/** "Repeats every month, on the first Saturday." plus the next dates it will really have. */
export default function RepeatPreview({ event }: { event: Record<string, any> }) {
  const t = useWorkspaceText()
  const zone = canonicalTimeZone(event.timeZone) || 'UTC'
  const dates = useMemo(() => {
    try { return nextDates(event, localDate(Date.now(), zone)) } catch { return [] }
  }, [event, zone])
  if (!event.recurrence || event.recurrence === 'none') return null
  const startDate = event.startsAt && Number.isFinite(Date.parse(event.startsAt)) ? localDate(event.startsAt, zone) : ''
  const summary = repeatSummary({ startDate, recurrence: event.recurrence, interval: Number(event.repeatInterval) || 1, pattern: event.monthlyPattern || 'date' }, t.language)
  const format = new Intl.DateTimeFormat(t.language === 'ru' ? 'ru-RU' : 'en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: zone })
  return <div className="heritage-repeat-preview" role="status">
    {summary && <p><strong>{summary}</strong></p>}
    {dates.length > 0
      ? <p>{t('Next dates:')} {dates.map((item, index) => <span key={item.instanceId}>{index > 0 && ' · '}
          <span className={item.cancelled ? 'heritage-repeat-preview__cancelled' : undefined}>{format.format(new Date(item.startsAt))}{item.cancelled ? ` (${t('cancelled')})` : ''}</span></span>)}</p>
      : startDate && <p>{t('No more dates. Check “Repeat until”.')}</p>}
  </div>
}
