'use client'

import { useField } from '@payloadcms/ui'
import type { SelectFieldClientProps } from 'payload'
import { COVER_PRESETS, COVER_PRESET_LABELS, coverPresetPath, type CoverPreset } from '../lib/coverPresets'
import { useWorkspaceText } from './useWorkspaceText'

/** The page theme, picked by looking: the whole event page sits on it, with the event in a glass card on top. */
export default function CoverPresetField({ path, readOnly }: SelectFieldClientProps) {
  const t = useWorkspaceText()
  const { value, setValue } = useField<CoverPreset | null>({ path })
  return <div className="field-type heritage-cover-presets">
    <p className="heritage-cover-style__label">{t('Page theme')}</p>
    <p className="heritage-registration-settings__hint">{t('The whole event page sits on the theme, with the event in a glass card on top. Without a cover picture, the title stands on the theme.')}</p>
    <div className="heritage-cover-presets__grid" role="radiogroup" aria-label={t('Page theme')}>
      <label className={`heritage-cover-presets__option${!value ? ' is-chosen' : ''}`}>
        <input type="radio" name="cover-preset" disabled={readOnly} checked={!value} onChange={() => setValue(null)} />
        <span className="heritage-cover-presets__none">{t('None')}</span>
        <small>{t('Plain page')}</small>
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
