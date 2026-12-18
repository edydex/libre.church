import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { SHOW_HOME } from './paths.js'

const RELEASES = 'https://github.com/edydex/SyncShow/releases/latest'
const LATEST = 'https://api.github.com/repos/edydex/SyncShow/releases/latest'

// The installer for each computer, found by its file name in the latest release.
const KINDS = [
  { id: 'windows', label: 'Windows', note: 'Windows 10 or 11. The first time, Windows may warn about an unknown app: choose More info, then Run anyway.', match: name => /\.exe$/i.test(name) && /setup/i.test(name) },
  { id: 'mac-arm', label: 'Mac with Apple silicon', note: 'M1 and later. Open the .dmg and drag the app to Applications.', match: name => /arm64\.dmg$/i.test(name) },
  { id: 'mac-intel', label: 'Mac with Intel', note: 'Open the .dmg and drag the app to Applications.', match: name => /x64\.dmg$/i.test(name) },
  { id: 'linux', label: 'Linux (AppImage)', note: 'Make it executable, then open it. A .deb for Debian and Ubuntu is on the release page.', match: name => /\.AppImage$/i.test(name) },
]

function guessKind() {
  const agent = typeof navigator === 'undefined' ? '' : `${navigator.userAgent} ${navigator.platform || ''}`
  if (/Windows/i.test(agent)) return 'windows'
  if (/Mac/i.test(agent)) return 'mac-arm'
  if (/Linux/i.test(agent) && !/Android/i.test(agent)) return 'linux'
  return null
}

/** libre.show for the computer that runs the screens: what it does, and its installer for each computer. */
export default function DownloadPage() {
  const [release, setRelease] = useState(null)
  const mine = guessKind()
  useEffect(() => {
    let alive = true
    fetch(LATEST, { headers: { Accept: 'application/vnd.github+json' } })
      .then(response => (response.ok ? response.json() : null))
      .then(value => { if (alive && value?.assets) setRelease(value) }, () => {})
    return () => { alive = false }
  }, [])
  const fileFor = kind => release?.assets?.find(asset => kind.match(asset.name))
  const ordered = mine ? [...KINDS.filter(kind => kind.id === mine), ...KINDS.filter(kind => kind.id !== mine)] : KINDS
  return <main className="show-welcome show-download">
    <Link to={SHOW_HOME} className="show-download__back">‹ libre.show</Link>
    <h1>libre.show for your computer</h1>
    <p className="show-welcome__lead">The desktop app runs the screens at church: each screen on its own TV, the words for the singers on the stage-facing screen, a phone as a remote, and live translation.</p>
    <p>It keeps your services, songs and pictures on the computer, so Sunday never waits on the internet, and it syncs with your church when it can.</p>
    <ul className="show-download__list">
      {ordered.map((kind, at) => {
        const file = fileFor(kind)
        return <li key={kind.id}>
          <a className={`button${at === 0 && mine ? ' button--primary' : ''}`} href={file?.browser_download_url || RELEASES}>Download for {kind.label}</a>
          <small className="muted">{kind.note}</small>
        </li>
      })}
    </ul>
    <p className="muted">{release?.tag_name ? `The current version is ${release.tag_name.replace(/^v/, '')}. ` : ''}A new version, with the same look and sign-in as libre.show, is being tried at church now and comes as an update. Until then the app is called SyncShow.</p>
    <p className="muted">Free and open source. <a href={RELEASES} target="_blank" rel="noopener noreferrer">Every file and earlier versions ↗</a></p>
  </main>
}
