import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { finishSignIn } from '../lib/church.js'
import { handoffRequest } from '../lib/handoff.js'
import { appLink, isNativeApp } from '../lib/native.js'
import { useChurchState } from '../ChurchContext.jsx'

/** Where the sign-in email's link lands: it finishes signing in, once. */
export default function CallbackPage() {
  const [params] = useSearchParams()
  const { refresh } = useChurchState()
  const navigate = useNavigate()
  const [error, setError] = useState('')
  const onPhoneBrowser = !isNativeApp() && /Android/i.test(navigator.userAgent)
  const [choice, setChoice] = useState(onPhoneBrowser ? null : 'here')
  const started = useRef(false)
  useEffect(() => {
    if (choice !== 'here' || started.current) return
    started.current = true
    finishSignIn({ server: params.get('server'), token: params.get('token') })
      .then(() => { refresh(); navigate(handoffRequest('') ? '/handoff' : '/serving', { replace: true }) })
      .catch(reason => setError(reason.status === 401 ? 'This sign-in link has expired or was already used. Request a new one.' : reason.message))
  }, [choice, params, refresh, navigate])
  if (!choice) return <section className="card stack">
    <h1>Sign in</h1>
    <p>Open this sign-in link in the libre.church app, or sign in here in the browser.</p>
    <a className="button button--primary" href={appLink(window.location.search)}>Open in the libre.church app</a>
    <button type="button" className="button" onClick={() => setChoice('here')}>Continue in the browser</button>
  </section>
  return <section className="card stack">
    {!error ? <p role="status">Signing you in…</p> : <>
      <h1>Could not sign in</h1><p className="error" role="alert">{error}</p>
      <Link className="button" to="/me">Back</Link>
    </>}
  </section>
}
