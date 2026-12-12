'use client'
import { useConfig, useField } from '@payloadcms/ui'
import type { TextFieldClientProps } from 'payload'
import { useEffect, useState } from 'react'
import { MAX_SONG_CATEGORY_LENGTH, SONG_CATEGORIES, normalizeSongTags } from '../lib/songTags'
import { useWorkspaceText } from './useWorkspaceText'

/** A song's categories: the church's own (Communal, Choir, Solo and Youth to start) to tick, or a new one. */
export default function SongCategoryField({ path, readOnly }: TextFieldClientProps) {
  const t = useWorkspaceText()
  const { config } = useConfig()
  const { value, setValue, showError, errorMessage, disabled } = useField<string[]>({ path })
  const locked = Boolean(readOnly || disabled)
  const chosen = normalizeSongTags(value)
  const [known, setKnown] = useState<string[]>([...SONG_CATEGORIES])
  const [adding, setAdding] = useState('')
  useEffect(() => {
    // The categories other songs of the church already use.
    const controller = new AbortController()
    fetch(`${config.routes.api}/songs?depth=0&pagination=false&select[tags]=true`, { credentials: 'same-origin', signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(result => { if (result?.docs) setKnown(normalizeSongTags([...SONG_CATEGORIES, ...result.docs.flatMap((song: { tags?: unknown }) => Array.isArray(song.tags) ? song.tags : [])])) })
      .catch(() => {})
    return () => controller.abort()
  }, [config.routes.api])
  const names = normalizeSongTags([...known, ...chosen])
  const toggle = (name: string) => setValue(chosen.includes(name) ? chosen.filter(other => other !== name) : [...chosen, name])
  const add = () => {
    const name = normalizeSongTags([adding])[0]
    if (!name) return
    const existing = names.find(other => other.toLocaleLowerCase() === name.toLocaleLowerCase()) ?? name
    if (!chosen.includes(existing)) setValue([...chosen, existing])
    setAdding('')
  }
  return <fieldset className="heritage-song-categories" disabled={locked}>
    <legend>{t('Category')}</legend>
    <div className="heritage-song-categories__choices">
      {names.map(name => <label key={name}><input type="checkbox" checked={chosen.includes(name)} onChange={() => toggle(name)} /> {name}</label>)}
    </div>
    <div className="heritage-song-categories__add">
      <input aria-label={t('New category')} placeholder={t('New category')} maxLength={MAX_SONG_CATEGORY_LENGTH} value={adding}
        onChange={event => setAdding(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); add() } }} />
      <button type="button" className="btn btn--style-secondary btn--size-small" disabled={!adding.trim()} onClick={add}>{t('Add')}</button>
    </div>
    {showError && <p role="alert">{errorMessage}</p>}
  </fieldset>
}
