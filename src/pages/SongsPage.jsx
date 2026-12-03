import { useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { churchContent } from '../lib/church.js'
import { useCached } from '../lib/cache.js'

const SONGS_FRESH_FOR = 10 * 60_000

const plain = value => String(value || '').toLocaleLowerCase()

/** The church's published songs, searchable by title, other titles and authors. */
export function SongsPage() {
  const catalog = useCached('content:/catalogs/songs', () => churchContent('/catalogs/songs'), { maxAge: SONGS_FRESH_FOR })
  const songs = catalog.data ? (Array.isArray(catalog.data.items) ? catalog.data.items : []) : null
  const error = songs ? '' : catalog.error
  const [query, setQuery] = useState('')
  const shown = useMemo(() => (songs || []).filter(song => !query.trim()
    || plain([song.title, song.alternateTitle, ...(song.authors || [])].join(' ')).includes(plain(query.trim())))
    .sort((a, b) => String(a.title).localeCompare(String(b.title))), [songs, query])
  return <section className="stack">
    <h1>Songs</h1>
    <label className="field">Search<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Title or author" /></label>
    {error && <p className="error" role="alert">{error}</p>}
    {!songs && !error && <p className="muted" role="status">Loading…</p>}
    {songs && !shown.length && <p className="muted">{songs.length ? 'No songs match your search.' : 'Your church has not published any songs yet.'}</p>}
    <ul className="songs">{shown.map(song => <li key={song.id}><Link to={`/songs/${encodeURIComponent(song.id)}`}>
      <strong>{song.title}</strong>{song.alternateTitle && <span className="muted"> · {song.alternateTitle}</span>}
      {song.authors?.length > 0 && <small className="muted">{song.authors.join(', ')}</small>}
    </Link></li>)}</ul>
  </section>
}

/** One song: lyrics, the second language when there is one, and chords for the band. */
export function SongPage() {
  const { id } = useParams()
  const path = `/content/songs/${encodeURIComponent(id)}`
  const saved = useCached(`content:${path}`, () => churchContent(path), { maxAge: SONGS_FRESH_FOR })
  const song = saved.data || null
  const error = song ? '' : saved.error
  const [view, setView] = useState('lyrics')
  if (error) return <section className="stack"><Link to="/songs">← Songs</Link><p className="error" role="alert">{error}</p></section>
  if (!song) return <p className="muted" role="status">Loading…</p>
  const views = [['lyrics', song.lyrics, 'Lyrics'], ['russian', song.russianLyrics, song.russianTitle ? 'Русский' : 'Second language'],
    ['chords', song.chordSheet, 'Chords'], ['russianChords', song.russianChordSheet, 'Аккорды']].filter(([, text]) => text)
  const current = views.find(([key]) => key === view) || views[0]
  return <section className="stack song">
    <Link to="/songs">← Songs</Link>
    <div><h1>{current?.[0]?.startsWith('russian') && song.russianTitle ? song.russianTitle : song.title}</h1>
      {song.authors?.length > 0 && <p className="muted">{song.authors.join(', ')}</p>}</div>
    {views.length > 1 && <div className="song__views" role="tablist">{views.map(([key, , label]) => <button key={key} type="button" role="tab"
      aria-selected={current[0] === key} className={`button${current[0] === key ? ' button--primary' : ''}`} onClick={() => setView(key)}>{label}</button>)}</div>}
    {current ? <pre className={`song__text${current[0].toLowerCase().includes('chords') ? ' song__text--chords' : ''}`}>{current[1]}</pre>
      : <p className="muted">This song has no words yet.</p>}
    {song.publicPageUrl && <ShareSong song={song} />}
    {(song.copyright || song.ccliNumber) && <p className="muted song__rights">{[song.copyright, song.ccliNumber ? `CCLI ${song.ccliNumber}` : ''].filter(Boolean).join(' · ')}</p>}
  </section>
}

/** The song's page on the church website, to send to someone without an account (a home group guest). */
function ShareSong({ song }) {
  const [note, setNote] = useState('')
  const share = async () => {
    try {
      if (navigator.share) { await navigator.share({ title: song.title, url: song.publicPageUrl }); return }
    } catch { return /* closed the share sheet */ }
    try { await navigator.clipboard.writeText(song.publicPageUrl); setNote('Link copied.') } catch { setNote(song.publicPageUrl) }
  }
  return <p className="song__share"><button type="button" className="button" onClick={() => void share()}>Share link</button>
    {note && <span className="muted" role="status"> {note}</span>}</p>
}
