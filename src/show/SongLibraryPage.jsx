import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useCached } from '../lib/cache.js'
import { useProfile } from '../lib/profile.js'
import { listSongs } from './library.js'

export const SONGBOOK = { published: 'On the website', members: 'Members', unlisted: 'Link only', private: 'Not in the songbook' }

/** Songs: the church's song library, to find, add and change songs. */
export default function SongLibraryPage() {
  const { profile } = useProfile()
  const may = profile?.permissions?.includes('songs')
  const songs = useCached(may ? 'show/songs' : null, listSongs, { maxAge: 0 })
  const [search, setSearch] = useState('')
  const shown = useMemo(() => {
    const words = search.trim().toLowerCase()
    return (songs.data || []).filter(song => !words || `${song.title} ${song.russianTitle} ${song.authors.join(' ')}`.toLowerCase().includes(words))
  }, [songs.data, search])
  if (!may) return <section className="stack"><h1>Songs</h1><p className="muted">Adding and changing songs needs the “Songs” permission. Ask your church’s administrator.</p></section>
  return <section className="stack show-library">
    <div className="show-library__head">
      <h1>Songs</h1>
      <Link className="button button--primary" to="/songs/new">New song</Link>
    </div>
    <label className="field"><span className="sr-only">Find a song</span>
      <input type="search" placeholder="Find a song by title or author" value={search} onChange={event => setSearch(event.target.value)} /></label>
    {songs.error && !songs.data && <p className="error" role="alert">{songs.error}</p>}
    {!songs.data && !songs.error && <p className="muted">Loading…</p>}
    {songs.data && <p className="muted show-library__count">{shown.length === songs.data.length ? `${songs.data.length} songs` : `${shown.length} of ${songs.data.length} songs`}</p>}
    <ul className="show-library__list">
      {shown.map(song => <li key={song.id}><Link to={`/songs/${song.id}`}>
        <span className="show-library__titles"><strong>{song.title}</strong>{song.russianTitle && song.russianTitle !== song.title && <span>{song.russianTitle}</span>}</span>
        <span className="muted show-library__meta">{[song.authors.join(', '), SONGBOOK[song.songbook]].filter(Boolean).join(' · ')}</span>
      </Link></li>)}
    </ul>
    {songs.data && !shown.length && <p className="muted">{songs.data.length ? 'No song matches.' : 'No songs yet. Add the first one.'}</p>}
  </section>
}
