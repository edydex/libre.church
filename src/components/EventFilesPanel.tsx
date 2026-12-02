'use client'

import { useAllFormFields, useDocumentInfo } from '@payloadcms/ui'
import { reduceFieldsToValues } from 'payload/shared'
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { canonicalTimeZone, localDate } from '../../packages/calendar-core/index.js'
import { EVENT_FILE_MAX_BYTES, EVENT_FILE_TYPES, readableSize, type EventFileVisibility } from '../lib/eventFileRules'
import { nextDates } from '../lib/repeatWording'
import { useWorkspaceText } from './useWorkspaceText'

type FileRow = { id: number; title: string | null; filename: string; filesize: number; mimeType: string; visibility: EventFileVisibility; date: string | null; url?: string }
const VISIBILITY: Record<EventFileVisibility, string> = {
  event: 'Everyone who can see the event', members: 'Church members', leaders: 'Leaders and administrators', private: 'Private: me and administrators',
}

async function api(path: string, init?: RequestInit) {
  const response = await fetch(`/api/${path}`, { credentials: 'same-origin', cache: 'no-store', ...init })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(result.errors?.[0]?.data?.errors?.[0]?.message || result.errors?.[0]?.message || result.error || 'Could not save. Please try again.')
  return result
}

/** The event page's Files tab: add files, and choose who may download each one and on which date. */
export default function EventFilesPanel() {
  const t = useWorkspaceText()
  const { id } = useDocumentInfo()
  const [fields] = useAllFormFields()
  const event = useMemo(() => reduceFieldsToValues(fields, true) as Record<string, any>, [fields])
  const repeats = Boolean(event.recurrence && event.recurrence !== 'none')
  const [rows, setRows] = useState<FileRow[] | null>(null)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [visibility, setVisibility] = useState<EventFileVisibility>('event')
  const [date, setDate] = useState('')
  const [dragging, setDragging] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    if (!id) return
    try { setRows((await api(`event-files?where[event][equals]=${encodeURIComponent(String(id))}&limit=200&depth=0&sort=createdAt`)).docs) }
    catch (reason) { setError(t((reason as Error).message)) }
  }, [id, t])
  useEffect(() => { void load() }, [load])

  // For a repeating event: "Every date" or one of its next dates (this Sunday's lesson).
  const zone = canonicalTimeZone(event.timeZone) || 'UTC'
  const dates = useMemo(() => {
    if (!repeats) return [] as string[]
    try { return nextDates(event, localDate(Date.now(), zone), 12).map(item => item.date as string) } catch { return [] }
  }, [event, repeats, zone])
  const dateLabel = (value: string) => new Intl.DateTimeFormat(t.language === 'ru' ? 'ru-RU' : 'en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${value}T12:00:00Z`))
  const dateChoices = (current: string | null) => [...new Set([...(current ? [current] : []), ...dates])].sort()

  const upload = async (list: FileList | File[]) => {
    const files = [...list]
    if (!files.length || !id) return
    setError('')
    for (const [index, file] of files.entries()) {
      if (file.size > EVENT_FILE_MAX_BYTES) { setError(t('{name} is larger than 50 MB.', { name: file.name })); continue }
      if (file.type && !EVENT_FILE_TYPES.includes(file.type)) { setError(t('{name} is not a document, picture, audio or video file.', { name: file.name })); continue }
      setStatus(t('Uploading {current} of {total}…', { current: index + 1, total: files.length }))
      const body = new FormData()
      body.append('file', file)
      body.append('_payload', JSON.stringify({ event: id, visibility, date: repeats && date ? date : null }))
      try { await api('event-files', { method: 'POST', body }) } catch (reason) { setError(`${file.name}: ${t((reason as Error).message)}`) }
    }
    setStatus('')
    if (input.current) input.current.value = ''
    await load()
  }
  const change = async (row: FileRow, data: Partial<FileRow>) => {
    setRows(current => current?.map(item => item.id === row.id ? { ...item, ...data } : item) ?? null)
    try { await api(`event-files/${row.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }) }
    catch (reason) { setError(t((reason as Error).message)); void load() }
  }
  const remove = async (row: FileRow) => {
    if (!window.confirm(t('Delete {name}? People will no longer be able to download it.', { name: row.title || row.filename }))) return
    try { await api(`event-files/${row.id}`, { method: 'DELETE' }); setRows(current => current?.filter(item => item.id !== row.id) ?? null) }
    catch (reason) { setError(t((reason as Error).message)) }
  }
  const drop = (event: DragEvent) => { event.preventDefault(); setDragging(false); void upload(event.dataTransfer.files) }

  if (!id) return <div className="field-type heritage-event-files"><p>{t('Save the event first, then add files here.')}</p></div>
  return <div className="field-type heritage-event-files">
    <div className={`heritage-event-files__drop${dragging ? ' heritage-event-files__drop--over' : ''}`}
      onDragOver={event => { event.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)} onDrop={drop}>
      <p><strong>{t('Drop files here, or')}</strong>{' '}
        <button type="button" onClick={() => input.current?.click()} disabled={Boolean(status)}>{t('Choose files…')}</button></p>
      <input ref={input} type="file" multiple hidden accept={EVENT_FILE_TYPES.join(',')} onChange={event => event.target.files && void upload(event.target.files)} />
      <p className="heritage-event-files__options">
        <label>{t('New files:')} <select value={visibility} onChange={event => setVisibility(event.target.value as EventFileVisibility)}>
          {(Object.keys(VISIBILITY) as EventFileVisibility[]).map(value => <option key={value} value={value}>{t(VISIBILITY[value])}</option>)}
        </select></label>
        {repeats && <label>{t('For')} <select value={date} onChange={event => setDate(event.target.value)}>
          <option value="">{t('Every date')}</option>
          {dates.map(value => <option key={value} value={value}>{dateLabel(value)}</option>)}
        </select></label>}
      </p>
      <small>{t('PDF, Word, Excel, PowerPoint, pictures, audio or video, up to 50 MB each.')}</small>
    </div>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert" className="heritage-registration-settings__error">{error}</p>}
    {rows === null && !error && <p>{t('Loading…')}</p>}
    {rows?.length === 0 && <p>{t('No files yet.')}</p>}
    {rows && rows.length > 0 && <table className="heritage-event-files__table"><thead><tr>
      <th>{t('Title')}</th><th>{t('Who can download it?')}</th>{repeats && <th>{t('Date')}</th>}<th>{t('Size')}</th><th /></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}>
        <td><input defaultValue={row.title || ''} aria-label={t('Title')} placeholder={row.filename}
          onBlur={event => { if (event.target.value.trim() !== (row.title || '')) void change(row, { title: event.target.value.trim() || null }) }} />
          <small>{row.filename}</small></td>
        <td><select value={row.visibility} aria-label={t('Who can download it?')} onChange={event => void change(row, { visibility: event.target.value as EventFileVisibility })}>
          {(Object.keys(VISIBILITY) as EventFileVisibility[]).map(value => <option key={value} value={value}>{t(VISIBILITY[value])}</option>)}
        </select></td>
        {repeats && <td><select value={row.date || ''} aria-label={t('Date')} onChange={event => void change(row, { date: event.target.value || null })}>
          <option value="">{t('Every date')}</option>
          {dateChoices(row.date).map(value => <option key={value} value={value}>{dateLabel(value)}</option>)}
        </select></td>}
        <td>{readableSize(row.filesize)}</td>
        <td className="heritage-event-files__actions">
          <a href={`/api/event-files/file/${encodeURIComponent(row.filename)}`} target="_blank" rel="noopener noreferrer">{t('Open')}</a>
          <button type="button" onClick={() => void remove(row)}>{t('Delete')}</button>
        </td>
      </tr>)}</tbody></table>}
  </div>
}
