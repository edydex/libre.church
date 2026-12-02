'use client'

import { useCallback, useEffect, useState, type KeyboardEvent } from 'react'
import { useWorkspaceText } from './useWorkspaceText'

type Check = { status: 'idle' | 'checking' } | { status: 'ok'; forms: number } | { status: 'error'; message: string }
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
  const [check, setCheck] = useState<Check>({ status: 'idle' })
  const [checkRound, setCheckRound] = useState(0)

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
  // Saving only proves the key was accepted once; ask Zeffy again each time the page opens.
  const keyUsable = Boolean(state?.apiKey && !state.needsApiKeyAgain)
  useEffect(() => {
    if (!keyUsable) { setCheck({ status: 'idle' }); return undefined }
    let active = true
    setCheck({ status: 'checking' })
    fetch('/api/community/zeffy/campaigns', { credentials: 'same-origin', cache: 'no-store' })
      .then(async response => {
        const result = await response.json().catch(() => ({}))
        if (!response.ok || !result.connected) throw new Error(result.error || t('Zeffy did not answer. Try again in a few minutes.'))
        return (result.campaigns || []).filter((campaign: { archived?: boolean }) => !campaign.archived).length as number
      })
      .then(forms => { if (active) setCheck({ status: 'ok', forms }) })
      .catch(reason => { if (active) setCheck({ status: 'error', message: reason instanceof Error ? reason.message : String(reason) }) })
    return () => { active = false }
  }, [keyUsable, checkRound, t])

  const save = async () => {
    const body: Record<string, string> = {}
    if (apiKey.trim()) body.apiKey = apiKey.trim()
    if (secret.trim()) body.webhookSecret = secret.trim()
    if (!Object.keys(body).length) { setError(t('Paste the API key or the signing secret first.')); return }
    setBusy(true); setError(''); setNotice('')
    try {
      const result = await send('PUT', body)
      if (result) { setState(result); setApiKey(''); setSecret(''); setCheckRound(round => round + 1); setNotice(t('Saved.')) }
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
  const keySaved = Boolean(state?.apiKey && !state.needsApiKeyAgain)
  const secretSaved = Boolean(state?.webhookSecret && !state.needsWebhookSecretAgain)
  const connected = keySaved && secretSaved
  const status = !state ? null
    : check.status === 'error' ? { tone: 'error', title: t('Zeffy is not working'), detail: check.message }
    : connected && check.status === 'ok' ? { tone: 'ok', title: t('Zeffy is connected'), detail: check.forms === 1
      ? t('Zeffy accepted the key and shows 1 active form. New orders appear in each event’s Sign-ups.')
      : t('Zeffy accepted the key and shows {count} active forms. New orders appear in each event’s Sign-ups.', { count: check.forms }) }
    : connected ? { tone: 'neutral', title: t('Checking the connection with Zeffy…'), detail: '' }
    : keySaved ? { tone: 'warn', title: t('Almost connected'), detail: t('Add the signing secret (step 3) so new orders reach Sign-ups.') }
    : secretSaved ? { tone: 'warn', title: t('Almost connected'), detail: t('Add the API key (step 1) so new orders reach Sign-ups.') }
    : { tone: 'neutral', title: t('Not connected'), detail: t('Follow the three steps below.') }
  const steps = state && <ol className="heritage-zeffy__steps">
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
    </ol>
  const buttons = state && <p className="heritage-registration-settings__row">
    <button type="button" disabled={busy} onClick={() => void save()}>{busy ? t('Saving…') : t('Save Zeffy connection')}</button>
    {(state.apiKey || state.webhookSecret) && <button type="button" disabled={busy} onClick={() => void disconnect()}>{t('Disconnect Zeffy')}</button>}
  </p>

  return <div className="field-type heritage-registration-settings heritage-zeffy">
    <h3>{t('Online payments (Zeffy)')}
      {connected && check.status === 'ok' && <span className="heritage-zeffy__badge">✓ {t('Connected')}</span>}</h3>
    <p className="heritage-registration-settings__hint">
      {t('Zeffy takes card payments for tickets inside its own form, so card details never reach this server. Connect it to bring Zeffy orders into each event’s Sign-ups.')}
    </p>
    {!state && !error && <p>{t('Loading…')}</p>}
    {status && <div className={`heritage-zeffy__status heritage-zeffy__status--${status.tone}`} role="status">
      <strong>{status.tone === 'ok' ? '✓ ' : status.tone === 'error' ? '⚠ ' : ''}{status.title}</strong>
      {status.detail && <span>{status.detail}</span>}
      {status.tone === 'ok' && <span>{state?.lastEventAt
        ? t('Last Zeffy order received {date}', { date: new Date(state.lastEventAt).toLocaleString() })
        : t('No Zeffy orders yet. The first one will show up here and under the event’s Sign-ups.')}</span>}
    </div>}
    {state?.lastError && <p role="alert" className="heritage-registration-settings__error">{state.lastError}</p>}
    {state && connected && <>
      <dl className="heritage-zeffy__summary">
        <dt>{t('Zeffy API key')}</dt><dd>{t('saved, ends with {hint}', { hint: String(state.apiKey).replace('…', '') })}</dd>
        <dt>{t('Signing secret')}</dt><dd>{t('saved, ends with {hint}', { hint: String(state.webhookSecret).replace('…', '') })}</dd>
        <dt>{t('Webhook address')}</dt><dd><code>{state.webhookUrl}</code></dd>
      </dl>
      <details className="heritage-zeffy__change" open={check.status === 'error' || undefined}>
        <summary>{t('Change the key or signing secret, or disconnect')}</summary>
        {steps}
        {buttons}
      </details>
    </>}
    {state && !connected && <>{steps}{buttons}</>}
    {error && <p role="alert" className="heritage-registration-settings__error">{error}</p>}
    {notice && <p role="status" className="heritage-registration-settings__hint">{notice}</p>}
  </div>
}
