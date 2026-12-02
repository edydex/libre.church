import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { finishSignIn } from '../lib/church.js'
import { useChurchState } from '../ChurchContext.jsx'

/** Where the sign-in email's link lands: it finishes signing in, once. */
export default function CallbackPage() {
  const [params] = useSearchParams()
  const { refresh } = useChurchState()
  const navigate = useNavigate()
  const [error, setError] = useState('')
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    finishSignIn({ server: params.get('server'), token: params.get('token') })
      .then(() => { refresh(); navigate('/serving', { replace: true }) })
      .catch(reason => setError(reason.status === 401 ? 'This sign-in link has expired or was already used. Request a new one.' : reason.message))
  }, [params, refresh, navigate])
  return <section className="card stack">
    {!error ? <p role="status">Signing you in…</p> : <>
      <h1>Could not sign in</h1><p className="error" role="alert">{error}</p>
      <Link className="button" to="/me">Back</Link>
    </>}
  </section>
}
