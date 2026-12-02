import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { chooseChurch, findChurch } from '../lib/church.js'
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
  const choose = () => { chooseChurch(found); refresh(); navigate('/calendar') }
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
  </section>
}
