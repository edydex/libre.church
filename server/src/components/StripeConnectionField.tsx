'use client'

import { useCallback, useEffect, useState, type KeyboardEvent } from 'react'
import { useWorkspaceText } from './useWorkspaceText'

type Connection = {
  connected: boolean; mode: 'test' | 'live' | null; key: string | null; webhookUrl: string; events: string[]
  needsKeyAgain: boolean; needsSecretAgain: boolean; lastEventAt: string | null; lastError: string | null
  givingEnabled: boolean; funds: string[]; portalUrl: string | null; givingUrl: string
}

// Church settings → Online payments (Stripe). The restricted key and signing secret are write-only:
// the server keeps them encrypted and only ever shows the key's last four characters.
export default function StripeConnectionField() {
  const t = useWorkspaceText()
  const [state, setState] = useState<Connection | null>(null)
  const [denied, setDenied] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [apiKey, setApiKey] = useState('')
  const [secret, setSecret] = useState('')
  const [funds, setFunds] = useState('')
  const [portalUrl, setPortalUrl] = useState('')

  const send = useCallback(async (method: 'GET' | 'PUT' | 'DELETE', body?: Record<string, unknown>) => {
    const response = await fetch('/api/community/stripe/connection', { method, credentials: 'same-origin', cache: 'no-store',
      ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) })
    const result = await response.json().catch(() => ({}))
    if (response.status === 401 || response.status === 403) { setDenied(true); return null }
    if (!response.ok) throw new Error(result.error || t('Could not save. Please try again.'))
    return result as Connection
  }, [t])
  const adopt = useCallback((result: Connection) => {
    setState(result); setFunds(result.funds.join('\n')); setPortalUrl(result.portalUrl || '')
  }, [])
  useEffect(() => { send('GET').then(result => { if (result) adopt(result) }).catch(reason => setError(reason.message)) }, [send, adopt])

  const run = async (method: 'PUT' | 'DELETE', body: Record<string, unknown> | undefined, done: string) => {
    setBusy(true); setError(''); setNotice('')
    try { const result = await send(method, body); if (result) { adopt(result); setApiKey(''); setSecret(''); setNotice(done) } }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) } finally { setBusy(false) }
  }
  const saveConnection = () => {
    const body: Record<string, string> = {}
    if (apiKey.trim()) body.apiKey = apiKey.trim()
    if (secret.trim()) body.webhookSecret = secret.trim()
    if (!Object.keys(body).length) { setError(t('Paste the restricted key or the signing secret first.')); return }
    void run('PUT', body, t('Saved.'))
  }
  const saveGiving = (enabled: boolean) => void run('PUT', {
    givingEnabled: enabled, funds: funds.split('\n').map(fund => fund.trim()).filter(Boolean), portalUrl: portalUrl.trim(),
  }, enabled ? t('Giving is open.') : t('Saved.'))
  const disconnect = () => {
    if (!window.confirm(t('Disconnect Stripe? “Pay online” and the giving page stop working until you connect it again. Payments already made stay in Stripe.'))) return
    void run('DELETE', undefined, t('Stripe disconnected.'))
  }
  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); setNotice(t('Copied.')) } catch { window.prompt(t('Copy this:'), value) }
  }
  const enter = (event: KeyboardEvent) => { if (event.key === 'Enter') { event.preventDefault(); saveConnection() } }

  if (denied) return null
  const keySaved = Boolean(state?.key && !state.needsKeyAgain)
  const live = state?.mode === 'live'
  const status = !state ? null
    : state.connected ? { tone: 'ok', title: live ? t('Stripe is connected (live)') : t('Stripe is connected (test mode)'),
      detail: live ? t('Real payments go to the church’s Stripe account.') : t('Test mode: use Stripe’s test cards; no real money moves. Paste a live key when you are ready.') }
    : keySaved ? { tone: 'warn', title: t('Almost connected'), detail: t('Add the webhook’s signing secret (step 3) so payments are marked as paid.') }
    : { tone: 'neutral', title: t('Not connected'), detail: t('Follow the three steps below.') }

  const steps = state && <ol className="heritage-zeffy__steps">
    <li>
      <p>{t('In Stripe, open API keys → Create secret key. Choose custom permissions, set Checkout Sessions to Write, leave everything else as None, and name the key after this server. Paste the key (it starts with rk_test_ or rk_live_) here.')}</p>
      <p className="heritage-registration-settings__hint">{t('Saving opens a $1 test checkout and closes it at once to check the key. Nothing is charged. If Stripe needs another permission, the message below names it.')}</p>
      <label>{t('Restricted key')} {state.key && <small>({t('saved, ends with {hint}', { hint: state.key.replace('…', '') })})</small>}
        {state.needsKeyAgain && <small className="heritage-registration-settings__error"> {t('Paste it again: the server’s secret changed.')}</small>}
        <input type="password" autoComplete="new-password" spellCheck={false} value={apiKey} onChange={event => setApiKey(event.target.value)} onKeyDown={enter}
          placeholder={state.key ? t('Paste a new key to replace it') : 'rk_test_…'} />
      </label>
    </li>
    <li>
      <p>{t('In Stripe, open Webhooks → Create an event destination. Choose “Your account” and the Snapshot payload, not Thin (with Thin, payments are not marked as paid). Add these events, choose Webhook endpoint, and use this address:')}</p>
      <p className="heritage-registration-settings__row"><code>{state.webhookUrl}</code>
        <button type="button" onClick={() => void copy(state.webhookUrl)}>{t('Copy link')}</button></p>
      <p className="heritage-registration-settings__row"><code>{state.events.join(', ')}</code>
        <button type="button" onClick={() => void copy(state.events.join('\n'))}>{t('Copy events')}</button></p>
    </li>
    <li>
      <p>{t('Open the new webhook, reveal its signing secret (it starts with whsec_), and paste it here. Use the same mode (test or live) as the key.')}</p>
      <label>{t('Signing secret')} {state.connected && <small>({t('saved')})</small>}
        {state.needsSecretAgain && <small className="heritage-registration-settings__error"> {t('Paste it again: the server’s secret changed.')}</small>}
        <input type="password" autoComplete="new-password" spellCheck={false} value={secret} onChange={event => setSecret(event.target.value)} onKeyDown={enter}
          placeholder="whsec_…" />
      </label>
    </li>
  </ol>
  const buttons = state && <p className="heritage-registration-settings__row">
    <button type="button" disabled={busy} onClick={saveConnection}>{busy ? t('Saving…') : t('Save Stripe connection')}</button>
    {(state.key || state.connected) && <button type="button" disabled={busy} onClick={disconnect}>{t('Disconnect Stripe')}</button>}
  </p>

  return <div className="field-type heritage-registration-settings heritage-zeffy">
    <h3>{t('Online payments (Stripe)')}
      {state?.connected && <span className="heritage-zeffy__badge">✓ {live ? t('Live') : t('Test mode')}</span>}</h3>
    <p className="heritage-registration-settings__hint">
      {t('Stripe takes card and bank (ACH) payments on its own secure page, so card and bank details never reach this server. Connect it to offer “Pay online” on event sign-ups and an online giving page.')}
    </p>
    {!state && !error && <p>{t('Loading…')}</p>}
    {status && <div className={`heritage-zeffy__status heritage-zeffy__status--${status.tone}`} role="status">
      <strong>{status.tone === 'ok' ? '✓ ' : ''}{status.title}</strong>
      {status.detail && <span>{status.detail}</span>}
      {state?.connected && <span>{state.lastEventAt
        ? t('Last message from Stripe {date}', { date: new Date(state.lastEventAt).toLocaleString() })
        : t('No messages from Stripe yet. The first payment will show up here.')}</span>}
    </div>}
    {state?.lastError && <p role="alert" className="heritage-registration-settings__error">{state.lastError}</p>}
    {state && state.connected ? <details className="heritage-zeffy__change">
      <summary>{t('Change the key or signing secret, or disconnect')}</summary>
      {steps}{buttons}
    </details> : <>{steps}{buttons}</>}

    {state?.connected && <fieldset>
      <h4>{t('Online giving')}</h4>
      <p className="heritage-registration-settings__hint">{t('A giving page for one-time and monthly gifts. Gifts appear under Church administration → Gifts, visible only to owners and administrators.')}</p>
      <label>{t('Funds people can give to, one per line (optional)')}
        <textarea rows={3} value={funds} onChange={event => setFunds(event.target.value)} placeholder={t('Tithes and offerings\nMissions\nBuilding fund')} />
      </label>
      <label>{t('Link where givers change or cancel a monthly gift (optional)')}
        <small className="heritage-registration-settings__hint"> {t('In Stripe: Settings → Billing → Customer portal → activate the login link, then paste it here.')}</small>
        <input type="url" value={portalUrl} onChange={event => setPortalUrl(event.target.value)} placeholder="https://billing.stripe.com/p/login/…" />
      </label>
      <p className="heritage-registration-settings__row">
        {state.givingEnabled
          ? <><button type="button" disabled={busy} onClick={() => saveGiving(true)}>{t('Save giving settings')}</button>
            <button type="button" disabled={busy} onClick={() => saveGiving(false)}>{t('Close the giving page')}</button></>
          : <button type="button" disabled={busy} onClick={() => saveGiving(true)}>{t('Open the giving page')}</button>}
      </p>
      {state.givingEnabled && <p className="heritage-registration-settings__row">{t('Giving page:')} <code>{state.givingUrl}</code>
        <button type="button" onClick={() => void copy(state.givingUrl)}>{t('Copy link')}</button></p>}
    </fieldset>}
    {error && <p role="alert" className="heritage-registration-settings__error">{error}</p>}
    {notice && <p role="status" className="heritage-registration-settings__hint">{notice}</p>}
  </div>
}
