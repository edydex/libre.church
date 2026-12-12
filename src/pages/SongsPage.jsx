import { useEffect, useMemo, useRef, useState } from 'react'
import qrcode from 'qrcode-generator'
import { Link, useParams } from 'react-router-dom'
import { churchContent } from '../lib/church.js'
import { useCached } from '../lib/cache.js'

const SONGS_FRESH_FOR = 10 * 60_000

const plain = value => String(value || '').toLocaleLowerCase()

const categoriesOf = song => Array.isArray(song.categories) ? song.categories.filter(name => typeof name === 'string' && name) : []

/** The church's published songs, searchable by title, other titles and authors, and filtered by category
 * (Communal, Choir, Youth…) once the church server lists them. */
export function SongsPage() {
  const catalog = useCached('content:/catalogs/songs', () => churchContent('/catalogs/songs'), { maxAge: SONGS_FRESH_FOR })
  const songs = catalog.data ? (Array.isArray(catalog.data.items) ? catalog.data.items : []) : null
  const error = songs ? '' : catalog.error
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState('')
  const categories = useMemo(() => {
    const counts = new Map()
    for (const song of songs || []) for (const name of categoriesOf(song)) counts.set(name, (counts.get(name) || 0) + 1)
    return [...counts].sort(([a], [b]) => a.localeCompare(b))
  }, [songs])
  // A category no song has any more shows every song again.
  const category = categories.some(([name]) => name === chosen) ? chosen : ''
  const shown = useMemo(() => (songs || []).filter(song => (!category || categoriesOf(song).includes(category)) && (!query.trim()
    || plain([song.title, song.alternateTitle, ...(song.authors || [])].join(' ')).includes(plain(query.trim()))))
    .sort((a, b) => String(a.title).localeCompare(String(b.title))), [songs, query, category])
  return <section className="stack">
    <h1>Songs</h1>
    <label className="field">Search<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Title or author" /></label>
    {categories.length > 0 && <div className="songs-filter" role="group" aria-label="Category">
      <button type="button" aria-pressed={!category} onClick={() => setChosen('')}>All</button>
      {categories.map(([name, count]) => <button key={name} type="button" aria-pressed={category === name} onClick={() => setChosen(category === name ? '' : name)}>
        {name} <span>{count}</span></button>)}
    </div>}
    {error && <p className="error" role="alert">{error}</p>}
    {!songs && !error && <p className="muted" role="status">Loading…</p>}
    {songs && !shown.length && <p className="muted">{songs.length ? (category && !query.trim() ? `No ${category} songs.` : 'No songs match your search.') : 'Your church has not published any songs yet.'}</p>}
    <ul className="songs">{shown.map(song => <li key={song.id}><Link to={`/songs/${encodeURIComponent(song.id)}`}>
      <strong>{song.title}</strong>{song.alternateTitle && <span className="muted"> · {song.alternateTitle}</span>}
      {song.authors?.length > 0 && <small className="muted">{song.authors.join(', ')}</small>}
      {categoriesOf(song).length > 0 && <small className="songs__categories">{categoriesOf(song).join(' · ')}</small>}
    </Link></li>)}</ul>
  </section>
}

const SONG_PREFS = 'libre-church:song-view'
const readPrefs = () => { try { return JSON.parse(localStorage.getItem(SONG_PREFS) || '{}') } catch { return {} } }
const writePrefs = prefs => { try { localStorage.setItem(SONG_PREFS, JSON.stringify(prefs)) } catch { /* storage off */ } }
const deviceLanguage = () => (typeof navigator !== 'undefined' && /^(ru|uk|be)\b/i.test(navigator.language || '')) ? 'ru' : 'en'

/**
 * One song: English or Russian, with or without chords (remembered for the next song), and
 * Share / QR at the top, where they are found without scrolling past the words.
 */
