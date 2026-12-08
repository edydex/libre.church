'use client'

import { useEffect, useRef, useState } from 'react'
import type { AssignableRole, ChurchRole, PersonAccess } from '../lib/peopleAccess'
import { useWorkspaceText } from './useWorkspaceText'

export const ROLE_LABELS: Record<ChurchRole, string> = { owner: 'Owner', admin: 'Administrator', leader: 'Leader', member: 'Basic' }
const CHOICES: AssignableRole[] = ['member', 'leader', 'admin']
const ROLE_MEANS: Record<AssignableRole, string> = {
  admin: 'Administrators manage everything, including everyone’s access.',
  leader: 'Leaders plan services and manage songs, events, serving and home groups.',
  member: 'Basic members use libre.church for their serving, the calendar and songs (and the Heritage app), but not this workspace.',
}

/** The ⓘ beside the Access column: what each level allows. */
export function AccessHelp() {
  const t = useWorkspaceText()
  const rows: Array<[string, string]> = [
    ['Owner', 'Runs the church here, like an administrator. Ownership is not changed from this list.'],
    ['Administrator', 'Administrators manage everything, including everyone’s access.'],
    ['Leader', 'Leaders plan services and manage songs, events, serving and home groups.'],
    ['Basic', 'Basic members use libre.church for their serving, the calendar and songs (and the Heritage app), but not this workspace.'],
    ['Server administrator', 'Shown under a name: runs this server itself, so can do everything on it.'],
  ]
  // A popover sits above the page, so the table's frame cannot clip it; Escape or a tap outside closes it.
  return <>
    <button type="button" className="heritage-help__button" popoverTarget="heritage-access-help" aria-label={t('What the access levels mean')} title={t('What the access levels mean')}>i</button>
    <div id="heritage-access-help" popover="auto" className="heritage-help__panel" role="dialog" aria-label={t('What the access levels mean')}>
      <dl>{rows.map(([level, means]) => <div key={level}><dt>{t(level)}</dt><dd>{t(means)}</dd></div>)}</dl>
      <p>{t('Team leaders are chosen per team in Serving → Teams. They schedule and invite people for their team in libre.church and need no extra access here.')}</p>
      <button type="button" className="heritage-help__close" popoverTarget="heritage-access-help" popoverTargetAction="hide">{t('Close')}</button>
    </div>
  </>
}

/** Asks before an access change is saved: who, from what to what, and what the new access allows. */
function ConfirmAccess({ name, from, to, onConfirm, onDiscard }: { name: string; from: string; to: AssignableRole; onConfirm: () => void; onDiscard: () => void }) {
  const t = useWorkspaceText()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { const node = dialog.current; if (node && !node.open) node.showModal(); return () => { if (node?.open) node.close() } }, [])
  return <dialog ref={dialog} className="heritage-access__dialog" aria-labelledby="heritage-access-title" onCancel={event => { event.preventDefault(); onDiscard() }}>
    <h2 id="heritage-access-title">{t('Change access?')}</h2>
    <p><strong>{name}</strong>: {from} → <strong>{t(ROLE_LABELS[to])}</strong></p>
    <p>{t(ROLE_MEANS[to])}</p>
    {to === 'admin' && <p className="heritage-access__warning">{t('They will be able to change everyone’s access, including yours.')}</p>}
    <div className="heritage-access__dialog-actions">
      <button type="button" className="heritage-access__discard" onClick={onDiscard}>{t('Discard')}</button>
      <button type="button" className="heritage-access__confirm" onClick={onConfirm} autoFocus>{t('Change access')}</button>
    </div>
  </dialog>
}

