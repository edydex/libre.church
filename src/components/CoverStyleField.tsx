'use client'

import { useField, useFormFields } from '@payloadcms/ui'
import type { SelectFieldClientProps } from 'payload'
import { useEffect, useState } from 'react'
import { coverPresetPath, isCoverPreset } from '../lib/coverPresets'
import { useWorkspaceText } from './useWorkspaceText'

type Style = 'overlay' | 'above'

/** Where the event page puts the title with the cover picture, chosen by looking: each option shows this picture and title. */
export default function CoverStyleField({ path, readOnly }: SelectFieldClientProps) {
  const t = useWorkspaceText()
  const { value, setValue } = useField<Style | null>({ path })
  const cover = useFormFields(([fields]) => fields.coverImage?.value) as number | { id: number } | null | undefined
  const title = (useFormFields(([fields]) => fields.title?.value) as string | undefined) || t('Event title')
  const preset = useFormFields(([fields]) => fields.coverPreset?.value) as string | null | undefined
  const coverId = cover && typeof cover === 'object' ? cover.id : cover
  const [image, setImage] = useState<string | null>(null)
  useEffect(() => {
    if (!coverId) { setImage(null); return undefined }
    let active = true
    fetch(`/api/media/${encodeURIComponent(String(coverId))}?depth=0`, { credentials: 'same-origin' })
      .then(response => response.ok ? response.json() : null)
      .then(doc => { if (active) setImage(doc?.url || null) }).catch(() => {})
    return () => { active = false }
  }, [coverId])
  const presetImage = isCoverPreset(preset) ? coverPresetPath(preset) : null
  if (!coverId && !presetImage) return null
  const chosen: Style = value === 'above' ? 'above' : 'overlay'
  const shown = coverId ? image : presetImage
  const picture = shown ? { backgroundImage: `url("${shown}")` } : undefined
  const options: Array<[Style, string, string]> = [
    ['overlay', t('Title on the picture'), t('The picture fills the top of the page, with the title in white over it. Best for a photo with calm space at the bottom.')],
    ['above', t('Picture above the title'), t('The picture sits on its own, with the title below it. Best for a banner that already has words or a logo in it.')],
  ]
  return <div className="field-type heritage-cover-style">
    <p className="heritage-cover-style__label">{t('Title placement')}</p>
    <div className="heritage-cover-style__options" role="radiogroup" aria-label={t('Title placement')}>
      {options.map(([style, label, hint]) => <label key={style} className={`heritage-cover-style__option${chosen === style ? ' is-chosen' : ''}`}>
        <input type="radio" name="cover-style" value={style} disabled={readOnly} checked={chosen === style} onChange={() => setValue(style)} />
        {style === 'overlay'
          ? <span className="heritage-cover-style__mock heritage-cover-style__mock--overlay" style={picture}><strong>{title}</strong></span>
          : <span className="heritage-cover-style__mock heritage-cover-style__mock--above"><span style={picture} /><strong>{title}</strong></span>}
        <span className="heritage-cover-style__text"><strong>{label}</strong><small>{hint}</small></span>
      </label>)}
    </div>
  </div>
}
