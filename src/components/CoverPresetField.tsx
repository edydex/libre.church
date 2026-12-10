'use client'

import { useField, useFormFields } from '@payloadcms/ui'
import type { SelectFieldClientProps } from 'payload'
import { COVER_PRESETS, COVER_PRESET_LABELS, coverPresetPath, type CoverPreset } from '../lib/coverPresets'
import { useWorkspaceText } from './useWorkspaceText'

/** Pick one of the built-in backgrounds by looking at them; an uploaded picture, when there is one, comes first. */
export default function CoverPresetField({ path, readOnly }: SelectFieldClientProps) {
  const t = useWorkspaceText()
  const { value, setValue } = useField<CoverPreset | null>({ path })
  const uploaded = Boolean(useFormFields(([fields]) => fields.coverImage?.value))
  return <div className="field-type heritage-cover-presets">
    <p className="heritage-cover-style__label">{t('…or pick a built-in background')}</p>
    {uploaded && <p className="heritage-registration-settings__hint">{t('The uploaded picture above is used. Remove it to use one of these instead.')}</p>}
    <div className={`heritage-cover-presets__grid${uploaded ? ' is-muted' : ''}`} role="radiogroup" aria-label={t('Built-in background')}>
      <label className={`heritage-cover-presets__option${!value ? ' is-chosen' : ''}`}>
        <input type="radio" name="cover-preset" disabled={readOnly} checked={!value} onChange={() => setValue(null)} />
        <span className="heritage-cover-presets__none">{t('None')}</span>
        <small>{t('No background')}</small>
      </label>
      {COVER_PRESETS.map(preset => <label key={preset} className={`heritage-cover-presets__option${value === preset ? ' is-chosen' : ''}`}>
        <input type="radio" name="cover-preset" disabled={readOnly} checked={value === preset} onChange={() => setValue(preset)} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={coverPresetPath(preset)} alt="" loading="lazy" />
        <small>{COVER_PRESET_LABELS[preset][t.language === 'ru' ? 'ru' : 'en']}</small>
      </label>)}
    </div>
  </div>
}
