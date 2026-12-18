import { useEffect, useRef, useState } from 'react'
import { connectionCall, desktopHost } from './desktop.js'

/**
 * Connect the desktop app to a church's server: an approval email goes to the person, and this
 * computer is connected once they approve it. The page carries on by itself.
 */
export default function ConnectForm({ intro = null }) {
  const [address, setAddress] = useState('')
  const [email, setEmail] = useState('')
  const [waiting, setWaiting] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const polling = useRef(null)

  useEffect(() => () => clearTimeout(polling.current), [])
  useEffect(() => {
    if (!waiting) return undefined
    const poll = () => {
      polling.current = setTimeout(async () => {
        try {
          const result = await connectionCall('pollCommunityConnection', { authorizationId: waiting.authorizationId })
          if (result?.connected) { setWaiting(null); await desktopHost.refresh(); return }
          poll()
        } catch (reason) { setWaiting(null); setError(reason.message) }
      }, Math.max(2000, waiting.pollIntervalMs || 5000))
    }
    poll()
    return () => clearTimeout(polling.current)
  }, [waiting])

  const connect = async event => {
    event.preventDefault()
    setBusy(true); setError('')
    try { setWaiting(await connectionCall('startCommunityConnection', { serverUrl: address.trim(), email: email.trim() })) }
    catch (reason) { setError(reason.message) }
    setBusy(false)
  }
  const cancel = async () => {
    const authorizationId = waiting?.authorizationId
    setWaiting(null)
    if (authorizationId) await connectionCall('cancelCommunityConnection', { authorizationId }).catch(() => {})
  }

  if (waiting) return <section className="stack" aria-live="polite">
    <h2>Check your email</h2>
    <p>We sent an approval email to <strong>{waiting.adminEmail || email}</strong>. Open it and approve this computer. The code in the email should read <strong>{waiting.userCode}</strong>.</p>
    <p className="muted">This page carries on by itself once you approve.</p>
    <div className="editor__actions"><button type="button" className="button" onClick={cancel}>Cancel</button></div>
  </section>
  return <form className="stack show-welcome__connect" onSubmit={connect}>
    {intro}
    <label className="field"><span>Your church’s address</span>
      <input required value={address} onChange={event => setAddress(event.target.value)} placeholder="yourchurch.heritage.faith" autoComplete="url" /></label>
    <label className="field"><span>Your email</span>
      <input required type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" /></label>
    <div className="editor__actions"><button type="submit" className="button button--primary" disabled={busy}>{busy ? 'Sending…' : 'Send approval email'}</button></div>
    {error && <p className="error" role="alert">{error}</p>}
  </form>
}
