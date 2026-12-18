import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { chooseChurch, findChurch } from '../lib/church.js'
import { handoffRequest } from '../lib/handoff.js'
import { useChurchState } from '../ChurchContext.jsx'

/** First run: which church? Its address is on the church website or in an invitation email. */
export default function ConnectPage() {
  const { refresh } = useChurchState()
  const navigate = useNavigate()
  const [address, setAddress] = useState('')
  const [found, setFound] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const look = async event => {
    event.preventDefault()
    setBusy(true); setError(''); setFound(null)
    try { setFound(await findChurch(address)) } catch (reason) { setError(reason.message) } finally { setBusy(false) }
  }
  // On the way to libre.show, carry on there once the church is chosen.
  const choose = () => { chooseChurch(found); refresh(); navigate(handoffRequest('') ? '/handoff' : '/calendar') }
  return <section className="stack connect">
    <div>
      <h1>Welcome</h1>
      <p className="muted">libre.church shows your church’s calendar, your serving schedule and the church’s songs, straight from your church’s own server.</p>
    </div>
    <form className="card stack" onSubmit={look}>
      <label className="field">Your church’s address
        <input value={address} onChange={event => setAddress(event.target.value)} placeholder="yourchurch.heritage.faith"
          inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} required />
      </label>
      <button className="button button--primary" disabled={busy}>{busy ? 'Looking…' : 'Find my church'}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
    {found && <div className="card stack" role="status">
      <div><h2>{found.name}</h2>{found.description && <p className="muted">{found.description}</p>}<p className="muted">{new URL(found.origin).host}</p></div>
      <button type="button" className="button button--primary" onClick={choose}>Use this church</button>
    </div>}
    <div className="stack connect__about">
      <h2>A shared home for church life</h2>
      <p className="muted">Each church runs its own Heritage Community server, so its members, events and songs stay with the church. There is no shared sign-in here: you sign in to your own church.</p>
      <p className="muted">Church leaders: <a href="https://github.com/edydex/heritage-community" target="_blank" rel="noopener noreferrer">set up your church’s server ↗</a>. It works with <a href="https://libre.faith" target="_blank" rel="noopener noreferrer">Heritage Bible</a> and <a href="https://libre.show" target="_blank" rel="noopener noreferrer">libre.show</a>. <a href="/payment-integration-options/" target="_blank" rel="noopener">Compare event payment options ↗</a>.</p>
    </div>
  </section>
}