async function send(path: string, body?: unknown) {
  const response = await fetch(`/api/community/${path}`, { method: path.endsWith('/access') ? 'PUT' : 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(result.error || 'Could not save. Please try again.')
  return result
}

/** One person's access in the People list: change it, invite them, or see where an invitation stands. */
export default function PersonAccessCell({ personId, name, access, canManage, onChange }: {
  personId: number | string; name: string; access: PersonAccess | undefined; canManage: boolean; onChange: (next: PersonAccess) => void
}) {
  const t = useWorkspaceText()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [inviting, setInviting] = useState(false)
  const [inviteRole, setInviteRole] = useState<AssignableRole>('member')
  const [pending, setPending] = useState<AssignableRole | null>(null)
  if (!access) return <>—</>
  const run = async (work: () => Promise<{ access?: PersonAccess }>) => {
    setBusy(true); setError('')
    try { const result = await work(); if (result.access) onChange(result.access); setInviting(false) }
    catch (reason) { setError(t(reason instanceof Error ? reason.message : String(reason))) } finally { setBusy(false) }
  }
  const label = (role: ChurchRole | null) => role ? t(ROLE_LABELS[role]) : t('Not in this church')

  if (access.state === 'account') {
    const locked = !canManage || access.self || access.role === 'owner'
    // Every change is confirmed first; until then the list shows the choice, and Discard puts it back.
    const change = (role: AssignableRole) => { if (role !== access.role) setPending(role) }
    const confirm = () => { const role = pending; setPending(null); if (role) void run(() => send(`people/${personId}/access`, { role })) }
    return <span className="heritage-access">
      {locked ? <span className={`heritage-access__role heritage-access__role--${access.role || 'none'}`}>{label(access.role)}{access.self ? ` (${t('you')})` : ''}</span>
        : <select aria-label={t('Access for {name}', { name })} value={pending ?? (access.role && access.role !== 'owner' ? access.role : '')} disabled={busy}
          onChange={event => change(event.target.value as AssignableRole)}>
          {!access.role && <option value="" disabled>{t('Not in this church')}</option>}
          {CHOICES.map(role => <option key={role} value={role}>{t(ROLE_LABELS[role])}</option>)}
        </select>}
      {access.serverAdmin && <small>{t('Server administrator')}</small>}
      {error && <small role="alert" className="heritage-access__error">{error}</small>}
      {pending && <ConfirmAccess name={name} from={label(access.role)} to={pending} onConfirm={confirm} onDiscard={() => setPending(null)} />}
    </span>
  }

  if (access.state === 'invited') return <span className="heritage-access">
    <span className="heritage-access__role heritage-access__role--invited">{t('Invited as {role}', { role: t(ROLE_LABELS[access.role]) })}</span>
    <small>{access.sentAt ? t('Email sent {date}', { date: new Date(access.sentAt).toLocaleDateString(t.language) }) : t('Email not sent yet')}</small>
    {canManage && <span className="heritage-access__actions">
      <button type="button" disabled={busy} onClick={() => void run(() => send(`people/${personId}/invite`, { role: access.role, language: t.language }))}>{busy ? t('Sending…') : t('Resend')}</button>
      <button type="button" disabled={busy} onClick={() => { if (window.confirm(t('Cancel the invitation for {name}?', { name }))) void run(async () => {
        await send(`invitations/${access.invitationId}/cancel`); return { access: { state: 'none', canInvite: true } } }) }}>{t('Cancel invitation')}</button>
    </span>}
    {error && <small role="alert" className="heritage-access__error">{error}</small>}
  </span>

  if (!canManage) return <>—</>
  if (!access.canInvite) return <span className="heritage-access"><small>{t('Add an email to invite')}</small></span>
  return <span className="heritage-access">
    {!inviting ? <button type="button" onClick={() => setInviting(true)}>{t('Invite…')}</button>
      : <span className="heritage-access__invite">
        <select aria-label={t('Access for {name}', { name })} value={inviteRole} disabled={busy} onChange={event => setInviteRole(event.target.value as AssignableRole)}>
          {CHOICES.map(role => <option key={role} value={role}>{t(ROLE_LABELS[role])}</option>)}
        </select>
        <button type="button" disabled={busy} onClick={() => void run(() => send(`people/${personId}/invite`, { role: inviteRole, language: t.language }))}>{busy ? t('Sending…') : t('Send invitation')}</button>
        <button type="button" disabled={busy} onClick={() => setInviting(false)}>{t('Cancel')}</button>
      </span>}
    {error && <small role="alert" className="heritage-access__error">{error}</small>}
  </span>
}
