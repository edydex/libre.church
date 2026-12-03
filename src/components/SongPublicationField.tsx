'use client'
import { useDocumentInfo, useField, useFormFields } from '@payloadcms/ui'
import type { SelectFieldClientProps } from 'payload'
import { songPublicationChange, songPublicationChoice, type SongPublicationChoice } from '../lib/songPublicationChoice'
import { useWorkspaceText } from './useWorkspaceText'

const descriptions = {
  published: 'Visible in the church songbook and Heritage Songs.',
  members: 'Listed for signed-in church members in libre.church. Anyone with the song’s link can open it, to share with a home group; it is not in the website songbook, and search engines are asked not to index it.',
  unlisted: 'Available through its link. Hidden from the songbook and search.',
  private: 'Available only in the church workspace. Public links are withdrawn.',
  archived: 'Removed from the active library and public pages. Choose another option to restore it.',
}
// Who can see a song at each level: the explainer behind the ⓘ.
const LEVELS: Array<[string, boolean, boolean, boolean]> = [
  ['Published', true, true, true],
  ['Members', false, true, true],
  ['Unlisted', false, false, true],
  ['Private', false, false, false],
]

export default function SongPublicationField({ path, readOnly }: SelectFieldClientProps) {
  const t = useWorkspaceText()
  const { id } = useDocumentInfo()
  const slug = useFormFields(([fields]) => fields.slug?.value)
  const { value, setValue, showError, errorMessage } = useField<string>({ path })
  const archive = useField<string>({ path: 'status' })
  const choice = songPublicationChoice(value, archive.value)
  return <div className="heritage-song-publication">
    <label htmlFor={`field-${path}`}>{t('Songbook publication')}</label>
    <select id={`field-${path}`} disabled={Boolean(readOnly)} value={choice} onChange={event => {
      const change = songPublicationChange(event.target.value as SongPublicationChoice)
      archive.setValue(change.status)
      setValue(change.songbookVisibility)
    }}>
      {(['published', 'members', 'unlisted', 'private', 'archived'] as const).map(value => <option key={value} value={value}>{t(value[0].toUpperCase() + value.slice(1))}</option>)}
    </select>
    <p>{t(descriptions[choice])}</p>
    <details className="heritage-song-publication__help">
      <summary aria-label={t('What the levels mean')} title={t('What the levels mean')}>i</summary>
      <table>
        <thead><tr><th>{t('Level')}</th><th>{t('Website songbook')}</th><th>{t('libre.church (signed in)')}</th><th>{t('Song page link')}</th></tr></thead>
        <tbody>{LEVELS.map(([level, ...cells]) => <tr key={level}><th scope="row">{t(level)}</th>
          {cells.map((yes, index) => <td key={index} aria-label={t(yes ? 'Yes' : 'No')}>{yes ? '✓' : '—'}</td>)}</tr>)}</tbody>
      </table>
      <p>{t('Song pages ask search engines not to index them. New songs start as Members.')}</p>
    </details>
    <small>{t('Save to apply. Files and internal notes stay private.')}</small>
    {id && choice !== 'private' && choice !== 'archived' && typeof slug === 'string' && slug && <a href={`/songs/${encodeURIComponent(slug)}`} target="_blank" rel="noreferrer">{t('Open song link')} ↗</a>}
    {showError && <p role="alert">{errorMessage}</p>}
  </div>
}
