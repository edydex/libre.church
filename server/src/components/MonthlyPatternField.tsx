'use client'

import { FieldDescription, FieldError, FieldLabel, useField, useFormFields } from '@payloadcms/ui'
import { mergeFieldStyles } from '@payloadcms/ui/shared'
import type { SelectFieldClientProps } from 'payload'
import { canonicalTimeZone, localDate } from '../../packages/calendar-core/index.js'
import { monthlyPatternLabel, patternFits } from '../lib/repeatWording'
import { useWorkspaceText } from './useWorkspaceText'

type Pattern = 'date' | 'weekday' | 'last-weekday'
const PATTERNS: Pattern[] = ['date', 'weekday', 'last-weekday']

/** "Each month on: The first Saturday", named from the event's first date instead of an example. */
export default function MonthlyPatternField({ field, path, readOnly }: SelectFieldClientProps) {
  const t = useWorkspaceText()
  const { value, setValue, showError, errorMessage, disabled } = useField<Pattern | null>({ path })
  const startsAt = useFormFields(([fields]) => fields.startsAt?.value as string | undefined)
  const zone = useFormFields(([fields]) => fields.timeZone?.value as string | undefined)
  const locked = Boolean(readOnly || disabled)
  const id = `field-${path.replace(/\./g, '__')}`
  const startDate = startsAt && Number.isFinite(Date.parse(startsAt)) ? localDate(startsAt, canonicalTimeZone(zone) || 'UTC') : ''
  const current: Pattern = PATTERNS.includes(value as Pattern) ? value as Pattern : 'date'
  // A saved choice that no longer fits the first date stays listed, so nothing changes without the editor seeing it.
  const choices = startDate ? PATTERNS.filter(pattern => pattern === current || patternFits(startDate, pattern)) : PATTERNS
  return <div className={['field-type', 'select', 'heritage-time-zone', showError && 'error', locked && 'read-only'].filter(Boolean).join(' ')} style={mergeFieldStyles(field)}>
    <FieldLabel htmlFor={id} label={field.label} path={path} required={field.required} />
    <div className="field-type__wrap">
      <FieldError path={path} showError={showError} message={errorMessage} />
      <select id={id} value={current} disabled={locked} onChange={event => setValue(event.target.value as Pattern)}>
        {choices.map(pattern => <option key={pattern} value={pattern}>
          {startDate ? monthlyPatternLabel(startDate, pattern, t.language) : t(pattern === 'date' ? 'The same date each month' : pattern === 'weekday' ? 'The same weekday of that week' : 'The last such weekday')}
        </option>)}
      </select>
    </div>
    <FieldDescription description={field.admin?.description} path={path} />
  </div>
}
