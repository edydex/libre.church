import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { SHOW_HOME, servicePath } from './paths.js'
import qrcode from 'qrcode-generator'
import SlideView from './SlideView.jsx'
import { loadDeck, screenName } from './core.js'
import { COLORS, markId, wordAt } from './marks.js'
import { openLive } from './live.js'
import { failureText } from '../lib/toast.js'

const TOOL_LABELS = { highlight: 'Highlight', underline: 'Underline', circle: 'Circle', arrow: 'Arrow', pen: 'Pen' }
const TOOL_ICONS = {
  highlight: 'M4 20h16M7 16l9-9 3 3-9 9H7v-3z',
  underline: 'M7 4v7a5 5 0 0 0 10 0V4M5 20h14',
  circle: 'M12 5c5 0 8.5 3 8.5 7s-3.5 7-8.5 7-8.5-3-8.5-7 3.5-6.5 7-7',
  arrow: 'M4 17c5-9 11-10 16-8M16 6l4 3-3 4',
  pen: 'M4 20c3-1 4-3 6-6s4-8 8-10M4 20l1-4',
}
const Icon = ({ d }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>

const store = key => ({
  read: fallback => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback } catch { return fallback } },
  write: value => { try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* storage full or off */ } },
})

/** Present one service: move through it, blank the screen, and mark words on the slide. */
export default function ShowControlPage() {
  const { syncId } = useParams()
  const [show, setShow] = useState(null)
  const [error, setError] = useState('')
  const saved = useMemo(() => ({ at: store(`libre-show:at:${syncId}`), marks: store(`libre-show:marks:${syncId}`) }), [syncId])
  const [index, setIndex] = useState(() => saved.at.read(0))
  const [blank, setBlank] = useState(false)
  const [screen, setScreen] = useState('english')
  const [marks, setMarks] = useState(() => saved.marks.read({}))
  const [history, setHistory] = useState([])
  const [tool, setTool] = useState(null)
  const [color, setColor] = useState('yellow')
  const [draft, setDraft] = useState(null)
  const [screens, setScreens] = useState(0)
  const [link, setLink] = useState('connecting')
  const [panel, setPanel] = useState(null)
  const live = useRef(null)
  const view = useRef(null)
  const gesture = useRef(null)

  useEffect(() => {
    let alive = true
    loadDeck(syncId).then(({ core, renderer, deck }) => {
      if (!alive) return
      setShow({ core, renderer, deck })
      setScreen(current => deck.screens.includes(current) ? current : deck.screens[0] || 'english')
      setIndex(current => Math.min(current, Math.max(0, deck.slides.length - 1)))
    }, reason => alive && setError(failureText(reason)))
    return () => { alive = false }
  }, [syncId])

  useEffect(() => {
    const link = openLive(syncId, { onStatus: setLink })
    link.control(setScreens)
    live.current = link
    return () => link.close()
  }, [syncId])

  const deck = show?.deck
  const slide = deck?.slides[index]
  const keyFor = (cueId, which) => `${cueId}|${which}`
  const slideMarks = slide ? marks[keyFor(slide.id, screen)] ?? [] : []

  // Everything a screen needs, sent whenever anything changes.
  useEffect(() => {
    if (!deck || !slide) return
    const current = Object.fromEntries(deck.screens.map(which => [which, marks[keyFor(slide.id, which)] ?? []]))
    live.current?.publish({ revision: deck.revision, index, cueId: slide.id, blank, marks: current,
      draft: draft ? { screen, mark: draft } : null })
    saved.at.write(index)
  }, [deck, slide, index, blank, marks, draft, screen, saved])

  useEffect(() => { saved.marks.write(marks) }, [marks, saved])

  const go = useCallback(step => {
    if (!deck) return
    setDraft(null)
    setIndex(current => Math.min(deck.slides.length - 1, Math.max(0, current + step)))
  }, [deck])

  const change = next => {
    if (!slide) return
    const key = keyFor(slide.id, screen)
    setHistory(list => [...list.slice(-49), { key, marks: marks[key] ?? [] }])
    setMarks(current => ({ ...current, [key]: next }))
  }
  const undo = () => {
    const last = history.at(-1)
    if (!last) return
    setHistory(list => list.slice(0, -1))
    setMarks(current => ({ ...current, [last.key]: last.marks }))
  }
  const clear = () => slideMarks.length && change([])

  // Clickers and keyboards: arrows, Page Up/Down, space; B blanks; 1–5 pick a tool; Esc puts it down.
  useEffect(() => {
    const keys = event => {
      if (event.target.closest?.('input, select, textarea')) return
      if (['ArrowRight', 'PageDown', ' '].includes(event.key)) { event.preventDefault(); go(1) }
      else if (['ArrowLeft', 'PageUp'].includes(event.key)) { event.preventDefault(); go(-1) }
      else if (event.key === 'b' || event.key === 'B' || event.key === '.') setBlank(value => !value)
      else if (event.key === 'Escape') setTool(null)
      else if ((event.ctrlKey || event.metaKey) && event.key === 'z') { event.preventDefault(); undo() }
      else if (/^[1-5]$/.test(event.key)) setTool(current => { const next = Object.keys(TOOL_LABELS)[Number(event.key) - 1]; return current === next ? null : next })
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })

  const point = event => view.current?.toSlide(event.clientX, event.clientY)
  const down = event => {
    const at = point(event)
    if (!at) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    if (!tool) { gesture.current = { x: event.clientX, y: event.clientY, swipe: true }; return }
    if (tool === 'pen') { const mark = { id: markId(), tool, color, points: [[Math.round(at.x), Math.round(at.y)]] }; gesture.current = { mark }; setDraft(mark); return }
    const word = wordAt(view.current.boxes, at)
    if (word < 0) { gesture.current = null; return }
    const mark = { id: markId(), tool, color, from: word, to: word }
    gesture.current = { mark, moved: false }
    setDraft(tool === 'arrow' ? null : mark)
  }
  const move = event => {
    const current = gesture.current
    if (!current?.mark) return
    const at = point(event)
    if (!at) return
    if (current.mark.tool === 'pen') {
      const last = current.mark.points.at(-1)
      if (Math.hypot(at.x - last[0], at.y - last[1]) < 5) return
      current.mark = { ...current.mark, points: [...current.mark.points, [Math.round(at.x), Math.round(at.y)]] }
      setDraft(current.mark); return
    }
    const word = wordAt(view.current.boxes, at, 140)
    if (word < 0 || word === current.mark.to) return
    current.moved = true
    current.mark = { ...current.mark, to: word }
    setDraft(current.mark.tool === 'arrow' && word === current.mark.from ? null : current.mark)
  }
  const up = event => {
    const current = gesture.current
    gesture.current = null
    if (current?.swipe) {
      const dx = event.clientX - current.x, dy = event.clientY - current.y
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1)
      return
    }
    setDraft(null)
    const mark = current?.mark
    if (!mark) return
    if (mark.tool === 'pen') { if (mark.points.length > 1) change([...slideMarks, mark]); return }
    if (mark.tool === 'arrow') { if (mark.from !== mark.to) change([...slideMarks, mark]); return }
    // A tap on a word already marked this way takes the mark off.
    if (!current.moved) {
      const existing = slideMarks.find(other => other.tool === mark.tool && other.from !== undefined
        && Math.min(other.from, other.to) <= mark.from && mark.from <= Math.max(other.from, other.to))
      if (existing) { change(slideMarks.filter(other => other !== existing)); return }
    }
    change([...slideMarks, { ...mark, from: Math.min(mark.from, mark.to), to: Math.max(mark.from, mark.to) }])
  }

  const onView = useCallback(value => { view.current = value }, [])
  const screenUrl = `${window.location.origin}${servicePath(syncId, 'screen')}?screen=${encodeURIComponent(screen)}`

  if (error) return <div className="show show--message"><Link to={SHOW_HOME}>← Services</Link><p className="error" role="alert">{error}</p></div>
  if (!show || !slide) return <div className="show show--message"><Link to={SHOW_HOME}>← Services</Link><p className="muted">Loading the service…</p></div>

  const next = deck.slides[index + 1]
  const status = screens > 0 ? `${screens} screen${screens === 1 ? '' : 's'}` : 'No screen yet'
  return <div className={`show${tool ? ' show--marking' : ''}`}>
    <header className="show__bar">
      <Link to={SHOW_HOME} className="show__back" aria-label="Back to services">‹</Link>
      <div className="show__title"><strong>{deck.title}</strong><small>{index + 1} of {deck.slides.length}{slide.group.length ? ` · ${slide.group.at(-1)}` : ''}</small></div>
      <div className="show__bar-end">
        <Link className="button show__edit" to={servicePath(syncId, 'edit')}>Edit</Link>
        {deck.screens.length > 1 && <div className="show__screens" role="group" aria-label="Screen">
          {deck.screens.map(which => <button key={which} type="button" aria-pressed={screen === which} onClick={() => setScreen(which)}>{screenName(which)}</button>)}
        </div>}
        <button type="button" className={`show__link${screens ? ' show__link--on' : ''}`} onClick={() => setPanel(panel === 'screen' ? null : 'screen')}
          aria-label={`${status}. Show on a screen`}><Icon d="M3 4h18v12H3zM8 20h8M12 16v4" />{status}</button>
      </div>
    </header>

    <main className="show__stage">
      <aside className="show__list" aria-label="Slides">
        <SlideList deck={deck} index={index} onPick={value => { setIndex(value); setPanel(null) }} />
      </aside>
      <section className="show__current">
        <div className={`show__frame${blank ? ' show__frame--blank' : ''}`}>
          <SlideView show={show} deck={deck} index={index} screen={screen} marks={slideMarks} draft={draft} onView={onView} />
          <div className="show__touch" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { gesture.current = null; setDraft(null) }} />
          {blank && <span className="show__blank-note">The screen is blank</span>}
        </div>
        <div className="show__tools" role="toolbar" aria-label="Mark the slide">
          {Object.entries(TOOL_LABELS).map(([key, label]) => <button key={key} type="button" className="show__tool" aria-pressed={tool === key}
            onClick={() => setTool(tool === key ? null : key)} title={label}><Icon d={TOOL_ICONS[key]} /><span>{label}</span></button>)}
          <span className="show__tools-end">
          <span className="show__colors">
            {Object.entries(COLORS).map(([key, value]) => <button key={key} type="button" className="show__color" aria-pressed={color === key}
              aria-label={`${key[0].toUpperCase()}${key.slice(1)}`} style={{ '--swatch': value }} onClick={() => setColor(key)} />)}
          </span>
          <button type="button" className="show__tool" onClick={undo} disabled={!history.length}><Icon d="M9 7H4V2M4 7c3-3 6-4 9-4a8 8 0 1 1-7.5 10.8" /><span>Undo</span></button>
          <button type="button" className="show__tool" onClick={clear} disabled={!slideMarks.length}><Icon d="M5 7h14M10 11v6M14 11v6M7 7l1 13h8l1-13M9 7V4h6v3" /><span>Clear</span></button>
          </span>
        </div>
        <p className="show__hint muted">{tool === 'pen' ? 'Draw on the slide.' : tool === 'arrow' ? 'Drag from one word to another.'
          : tool ? 'Drag across words, or tap one. Tap a marked word again to take it off.' : 'Pick a tool to mark the slide. Swipe the slide to move on.'}</p>
      </section>
      <section className="show__side">
        <div className="show__nav">
          <button type="button" className="button" onClick={() => go(-1)} disabled={index === 0}>‹ Back</button>
          <button type="button" className={`button${blank ? ' button--primary' : ''}`} aria-pressed={blank} onClick={() => setBlank(!blank)}>{blank ? 'Show' : 'Blank'}</button>
          <button type="button" className="button button--primary" onClick={() => go(1)} disabled={index >= deck.slides.length - 1}>Next ›</button>
        </div>
        <div className="show__next">
          {next ? <button type="button" className="show__next-slide" onClick={() => go(1)} aria-label="Go to the next slide">
            <SlideView show={show} deck={deck} index={index + 1} screen={screen} marks={marks[keyFor(next.id, screen)] ?? []} animate={false} />
          </button> : null}
          <div className="show__next-text">
            <small className="muted">Next</small>
            <span>{next ? slideLabel(next) : 'End of the service'}</span>
            <button type="button" className="button show__all" onClick={() => setPanel(panel === 'slides' ? null : 'slides')}>All slides</button>
          </div>
        </div>
      </section>
    </main>

    {panel === 'slides' && <div className="show__sheet" role="dialog" aria-label="All slides">
      <div className="show__sheet-head"><strong>All slides</strong><button type="button" className="button" onClick={() => setPanel(null)}>Done</button></div>
      <SlideList deck={deck} index={index} onPick={value => { setIndex(value); setPanel(null) }} />
    </div>}
    {panel === 'screen' && <ScreenSheet url={screenUrl} screen={screen} link={link} onClose={() => setPanel(null)} />}
  </div>
}

