import { useEffect, useRef, useState } from 'react'
import { connectionCall, desktopHost } from './desktop.js'

/**
 * The desktop app's first page: connect it to the church's server, or use it on this computer
 * alone. Connecting sends an approval email; this computer is connected once it is approved.
 */
export default function DesktopWelcome() {
  const [address, setAddress] = useState('')
  const [email, setEmail] = useState('')
  const [waiting, setWaiting] = useState(null) // the approval request while it is open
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
  const alone = async () => {
    setBusy(true); setError('')
    try { await desktopHost.useLocally() } catch (reason) { setError(reason.message || 'That did not work. Please try again.') }
    setBusy(false)
  }

  return <main className="show-welcome">
    <h1>libre.show</h1>
    <p className="show-welcome__lead">Prepare and present your church’s services. Everything is kept on this computer, so the screens never wait on the internet.</p>
    {waiting ? <section className="stack" aria-live="polite">
      <h2>Check your email</h2>
      <p>We sent an approval email to <strong>{waiting.adminEmail || email}</strong>. Open it and approve this computer. The code in the email should read <strong>{waiting.userCode}</strong>.</p>
      <p className="muted">This page carries on by itself once you approve.</p>
      <div className="editor__actions"><button type="button" className="button" onClick={cancel}>Cancel</button></div>
    </section> : <>
      <form className="stack show-welcome__connect" onSubmit={connect}>
        <h2>Connect to your church</h2>
        <p className="muted">Your church’s services, songs and pictures come to this computer and stay in sync with the church’s server.</p>
        <label className="field"><span>Your church’s address</span>
          <input required value={address} onChange={event => setAddress(event.target.value)} placeholder="yourchurch.heritage.faith" autoComplete="url" /></label>
        <label className="field"><span>Your email</span>
          <input required type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" /></label>
        <div className="editor__actions"><button type="submit" className="button button--primary" disabled={busy}>{busy ? 'Sending…' : 'Send approval email'}</button></div>
      </form>
      <section className="show-welcome__more">
        <h2>No church server?</h2>
        <p>Use libre.show on this computer alone. You can connect to your church later in Settings.</p>
        <div><button type="button" className="button" onClick={alone} disabled={busy}>Use on this computer only</button></div>
      </section>
    </>}
    {error && <p className="error" role="alert">{error}</p>}
  </main>
}
