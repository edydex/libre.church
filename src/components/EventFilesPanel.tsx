'use client'

import { useAllFormFields, useDocumentInfo } from '@payloadcms/ui'
import { reduceFieldsToValues } from 'payload/shared'
import { useMemo } from 'react'
import { canonicalTimeZone, localDate } from '../../packages/calendar-core/index.js'
import { nextDates } from '../lib/repeatWording'
import EventFilesManager from './EventFilesManager'
import { useWorkspaceText } from './useWorkspaceText'

/** The event page's Files tab. On a repeating event a file can belong to one of its next dates. */
export default function EventFilesPanel() {
  const t = useWorkspaceText()
  const { id } = useDocumentInfo()
  const [fields] = useAllFormFields()
  const event = useMemo(() => reduceFieldsToValues(fields, true) as Record<string, any>, [fields])
  const repeats = Boolean(event.recurrence && event.recurrence !== 'none')
  const zone = canonicalTimeZone(event.timeZone) || 'UTC'
  const dates = useMemo(() => {
    if (!repeats) return [] as string[]
    try { return nextDates(event, localDate(Date.now(), zone), 12).map(item => item.date as string) } catch { return [] }
  }, [event, repeats, zone])
  if (!id) return <div className="field-type heritage-event-files"><p>{t('Save the event first, then add files here.')}</p></div>
  return <div className="field-type"><EventFilesManager eventId={id} repeats={repeats} dates={dates} /></div>
}