/** The first words of a slide, for slides whose title says only which song or section it is in. */
function firstLine(cue) {
  for (const channel of Object.values(cue.channels || {})) for (const block of channel.blocks || []) {
    const text = block.type === 'text' ? block.text : block.type === 'bible' ? block.verses?.map(verse => verse.text).join(' ') : ''
    const line = String(text || '').split('\n').map(part => part.trim()).find(Boolean)
    if (line) return line.length > 60 ? `${line.slice(0, 58)}…` : line
  }
  return ''
}

function slideLabel(item) {
  const group = item.group[0] || ''
  const title = item.title.startsWith(`${group} — `) ? item.title.slice(group.length + 3) : item.title
  if (!title || title === group || /^slide-\d+$/.test(title)) return firstLine(item.cue) || title || item.kind
  return title
}

function SlideList({ deck, index, onPick }) {
  const list = useRef(null)
  useEffect(() => { list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' }) }, [index])
  let lastGroup = ''
  return <ol className="show__slides" ref={list}>
    {deck.slides.map(item => {
      // One heading per song, reading or section.
      const group = item.group[0] || ''
      const heading = group && group !== lastGroup ? group : ''
      lastGroup = group || lastGroup
      return <li key={item.id}>
        {heading && <span className="show__group">{heading}</span>}
        <button type="button" aria-current={item.index === index} onClick={() => onPick(item.index)}>
          <span className="show__number">{item.index + 1}</span><span>{slideLabel(item)}</span>
        </button>
      </li>
    })}
  </ol>
}

function ScreenSheet({ url, screen, link, onClose }) {
  const code = useMemo(() => { const qr = qrcode(0, 'M'); qr.addData(url); qr.make(); return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true }) }, [url])
  const [copied, setCopied] = useState(false)
  return <div className="show__sheet" role="dialog" aria-label="Show on a screen">
    <div className="show__sheet-head"><strong>Show on a screen</strong><button type="button" className="button" onClick={onClose}>Done</button></div>
    <p>Open this on the computer that drives the TV or projector, signed in to libre.church. It shows the {screenName(screen)} slides full screen.</p>
    <div className="show__qr" dangerouslySetInnerHTML={{ __html: code }} />
    <p className="show__url">{url}</p>
    <div className="editor__actions">
      <button type="button" className="button button--primary" onClick={() => window.open(url, 'libre-show-screen', 'popup,width=960,height=540')}>Open on this computer</button>
      <button type="button" className="button" onClick={() => navigator.clipboard?.writeText(url).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy link'}</button>
    </div>
    {link === 'unavailable' && <p className="muted">The church server doesn’t pass slides between devices yet, so a screen must be opened on this computer for now.</p>}
  </div>
}
