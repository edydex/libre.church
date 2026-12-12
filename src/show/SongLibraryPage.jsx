import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useCached } from '../lib/cache.js'
import { useProfile } from '../lib/profile.js'
import { SONGS, listSongs } from './library.js'
import PageHead from './PageHead.jsx'

// Who can see a song, in the church workspace's words, from the most public to the least.
export const PUBLICATION = { published: 'Published', members: 'Members', unlisted: 'Unlisted', private: 'Private' }
const LEVEL = Object.keys(PUBLICATION)

const updated = value => value ? new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : ''
// Each column, and what it sorts by (songs without a category sort last).
const COLUMNS = [
  ['title', 'English title', song => song.title],
  ['russianTitle', 'Russian title', song => song.russianTitle],
  ['category', 'Category', song => song.categories.join(', ') || '￿'],
  ['songbook', 'Publication status', song => String(LEVEL.includes(song.songbook) ? LEVEL.indexOf(song.songbook) : LEVEL.length)],
  ['updatedAt', 'Updated', song => song.updatedAt || ''],
]

/** Songs: the church's song library as a table, to find, sort, add and change songs. */
export default function SongLibraryPage() {
  const { profile } = useProfile()
  const navigate = useNavigate()
  const may = profile?.permissions?.includes('songs')
  const songs = useCached(may ? SONGS : null, listSongs, { maxAge: 0 })
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [sort, setSort] = useState({ by: 'title', down: false })
  // Anything missing reads as empty, so an odd copy can't take the page down.
  const all = useMemo(() => (Array.isArray(songs.data) ? songs.data : []).map(song => ({ ...song, title: song.title || '', russianTitle: song.russianTitle || '',
    authors: Array.isArray(song.authors) ? song.authors : [], categories: Array.isArray(song.categories) ? song.categories : [] })), [songs.data])
  const categories = useMemo(() => {
    const counts = new Map()
    for (const song of all) for (const name of song.categories) counts.set(name, (counts.get(name) || 0) + 1)
    return [...counts].sort(([a], [b]) => a.localeCompare(b))
  }, [all])
  const shown = useMemo(() => {
    const words = search.trim().toLowerCase()
    const key = COLUMNS.find(([id]) => id === sort.by)[2]
    return all.filter(song => (!category || song.categories.includes(category))
      && (!words || `${song.title} ${song.russianTitle} ${song.authors.join(' ')}`.toLowerCase().includes(words)))
      .sort((a, b) => (sort.down ? -1 : 1) * (String(key(a)).localeCompare(String(key(b))) || a.title.localeCompare(b.title)))
  }, [all, search, category, sort])
  if (!may) return <section className="stack"><PageHead title="Songs">Adding and changing songs needs the “Songs” permission. Ask your church’s administrator.</PageHead></section>
  const header = ([id, label]) => <th key={id} scope="col" className={`show-songs__${id}`} aria-sort={sort.by === id ? (sort.down ? 'descending' : 'ascending') : undefined}>
    <button type="button" onClick={() => setSort({ by: id, down: sort.by === id ? !sort.down : id === 'updatedAt' })}>
      {label}<span aria-hidden="true">{sort.by === id ? (sort.down ? ' ↓' : ' ↑') : ''}</span></button></th>
  return <section className="stack show-library">
    <PageHead title="Songs" action={<Link className="button button--primary" to="/songs/new">New song</Link>}>
      The church’s songs, for services and the songbook.</PageHead>
    <div className="show-library__find">
      <label className="field"><span className="sr-only">Find a song</span>
        <input type="search" placeholder="Find by title or author" value={search} onChange={event => setSearch(event.target.value)} /></label>
      {categories.length > 0 && <div className="show-library__filter" role="group" aria-label="Category">
        <button type="button" aria-pressed={!category} onClick={() => setCategory('')}>All</button>
        {categories.map(([name, count]) => <button key={name} type="button" aria-pressed={category === name} onClick={() => setCategory(category === name ? '' : name)}>
          {name} <span>{count}</span></button>)}
      </div>}
    </div>
    {songs.error && !songs.data && <p className="error" role="alert">{songs.error}</p>}
    {!songs.data && !songs.error && <p className="muted">Loading…</p>}
    {songs.data && <p className="muted show-library__count">{shown.length === all.length ? `${all.length} songs` : `${shown.length} of ${all.length} songs`}</p>}
    {shown.length > 0 && <div className="show-songs">
      <table>
        <thead><tr>{COLUMNS.map(header)}</tr></thead>
        <tbody>{shown.map(song => <tr key={song.id} onClick={event => { if (!event.target.closest('a')) navigate(`/songs/${song.id}`) }}>
          <td className="show-songs__title"><Link to={`/songs/${song.id}`}>{song.title}</Link>
            {song.russianTitle && song.russianTitle !== song.title && <span className="show-songs__also">{song.russianTitle}</span>}</td>
          <td className="show-songs__russianTitle">{song.russianTitle}</td>
          <td className="show-songs__category">{song.categories.join(', ')}</td>
          <td className="show-songs__songbook">{PUBLICATION[song.songbook]}</td>
          <td className="show-songs__updatedAt">{updated(song.updatedAt)}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    {songs.data && !shown.length && <p className="muted">{all.length ? 'No song matches.' : 'No songs yet. Add the first one.'}</p>}
  </section>
}
