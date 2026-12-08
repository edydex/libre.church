import { useId, useState } from 'react'
import { churchApi } from '../lib/church.js'

const LANGUAGE_KEY = 'libre-church:invite-language'
const LANGUAGES = [['en', 'English'], ['ru', 'Русский']]
const readLanguage = () => { try { return localStorage.getItem(LANGUAGE_KEY) === 'ru' ? 'ru' : 'en' } catch { return 'en' } }

/** What the church did with an invitation, in a sentence for the person who sent it. */
export function inviteMessage(result) {
  const name = result?.person?.name || 'They'
  const team = result?.team?.name
  switch (result?.outcome) {
    case 'resent': return `Invitation sent to ${name} again.`
    case 'member': return `${name} already uses the app.${team ? ` They’re on ${team}.` : ''}`
    case 'waiting': return `${name} already has an invitation waiting.${team ? ` They’re on ${team}.` : ''}`
    default: return `Invitation sent to ${name}.${team ? ` They’re on ${team} now.` : ''}`
  }
}

/**
 * Invite someone to the church app by email: a church leader invites anyone, a team leader invites onto
 * their team (`team`). The invitation gives Basic access; it opens libre.church and works for a week.
 */
export default function InviteForm({ team = null, onDone, onCancel }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [language, setLanguage] = useState(readLanguage)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const languageLabel = useId()
  const pickLanguage = value => { setLanguage(value); try { localStorage.setItem(LANGUAGE_KEY, value) } catch { /* storage off */ } }
  const send = async event => {
    event.preventDefault()
    setBusy(true); setError('')
    try {
      const result = await churchApi('community/invite', { method: 'POST', body: { name, email, language, teamId: team?.id ?? null } })
      onDone(result)
    } catch (reason) {
      setError(reason.status === 429 ? 'Too many invitations. Please wait a little and try again.' : reason.message)
    } finally { setBusy(false) }
  }
  return <form className="invite stack" onSubmit={send}>
    <h3 className="invite__title">{team ? `Invite someone to ${team.name}` : 'Invite someone'}</h3>
    <label className="field">Name
      <input value={name} onChange={event => setName(event.target.value)} autoComplete="off" autoCapitalize="words" maxLength={120} />
    </label>
    <label className="field">Email
      <input type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="off" autoCapitalize="none" inputMode="email" required />
    </label>
    <div className="setting">
      <span id={languageLabel}>Email in</span>
      <div className="segments segments--small" role="radiogroup" aria-labelledby={languageLabel}>
        {LANGUAGES.map(([value, label]) => <button key={value} type="button" role="radio" aria-checked={language === value}
          className={language === value ? 'segments__item segments__item--on' : 'segments__item'} onClick={() => pickLanguage(value)}>{label}</button>)}
      </div>
    </div>
    <p className="muted invite__hint">They get an email with a link to this app. It works for a week; after that they can sign in here with the same email.</p>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="serving__actions">
      <button className="button button--primary" disabled={busy}>{busy ? 'Sending…' : 'Send invitation'}</button>
      <button type="button" className="button" disabled={busy} onClick={onCancel}>Cancel</button>
    </div>
  </form>
}
