'use client'

import { useCallback, useEffect, useState, type KeyboardEvent } from 'react'
import { useWorkspaceText } from './useWorkspaceText'

type Connection = {
  webhookUrl: string; apiKey: string | null; webhookSecret: string | null
  needsApiKeyAgain: boolean; needsWebhookSecretAgain: boolean; lastEventAt: string | null; lastError: string | null
}

// Church settings → Online payments (Zeffy). The key and secret are write-only here:
// the server stores them encrypted and only ever shows their last four characters.
export default function ZeffyConnectionField() {
  const t = useWorkspaceText()
  const [state, setState] = useState<Connection | null>(null)
  const [denied, setDenied] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)

  const send = useCallback(async (method: 'GET' | 'PUT' | 'DELETE', body?: Record<string, string | null>) => {
    const response = await fetch('/api/community/zeffy/connection', { method, credentials: 'same-origin', cache: 'no-store',
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) })
    const result = await response.json().catch(() => ({}))
    if (response.status === 401 || response.status === 403) { setDenied(result.error || t('Only the church owner or an admin can connect Zeffy.')); return null }
    if (!response.ok) throw new Error(result.error || t('Could not save. Please try again.'))
    return result as Connection
  }, [t])

  useEffect(() => {
    send('GET').then(result => { if (result) setState(result) }).catch(reason => setError(reason.message))
  }, [send])

  const save = async () => {
    const body: Record<string, string> = {}
    if (apiKey.trim()) body.apiKey = apiKey.trim()
    if (secret.trim()) body.webhookSecret = secret.trim()
    if (!Object.keys(body).length) { setError(t('Paste the API key or the signing secret first.')); return }
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await send('PUT', body)
      if (result) { setState(result); setApiKey(''); setSecret(''); setNotice(t('Saved. Zeffy orders will now appear in each event’s Sign-ups.')) }
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) } finally { setBusy(false) }
  }
  const disconnect = async () => {
    if (!window.confirm(t('Disconnect Zeffy? New Zeffy orders will stop appearing in Sign-ups until you connect it again.'))) return
    setBusy(true); setError(''); setNotice('')
    try { const result = await send('DELETE'); if (result) { setState(result); setNotice(t('Zeffy disconnected.')) } }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) } finally { setBusy(false) }
  }
  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); setNotice(t('Link copied.')) } catch { window.prompt(t('Copy this link:'), value) }
  }
  const enter = (event: KeyboardEvent) => { if (event.key === 'Enter') { event.preventDefault(); void save() } }

  if (denied) return null
  return <div className="field-type heritage-registration-settings heritage-zeffy">
    <h3>{t('Online payments (Zeffy)')}</h3>
    <p className="heritage-registration-settings__hint">
      {t('Zeffy takes card payments for tickets inside its own form, so card details never reach this server. Connect it to bring Zeffy orders into each event’s Sign-ups.')}
    </p>
    {!state && !error && <p>{t('Loading…')}</p>}
    {state && <ol className="heritage-zeffy__steps">
      <li>
        <p>{t('In Zeffy, open Settings → Integrations → API, create a key, and paste it here.')}</p>
        <label>{t('Zeffy API key')} {state.apiKey && <small>({t('saved, ends with {hint}', { hint: state.apiKey.replace('…', '') })})</small>}
          {state.needsApiKeyAgain && <small className="heritage-registration-settings__error"> {t('Paste it again: the server’s secret changed.')}</small>}
          <input type="password" autoComplete="new-password" spellCheck={false} value={apiKey} onChange={event => setApiKey(event.target.value)} onKeyDown={enter}
            placeholder={state.apiKey ? t('Paste a new key to replace it') : ''} />
        </label>
      </li>
      <li>
        <p>{t('On the Webhook tab, paste this address and choose the payment events:')}</p>
        <p className="heritage-registration-settings__row"><code>{state.webhookUrl}</code>
          <button type="button" onClick={() => void copy(state.webhookUrl)}>{t('Copy link')}</button></p>
      </li>
      <li>
        <p>{t('Copy the signing secret (it starts with whsec_) and paste it here.')}</p>
        <label>{t('Signing secret')} {state.webhookSecret && <small>({t('saved, ends with {hint}', { hint: state.webhookSecret.replace('…', '') })})</small>}
          {state.needsWebhookSecretAgain && <small className="heritage-registration-settings__error"> {t('Paste it again: the server’s secret changed.')}</small>}
          <input type="password" autoComplete="new-password" spellCheck={false} value={secret} onChange={event => setSecret(event.target.value)} onKeyDown={enter}
            placeholder={state.webhookSecret ? t('Paste a new secret to replace it') : 'whsec_…'} />
        </label>
      </li>
    </ol>}
    {state && <p className="heritage-registration-settings__row">
      <button type="button" disabled={busy} onClick={() => void save()}>{busy ? t('Saving…') : t('Save Zeffy connection')}</button>
      {(state.apiKey || state.webhookSecret) && <button type="button" disabled={busy} onClick={() => void disconnect()}>{t('Disconnect Zeffy')}</button>}
    </p>}
    {state?.lastEventAt && <p className="heritage-registration-settings__hint">{t('Last Zeffy order received {date}', { date: new Date(state.lastEventAt).toLocaleString() })}</p>}
    {state?.lastError && <p role="alert" className="heritage-registration-settings__error">{state.lastError}</p>}
    {error && <p role="alert" className="heritage-registration-settings__error">{error}</p>}
    {notice && <p role="status" className="heritage-registration-settings__hint">{notice}</p>}
  </div>
}
