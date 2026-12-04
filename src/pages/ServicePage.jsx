import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import Avatar from '../components/Avatar.jsx'
import { churchApi } from '../lib/church.js'
import { peek, cacheKey, useCached } from '../lib/cache.js'
import { formatDay, formatTime } from '../lib/format.js'
import { useChurchState } from '../ChurchContext.jsx'
import StatusMark from '../components/StatusMark.jsx'
import SignIn from './SignIn.jsx'

const TAB_KEY = 'libre-church:service-tab'
const readTab = () => { try { return localStorage.getItem(TAB_KEY) || 'order' } catch { return 'order' } }
const KIND = { song: 'Song', scripture: 'Reading', sermon: 'Sermon', other: '' }

/**
 * One service date, opened from Serving: when and where, your part, the order of service (songs
 * open their words and chords), and everyone on each team with their answer. ‹ › or a swipe step
 * through your other dates; the page reopens on the section you looked at last.
 */
export default function ServicePage() {
  const { key: raw } = useParams()
  const service = decodeURIComponent(raw || '')
  const { session, church } = useChurchState()
  const navigate = useNavigate()
  const [tab, setTab] = useState(readTab)
  const touch = useRef(null)
  const saved = useCached(session ? `community/serving/service?${service}` : null,
    () => churchApi('community/serving/service', { method: 'POST', body: { service } }))
  const data = saved.data
  const choose = value => { setTab(value); try { localStorage.setItem(TAB_KEY, value) } catch { /* storage off */ } }
  // ‹ › through the dates on your own schedule, in order.
  const mine = [...new Set((peek(cacheKey('community/serving/me'))?.value?.assignments || []).map(row => row.service).filter(Boolean))]
  const at = mine.indexOf(service)
  const go = step => { const next = mine[at + step]; if (at >= 0 && next) navigate(`/serving/${encodeURIComponent(next)}`, { replace: true }) }
  const back = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/serving'))

  if (!session) return <section className="stack"><button type="button" className="link-button" onClick={back}>← Serving</button>
    <SignIn reason={`Sign in to see the plan and teams for this service at ${church?.name}.`} /></section>
  if (!data) return <section className="stack"><button type="button" className="link-button" onClick={back}>← Serving</button>
    {saved.error ? <p className="error" role="alert">{saved.error}</p> : <p className="muted" role="status">Loading…</p>}</section>

  const tabs = [['order', 'Order'], ['teams', 'Teams'], ...(data.note ? [['notes', 'Notes']] : [])]
  const shown = tabs.some(([value]) => value === tab) ? tab : 'order'
  const swipeStart = event => { const point = event.touches[0]; touch.current = { x: point.clientX, y: point.clientY } }
  const swipeEnd = event => {
    if (!touch.current) return
    const point = event.changedTouches[0]
    const dx = point.clientX - touch.current.x, dy = point.clientY - touch.current.y
    touch.current = null
    if (Math.abs(dx) > 70 && Math.abs(dy) < 50) go(dx < 0 ? 1 : -1)
  }
  const scheduleIt = () => {
    try { localStorage.setItem('libre-church:serving-view', 'schedule'); localStorage.setItem('libre-church:lead-date', service) } catch { /* storage off */ }
    navigate('/serving')
  }

  return <section className="stack service" onTouchStart={swipeStart} onTouchEnd={swipeEnd}>
    <button type="button" className="link-button" onClick={back}>← Serving</button>
    <header className="service__head">
      {at >= 0 && <button type="button" className="lead__arrow" aria-label="Previous date" disabled={at === 0} onClick={() => go(-1)}>‹</button>}
      <div className="service__title">
        <p className="service__when">{formatDay(data.date, data.timeZone)} · {formatTime(data.startsAt, data.timeZone)}</p>
        <h1>{data.title}{data.cancelled ? ' (cancelled)' : ''}</h1>
        {data.location && <p className="muted">{data.location}</p>}
      </div>
      {at >= 0 && <button type="button" className="lead__arrow" aria-label="Next date" disabled={at === mine.length - 1} onClick={() => go(1)}>›</button>}
    </header>
    {data.mine.length > 0 && <div className="service__mine">
      {data.mine.map(row => <span key={row.id} className="chip"><StatusMark status={row.status} />{row.position}
        <span className="muted">{data.teams.find(team => team.id === row.team)?.name}</span></span>)}
    </div>}
    {data.schedules && <button type="button" className="button" onClick={scheduleIt}>Schedule this date</button>}

    <div className="tabs" role="tablist">
      {tabs.map(([value, label]) => <button key={value} type="button" role="tab" aria-selected={shown === value}
        className={shown === value ? 'tabs__item tabs__item--on' : 'tabs__item'} onClick={() => choose(value)}>{label}</button>)}
    </div>

    {shown === 'order' && (data.order === null
      ? <p className="card muted">The order of service for this date isn’t planned yet.</p>
      : <ol className="order">
        {data.order.map((line, index) => {
          const inside = <>
            <span className="order__kind">{KIND[line.kind]}</span>
            <span className="order__title">{line.title}</span>
            {line.key && <span className="key-badge" title={`Key of ${line.key}`}>{line.key}</span>}
          </>
          return <li key={index} className={`order__line order__line--${line.kind}`}>
            {line.songId ? <Link to={`/songs/${encodeURIComponent(line.songId)}`} className="order__open">{inside}<span className="slot__chevron" aria-hidden="true">›</span></Link> : <div className="order__open">{inside}</div>}
          </li>
        })}
      </ol>)}

    {shown === 'teams' && (data.teams.length === 0 ? <p className="card muted">No teams are serving on this date.</p> : data.teams.map(team => {
      const people = team.positions.flatMap(position => position.people)
      const count = status => people.filter(person => person.status === status).length
      return <div key={team.id} className="card team">
        <div className="team__head"><h2>{team.name}</h2>
          <span className="team__counts"><StatusMark status="accepted" />{count('accepted')} <StatusMark status="pending" />{count('pending')} <StatusMark status="declined" />{count('declined')}</span>
        </div>
        {team.positions.map(position => <div key={position.name} className="team__position">
          <p className="team__position-name">{position.name}{position.needed > 1 ? <span className="muted"> · {position.needed} needed</span> : null}</p>
          {position.people.length === 0 && <p className="muted team__empty">Nobody yet</p>}
          {position.people.map((person, index) => <div key={index} className={`team__person${person.me ? ' team__person--me' : ''}`}>
            <Avatar name={person.name} initials={person.initials} photoUrl={person.photoUrl} size={36} />
            <span>{person.name}{person.me ? <span className="muted"> (you)</span> : null}</span>
            <StatusMark status={person.status} />
          </div>)}
        </div>)}
      </div>
    }))}

    {shown === 'notes' && <p className="card service__note">{data.note}</p>}
  </section>
}