export function SongPage() {
  const { id } = useParams()
  const path = `/content/songs/${encodeURIComponent(id)}`
  const saved = useCached(`content:${path}`, () => churchContent(path), { maxAge: SONGS_FRESH_FOR })
  const song = saved.data || null
  const error = song ? '' : saved.error
  const [prefs, setPrefs] = useState(readPrefs)
  const [qr, setQr] = useState(false)
  if (error) return <section className="stack"><Link to="/songs">← Songs</Link><p className="error" role="alert">{error}</p></section>
  if (!song) return <p className="muted" role="status">Loading…</p>
  const choose = patch => { const next = { ...prefs, ...patch }; setPrefs(next); writePrefs(next) }
  const languages = [['en', 'English', song.lyrics || song.chordSheet], ['ru', 'Русский', song.russianLyrics || song.russianChordSheet]].filter(([, , text]) => text)
  const language = languages.find(([key]) => key === (prefs.language || deviceLanguage()))?.[0] || languages[0]?.[0]
  const words = language === 'ru' ? song.russianLyrics : song.lyrics
  const chords = language === 'ru' ? song.russianChordSheet : song.chordSheet
  const showChords = Boolean(chords) && (prefs.chords || !words)
  const text = showChords ? chords : words
  const title = language === 'ru' && song.russianTitle ? song.russianTitle : song.title
  return <section className="stack song">
    <Link to="/songs">← Songs</Link>
    <header className="song__head">
      <div><h1>{title}</h1>{song.authors?.length > 0 && <p className="muted">{song.authors.join(', ')}</p>}</div>
      {song.publicPageUrl && <ShareSong song={song} title={title} onQr={() => setQr(true)} />}
    </header>
    {(languages.length > 1 || chords) && <div className="song__controls">
      {languages.length > 1 && <div className="segments song__languages" role="tablist" aria-label="Language">
        {languages.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={language === key}
          className={language === key ? 'segments__item segments__item--on' : 'segments__item'} onClick={() => choose({ language: key })}>{label}</button>)}
      </div>}
      {chords && words && <label className="song__chords"><input type="checkbox" checked={showChords} onChange={event => choose({ chords: event.target.checked })} />Chords</label>}
    </div>}
    {text ? <pre className={`song__text${showChords ? ' song__text--chords' : ''}`}>{text}</pre> : <p className="muted">This song has no words yet.</p>}
    {(song.copyright || song.ccliNumber) && <p className="muted song__rights">{[song.copyright, song.ccliNumber ? `CCLI ${song.ccliNumber}` : ''].filter(Boolean).join(' · ')}</p>}
    {qr && <SongQr url={song.publicPageUrl} title={title} onClose={() => setQr(false)} />}
  </section>
}

const ShareIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" /></svg>
const QrIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2M14 18h2v2M18 18h2v2h-2" /></svg>

/** The song's page on the church website, to send to someone without an account (a home group guest). */
function ShareSong({ song, title, onQr }) {
  const [note, setNote] = useState('')
  const share = async () => {
    try {
      if (navigator.share) { await navigator.share({ title, url: song.publicPageUrl }); return }
    } catch { return /* closed the share sheet */ }
    try { await navigator.clipboard.writeText(song.publicPageUrl); setNote('Link copied') } catch { setNote(song.publicPageUrl) }
  }
  return <div className="song__share">
    <button type="button" className="song__icon" aria-label="Share link" title="Share link" onClick={() => void share()}><ShareIcon /></button>
    <button type="button" className="song__icon" aria-label="Show QR code" title="QR code" onClick={onQr}><QrIcon /></button>
    {note && <span className="muted song__note" role="status">{note}</span>}
  </div>
}

/** A QR code of the song's link, big enough to scan across a room; drawn here, nothing is sent anywhere. */
function SongQr({ url, title, onClose }) {
  const dialog = useRef(null)
  useEffect(() => { const node = dialog.current; node?.showModal?.(); return () => node?.close?.() }, [])
  const code = qrcode(0, 'M')
  code.addData(url)
  code.make()
  const size = code.getModuleCount()
  let cells = ''
  for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) if (code.isDark(row, col)) cells += `M${col} ${row}h1v1h-1z`
  return <dialog ref={dialog} className="song__qr" onClose={onClose} onClick={event => { if (event.target === dialog.current) onClose() }}>
    <h2>{title}</h2>
    <svg viewBox={`-3 -3 ${size + 6} ${size + 6}`} role="img" aria-label={`QR code for ${url}`} shapeRendering="crispEdges">
      <rect x="-3" y="-3" width={size + 6} height={size + 6} fill="#fff" /><path d={cells} fill="#000" />
    </svg>
    <p className="muted">Scan to open the song</p>
    <button type="button" className="button" onClick={onClose}>Close</button>
  </dialog>
}
