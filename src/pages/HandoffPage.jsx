import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import SignIn from './SignIn.jsx'
import { useChurchState } from '../ChurchContext.jsx'
import { completeHandoff, forgetHandoff, handoffRequest, isDesktopTarget } from '../lib/handoff.js'
import { useProfile } from '../lib/profile.js'

/**
 * libre.show asks here to share this sign-in. Signed in already: back to libre.show at once.
 * Not yet: sign in first (by email), and the request waits for it.
 */
export default function HandoffPage() {
  const { church, session } = useChurchState()
  const request = handoffRequest()
  // The libre.show app on this computer is answered only once the person says so.
  const desktop = Boolean(request && isDesktopTarget(request.to))
  useEffect(() => { if (request && church && session && !desktop) completeHandoff(request, church, session) }, [request, church, session, desktop])
  if (desktop && church && session) return <DesktopConfirm request={request} church={church} session={session} />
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

/** "Sign in to the libre.show app on this computer?" Continue hands it this sign-in. */
function DesktopConfirm({ request, church, session }) {
  const { profile } = useProfile()
  const [sent, setSent] = useState(false)
  const name = profile?.name || session.member?.displayName || session.member?.email || ''
  if (sent) return <section className="stack"><h1>Signed in</h1><p role="status">Go back to the libre.show app. You can close this tab.</p></section>
  return <section className="stack">
    <h1>Sign in to the libre.show app?</h1>
    <p>The libre.show app on this computer asks to use your sign-in{name ? <> as <strong>{name}</strong></> : null} for {church.name}.</p>
    <p className="muted">Continue only if you just chose “Continue with libre.church” in the app. Signing out here later signs the app out too.</p>
    <div className="editor__actions">
      <button type="button" className="button button--primary" onClick={() => { setSent(true); completeHandoff(request, church, session) }}>Continue</button>
      <Link className="button" to="/calendar" onClick={forgetHandoff}>Cancel</Link>
    </div>
  </section>
}
