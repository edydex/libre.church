import { useState } from 'react'
import { desktopHost } from './desktop.js'
import ConnectForm from './ConnectForm.jsx'

/**
 * The desktop app's first page: connect it to the church's server, or use it on this computer
 * alone. Connecting sends an approval email; this computer is connected once it is approved.
 */
export default function DesktopWelcome() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const alone = async () => {
    setBusy(true); setError('')
    try { await desktopHost.useLocally() } catch (reason) { setError(reason.message || 'That did not work. Please try again.') }
    setBusy(false)
  }
  return <main className="show-welcome">
    <h1>libre.show</h1>
    <p className="show-welcome__lead">Prepare and present your church’s services. Everything is kept on this computer, so the screens never wait on the internet.</p>
    <ConnectForm intro={<>
      <h2>Connect to your church</h2>
      <p className="muted">Your church’s services, songs and pictures come to this computer and stay in sync with the church’s server.</p>
    </>} />
    <section className="show-welcome__more">
      <h2>No church server?</h2>
      <p>Use libre.show on this computer alone. You can connect to your church later in Settings.</p>
      <div><button type="button" className="button" onClick={alone} disabled={busy}>Use on this computer only</button></div>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  </main>
}
