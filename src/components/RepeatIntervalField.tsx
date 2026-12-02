'use client'

import { FieldError, useField, useFormFields } from '@payloadcms/ui'
import { mergeFieldStyles } from '@payloadcms/ui/shared'
import type { NumberFieldClientProps } from 'payload'
import { useWorkspaceText } from './useWorkspaceText'

/**
 * "Repeat every [1] month". It is a gap between dates, not a count of repeats, so the
 * sentence says so; scrolling the page over the box never changes it.
 */
export default function RepeatIntervalField({ field, path, readOnly }: NumberFieldClientProps) {
  const t = useWorkspaceText()
  const { value, setValue, showError, errorMessage, disabled } = useField<number | null>({ path })
  const recurrence = useFormFields(([fields]) => fields.recurrence?.value as string | undefined)
  const locked = Boolean(readOnly || disabled)
  const id = `field-${path.replace(/\./g, '__')}`
  const count = Math.max(1, Number(value) || 1)
  const weekly = recurrence === 'weekly'
  const unit = t.language === 'ru' ? (weekly ? 'нед.' : 'мес.')
    : weekly ? (count === 1 ? 'week' : 'weeks') : (count === 1 ? 'month' : 'months')
  return <div className={['field-type', 'number', 'heritage-repeat-every', showError && 'error', locked && 'read-only'].filter(Boolean).join(' ')} style={mergeFieldStyles(field)}>
    <label className="field-label" htmlFor={id}>{t('Repeat every')}</label>
    <div className="field-type__wrap">
      <FieldError path={path} showError={showError} message={errorMessage} />
      <span className="heritage-repeat-every__row">
        <input id={id} type="number" min={1} max={52} step={1} inputMode="numeric" disabled={locked} value={value ?? 1}
          onWheel={event => event.currentTarget.blur()}
          onChange={event => setValue(event.target.value === '' ? null : Math.max(1, Math.min(52, Math.round(Number(event.target.value)))))} />
        <span>{unit}</span>
      </span>
    </div>
    <p className="field-description">{t(weekly
      ? '1 means every week, 2 every other week. It is not a number of times: to stop, set “Repeat until”.'
      : '1 means every month, 2 every other month. It is not a number of times: to stop, set “Repeat until”.')}</p>
  </div>
}
