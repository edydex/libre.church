import { useState } from 'react'
import { requestSignIn } from '../lib/church.js'
import { useChurchState } from '../ChurchContext.jsx'

/** Members sign in with a one-time link by email; there is no password to remember. */
export default function SignIn({ reason }) {
  const { church } = useChurchState()
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const send = async event => {
    event.preventDefault()
    setBusy(true); setError('')
    try { await requestSignIn(email); setSent(true) } catch (reason) { setError(reason.status === 429 ? 'Too many tries. Please wait a few minutes.' : reason.message) } finally { setBusy(false) }
  }
  if (sent) return <div className="card stack" role="status">
    <h2>Check your email</h2>
    <p>If {email} can sign in to {church?.name}, a sign-in link is on its way. It works for 15 minutes; open it on this device.</p>
    <button type="button" className="button" onClick={() => setSent(false)}>Use another address</button>
  </div>
  return <form className="card stack" onSubmit={send}>
    <div><h2>Sign in</h2><p className="muted">{reason || `Sign in to ${church?.name} with the email your church has for you.`}</p></div>
    <label className="field">Email
      <input type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" required />
    </label>
    <button className="button button--primary" disabled={busy}>{busy ? 'Sending…' : 'Email me a sign-in link'}</button>
    {error && <p className="error" role="alert">{error}</p>}
  </form>
}
