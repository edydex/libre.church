'use client'

import { useDocumentInfo, useFormFields } from '@payloadcms/ui'
import { useCallback, useEffect, useState } from 'react'
import { formatMoney } from '../lib/eventRegistration'
import type { SignupRow } from './SignupEditor'
import { useRefreshed } from './useRefreshed'
import { useWorkspaceText } from './useWorkspaceText'

type Row = SignupRow

// On the event's edit page: how many signed up and how much is unpaid, with the way to the Sign-ups page.
export default function EventRegistrationsPanel() {
  const t = useWorkspaceText()
  const { id, savedDocumentData } = useDocumentInfo()
  const settings = useFormFields(([fields]) => fields.registration?.value) as { enabled?: boolean; capacity?: number | null; currency?: string } | null
  const zeffyUrl = useFormFields(([fields]) => fields.zeffyUrl?.value) as string | null
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState('')
  // Without "All sign-ups", only the event's own organizers see who signed up.
  const [hidden, setHidden] = useState(false)
  // The server reads the saved form link, so a changed, unsaved link has to be saved first.
  const modified = (zeffyUrl || null) !== ((savedDocumentData?.zeffyUrl as string | null | undefined) || null)
  const [importing, setImporting] = useState(false)
  const [imported, setImported] = useState('')

  const load = useCallback(async () => {
    if (!id) return
    setError('')
    try {
      const allowed = await fetch(`/api/community/manage/events/${encodeURIComponent(String(id))}`, { credentials: 'same-origin', cache: 'no-store' })
      const can = allowed.ok ? (await allowed.json()).can : null
      if (!can?.signups) { setHidden(true); setRows(null); return }
      setHidden(false)
      const response = await fetch(`/api/event-registrations?where[event][equals]=${encodeURIComponent(String(id))}&limit=1000&sort=createdAt&depth=0`, { credentials: 'same-origin', cache: 'no-store' })
      const result = await response.json()
      if (!response.ok) throw new Error(result.errors?.[0]?.message || 'Could not load sign-ups.')
      setRows(result.docs)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load sign-ups.') }
  }, [id])
  useEffect(() => { void load() }, [load])
  useRefreshed(load)

  // Orders placed before Zeffy was connected (or a notification that never came) are fetched from Zeffy.
  const importZeffy = async () => {
    setImporting(true); setImported(''); setError('')
    try {
      const response = await fetch(`/api/community/zeffy/events/${encodeURIComponent(String(id))}/import`, { method: 'POST', credentials: 'same-origin', cache: 'no-store' })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result.error || t('Could not reach Zeffy. Try again in a few minutes.'))
      setImported(result.total
        ? t('From Zeffy: {created} added, {updated} already here, {skipped} not added (cancelled, failed or without an email).', result)
        : t('Zeffy has no orders for this form yet.'))
      await load()
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) } finally { setImporting(false) }
  }

  // Zeffy orders land here too, so the summary shows for an event with a Zeffy form even without our own form.
  if (!id || (!settings?.enabled && !zeffyUrl && !rows?.length)) return null
  if (hidden) return <div className="field-type heritage-registrations-panel">
    <h3>{t('Sign-ups')}</h3>
    <p>{t('Only this event’s organizers, administrators and people with “All sign-ups” see who signed up. Organizers are chosen on the Organizers tab.')}</p>
  </div>
  const currency = settings?.currency || 'USD'
  const active = rows?.filter(row => row.status !== 'cancelled') ?? []
  const confirmedPeople = active.filter(row => row.status === 'confirmed').reduce((sum, row) => sum + Number(row.partySize), 0)
  const waitlistPeople = active.filter(row => row.status === 'waitlisted').reduce((sum, row) => sum + Number(row.partySize), 0)
  const dueCents = active.filter(row => row.status === 'confirmed' && !row.paid).reduce((sum, row) => sum + Number(row.amountDueCents || 0), 0)

  // The full list (paid, each person, add, edit, remove) is on the Sign-ups page.
  return <div className="field-type heritage-registrations-panel">
    <h3>{t('Sign-ups')}</h3>
    {rows === null && !error && <p>{t('Loading…')}</p>}
    {rows && <p>
      {rows.length === 0 ? t('No one has signed up yet.') : <>
        {t('{count} people registered', { count: confirmedPeople })}{settings?.capacity ? ` / ${settings.capacity}` : ''}
        {waitlistPeople ? ` · ${t('{count} on the waitlist', { count: waitlistPeople })}` : ''}
        {dueCents ? ` · ${t('{amount} not yet marked paid', { amount: formatMoney(dueCents, currency) })}` : ''}
      </>}
    </p>}
    <p className="heritage-registrations-panel__actions">
      <a className="heritage-registrations-panel__manage" href={`/admin/sign-ups?event=${encodeURIComponent(String(id))}`}>{t('Open the Sign-ups page')} →</a>
      {' · '}<a href={`/events/${encodeURIComponent(String(id))}`} target="_blank" rel="noopener noreferrer">{t('Open the public sign-up page')}</a>
      {zeffyUrl && <>{' · '}<button type="button" disabled={importing || modified} onClick={() => void importZeffy()}
        title={modified ? t('Save the event first.') : undefined}>{importing ? t('Asking Zeffy…') : t('Bring in Zeffy orders')}</button></>}
    </p>
    {zeffyUrl && modified && <p className="heritage-registration-settings__hint">{t('Save the event before bringing in Zeffy orders.')}</p>}
    {imported && <p role="status" className="heritage-registration-settings__hint">{imported}</p>}
    {error && <p role="alert" className="heritage-registration-settings__error">{error}</p>}
  </div>
}
