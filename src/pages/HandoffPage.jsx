import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import SignIn from './SignIn.jsx'
import { useChurchState } from '../ChurchContext.jsx'
import { completeHandoff, forgetHandoff, handoffRequest } from '../lib/handoff.js'

/**
 * libre.show asks here to share this sign-in. Signed in already: back to libre.show at once.
 * Not yet: sign in first (by email), and the request waits for it.
 */
export default function HandoffPage() {
  const { church, session } = useChurchState()
  const request = handoffRequest()
  useEffect(() => { if (request && church && session) completeHandoff(request, church, session) }, [request, church, session])
  if (!request) return <section className="stack">
    <h1>libre.show</h1>
    <p>This sign-in request has expired or came from somewhere else. Start again from libre.show.</p>
    <a className="button" href="https://libre.show/">Go to libre.show</a>
  </section>
  if (church && session) return <section className="stack"><p role="status">Signing you in to libre.show…</p></section>
  return <section className="stack">
    <SignIn reason={`Sign in to ${church?.name || 'your church'} to continue to libre.show. The link in the email brings you back here.`} />
    <Link to="/calendar" onClick={forgetHandoff}>Not now</Link>
  </section>
}
