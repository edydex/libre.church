'use client'

import { useAllFormFields } from '@payloadcms/ui'
import { reduceFieldsToValues } from 'payload/shared'
import { useMemo } from 'react'
import RepeatPreview from './RepeatPreview'

/** In the event editor, under the repeat settings: what the current settings will really do. */
export default function RepeatPreviewField() {
  const [fields] = useAllFormFields()
  const event = useMemo(() => reduceFieldsToValues(fields, true) as Record<string, any>, [fields])
  return <div className="field-type"><RepeatPreview event={event} /></div>
}
