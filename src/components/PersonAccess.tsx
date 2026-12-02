'use client'

import { useState } from 'react'
import type { AssignableRole, ChurchRole, PersonAccess } from '../lib/peopleAccess'
import { useWorkspaceText } from './useWorkspaceText'

export const ROLE_LABELS: Record<ChurchRole, string> = { owner: 'Owner', admin: 'Administrator', leader: 'Leader', member: 'Basic' }
const CHOICES: AssignableRole[] = ['member', 'leader', 'admin']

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
  if (!access) return <>—</>
  const run = async (work: () => Promise<{ access?: PersonAccess }>) => {
    setBusy(true); setError('')
    try { const result = await work(); if (result.access) onChange(result.access); setInviting(false) }
    catch (reason) { setError(t(reason instanceof Error ? reason.message : String(reason))) } finally { setBusy(false) }
  }
  const label = (role: ChurchRole | null) => role ? t(ROLE_LABELS[role]) : t('Not in this church')

  if (access.state === 'account') {
    const locked = !canManage || access.self || access.role === 'owner'
    const change = (role: AssignableRole) => {
      const giving = role === 'admin' && access.role !== 'admin'
      const taking = access.role === 'admin' && role !== 'admin'
      if (giving && !window.confirm(t('Make {name} an administrator? They will be able to change everyone’s access, including yours.', { name }))) return
      if (taking && !window.confirm(t('Remove administrator access from {name}?', { name }))) return
      void run(() => send(`people/${personId}/access`, { role }))
    }
    return <span className="heritage-access">
      {locked ? <span className={`heritage-access__role heritage-access__role--${access.role || 'none'}`}>{label(access.role)}{access.self ? ` (${t('you')})` : ''}</span>
        : <select aria-label={t('Access for {name}', { name })} value={access.role && access.role !== 'owner' ? access.role : ''} disabled={busy}
          onChange={event => change(event.target.value as AssignableRole)}>
          {!access.role && <option value="" disabled>{t('Not in this church')}</option>}
          {CHOICES.map(role => <option key={role} value={role}>{t(ROLE_LABELS[role])}</option>)}
        </select>}
      {access.serverAdmin && <small>{t('Server administrator')}</small>}
      {error && <small role="alert" className="heritage-access__error">{error}</small>}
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
