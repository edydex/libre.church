import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { canvasObjects, newCanvasObject } from './editing.js'

// A free-form slide: text, pictures, circles and braces placed anywhere. Each object is drawn by
// the projector's renderer underneath; this layer only shows where they are and lets them be
// moved, resized, turned and typed in. A change is written when the drag or the typing ends.
const COLORS = [['#ffffff', 'White'], ['#ffc000', 'Yellow'], ['#5fb8ff', 'Blue'], ['#ff6a55', 'Red'], ['#7bd88f', 'Green'], ['#000000', 'Black']]
const clamp = (value, low, high) => Math.min(high, Math.max(low, value))
const percent = value => `${value * 100}%`

/** Keeps a frame inside the slide, as the server requires. */
function inside(frame) {
  const width = clamp(frame.width, 0.01, 1), height = clamp(frame.height, 0.01, 1)
  return { ...frame, width, height, x: clamp(frame.x, 0, 1 - width), y: clamp(frame.y, 0, 1 - height) }
}

export default function CanvasEditor({ project, itemId, screen, surface, tools, onChange, onPicture, busy }) {
  const saved = canvasObjects(project, itemId, screen)
  const [objects, setObjects] = useState(saved)
  const [selectedId, setSelectedId] = useState(null)
  const [typing, setTyping] = useState(null)
  const layer = useRef(null)
  const gesture = useRef(null)
  useEffect(() => { setObjects(saved) }, [saved])
  useEffect(() => { setSelectedId(null); setTyping(null) }, [itemId, screen])
  const selected = objects.find(object => object.id === selectedId) || null

  /** The renderer's own box for an object, moved along while dragging. */
  const nodeOf = id => surface?.querySelectorAll('.native-canvas-object')[objects.findIndex(object => object.id === id)] || null
  const place = (id, frame) => {
    const node = nodeOf(id)
    if (node) Object.assign(node.style, { left: percent(frame.x), top: percent(frame.y), width: percent(frame.width), height: percent(frame.height), transform: `rotate(${frame.rotation}deg)` })
  }
  const write = next => { setObjects(next); onChange(next) }
  const patch = change => selected && write(objects.map(object => object.id === selected.id ? { ...object, ...change } : object))

  const begin = (event, object, kind) => {
    if (event.button !== 0 || typing) return
    event.preventDefault(); event.stopPropagation()
    setSelectedId(object.id)
    const rect = layer.current.getBoundingClientRect(), f = object.frame
    gesture.current = { id: object.id, kind, rect, x: event.clientX, y: event.clientY, frame: f, moved: false,
      angle: Math.atan2(event.clientY - (rect.top + (f.y + f.height / 2) * rect.height), event.clientX - (rect.left + (f.x + f.width / 2) * rect.width)) }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const move = event => {
    const g = gesture.current
    if (!g) return
    const dx = (event.clientX - g.x) / g.rect.width, dy = (event.clientY - g.y) / g.rect.height
    if (Math.abs(event.clientX - g.x) + Math.abs(event.clientY - g.y) > 3) g.moved = true
    let f = { ...g.frame }
    if (g.kind === 'move') f = inside({ ...f, x: f.x + dx, y: f.y + dy })
    if (g.kind === 'resize') {
      const angle = f.rotation * Math.PI / 180, px = event.clientX - g.x, py = event.clientY - g.y
      f.width = clamp(f.width + (px * Math.cos(angle) + py * Math.sin(angle)) / g.rect.width, 0.01, 1 - f.x)
      f.height = clamp(f.height + (-px * Math.sin(angle) + py * Math.cos(angle)) / g.rect.height, 0.01, 1 - f.y)
    }
    if (g.kind === 'rotate') {
      const angle = Math.atan2(event.clientY - (g.rect.top + (f.y + f.height / 2) * g.rect.height), event.clientX - (g.rect.left + (f.x + f.width / 2) * g.rect.width))
      f.rotation = Math.round(((f.rotation + (angle - g.angle) * 180 / Math.PI + 540) % 360) - 180)
    }
    g.current = f
    place(g.id, f)
    setObjects(list => list.map(object => object.id === g.id ? { ...object, frame: f } : object))
  }
  const end = (event, cancel = false) => {
    const g = gesture.current
    if (!g) return
    gesture.current = null
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    if (cancel || !g.moved || !g.current) {
      if (cancel) { place(g.id, g.frame); setObjects(saved) }
      // A tap on a text box that was already chosen starts typing in it.
      else if (g.kind === 'move' && g.wasSelected) startTyping(g.id)
      return
    }
    write(objects.map(object => object.id === g.id ? { ...object, frame: g.current } : object))
  }

  /** Typing in a text box: the renderer's box takes the words as written, and keeps them on leaving. */
  const startTyping = id => {
    const object = objects.find(item => item.id === id)
    const node = nodeOf(id)
    if (!object || object.type !== 'text' || !node) return
    setTyping(id)
    node.textContent = object.text
    node.style.whiteSpace = 'pre-wrap'
    node.contentEditable = 'plaintext-only'
    if (node.contentEditable !== 'plaintext-only') node.contentEditable = 'true'
    node.focus()
    const range = document.createRange(); range.selectNodeContents(node); range.collapse(false)
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range)
    const finish = keep => {
      node.removeEventListener('blur', leave); node.removeEventListener('keydown', keys)
      node.contentEditable = 'false'
      setTyping(null)
      const text = node.innerText.replace(/\n+$/, '')
      if (keep && text !== object.text) write(objects.map(item => item.id === id ? { ...item, text, spans: [] } : item))
      else onChange(objects, { redraw: true })
    }
    const leave = () => finish(true)
    const keys = event => { if (event.key === 'Escape') { event.preventDefault(); finish(false) } }
    node.addEventListener('blur', leave); node.addEventListener('keydown', keys)
  }

  const add = (type, extra) => { const object = newCanvasObject(type, extra); write([...objects, object]); setSelectedId(object.id) }
  const order = step => {
    const index = objects.findIndex(object => object.id === selectedId), target = clamp(index + step, 0, objects.length - 1)
    if (index < 0 || index === target) return
    const next = [...objects]; const [moved] = next.splice(index, 1); next.splice(target, 0, moved); write(next)
  }
  const remove = () => { write(objects.filter(object => object.id !== selectedId)); setSelectedId(null) }

  useEffect(() => {
    const keys = event => {
      if (!selected || typing || document.querySelector('.show__sheet') || event.target.closest?.('input, textarea, select, [contenteditable="true"], [contenteditable="plaintext-only"]')) return
      // Removing and typing only from the slide itself, so a key pressed after a toolbar button does nothing unexpected.
      const onSlide = event.target === document.body || Boolean(event.target.closest?.('.show-canvas'))
      const step = event.shiftKey ? 0.01 : 0.002
      const nudge = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key]
      if (nudge) { event.preventDefault(); patch({ frame: inside({ ...selected.frame, x: selected.frame.x + nudge[0], y: selected.frame.y + nudge[1] }) }) }
      else if (event.key === 'Escape') setSelectedId(null)
      else if (!onSlide) return
      else if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove() }
      else if (event.key === 'Enter' && selected.type === 'text') { event.preventDefault(); startTyping(selected.id) }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })

  return <>
    <div className={`show-canvas${typing ? ' show-canvas--typing' : ''}`} ref={layer} onPointerDown={event => { if (event.target === event.currentTarget) setSelectedId(null) }}>
      {objects.map((object, index) => {
        const f = object.frame
        return <div key={object.id} className={`show-canvas__object${object.id === selectedId ? ' show-canvas__object--selected' : ''}`}
          style={{ left: percent(f.x), top: percent(f.y), width: percent(f.width), height: percent(f.height), transform: `rotate(${f.rotation}deg)` }}
          role="button" tabIndex={0} aria-label={`${{ text: 'Text', image: 'Picture', circle: 'Circle', brace: 'Brace' }[object.type]} ${index + 1}`}
          onPointerDown={event => { const wasSelected = object.id === selectedId; begin(event, object, 'move'); if (gesture.current) gesture.current.wasSelected = wasSelected }}
          onPointerMove={move} onPointerUp={event => end(event)} onPointerCancel={event => end(event, true)}
          onDoubleClick={() => startTyping(object.id)}>
          {object.id === selectedId && !typing && <>
            <span className="show-canvas__handle show-canvas__handle--resize" aria-hidden="true" onPointerDown={event => begin(event, object, 'resize')} onPointerMove={move} onPointerUp={event => end(event)} />
            <span className="show-canvas__handle show-canvas__handle--rotate" aria-hidden="true" onPointerDown={event => begin(event, object, 'rotate')} onPointerMove={move} onPointerUp={event => end(event)} />
          </>}
        </div>
      })}
    </div>
    {tools && createPortal(<>
    <div className="show-canvas__tools" role="toolbar" aria-label="Free-form slide">
      <span className="show-canvas__group">
        <button type="button" className="button" onClick={() => add('text')} disabled={objects.length >= 64}>+ Text</button>
        <button type="button" className="button" onClick={onPicture} disabled={busy || objects.length >= 64}>{busy ? 'Uploading…' : '+ Picture'}</button>
        <button type="button" className="button" onClick={() => add('circle')} disabled={objects.length >= 64}>+ Circle</button>
        <button type="button" className="button" onClick={() => add('brace')} disabled={objects.length >= 64}>+ Brace</button>
      </span>
      {selected && <span className="show-canvas__group">
        {selected.type !== 'image' && <span className="show__colors" role="group" aria-label="Colour">
          {COLORS.map(([color, name]) => <button key={color} type="button" className="show__color" aria-pressed={selected.color === color} aria-label={name} title={name} style={{ '--swatch': color }}
            onClick={() => patch({ color, ...(selected.type === 'text' ? { spans: [] } : {}) })} />)}
        </span>}
        {selected.type === 'text' && <>
          <button type="button" className="button" aria-label="Smaller text" onClick={() => patch({ fontSize: clamp(selected.fontSize - 8, 16, 240) })}>A−</button>
          <button type="button" className="button" aria-label="Larger text" onClick={() => patch({ fontSize: clamp(selected.fontSize + 8, 16, 240) })}>A+</button>
          {['left', 'center', 'right'].map(align => <button key={align} type="button" className="button" aria-pressed={selected.align === align} onClick={() => patch({ align })}>{{ left: 'Left', center: 'Centre', right: 'Right' }[align]}</button>)}
          <button type="button" className="button" onClick={() => startTyping(selected.id)}>Type</button>
        </>}
        {selected.type === 'circle' && <button type="button" className="button" aria-pressed={selected.filled} onClick={() => patch({ filled: !selected.filled })}>Filled</button>}
        <button type="button" className="button" onClick={() => order(1)} aria-label="Bring forward">Forward</button>
        <button type="button" className="button" onClick={() => order(-1)} aria-label="Send backward">Back</button>
        <button type="button" className="button show-edit__delete" onClick={remove}>Remove</button>
      </span>}
    </div>
    <p className="muted show-edit__tip">{selected ? (selected.type === 'text' ? 'Drag to move, the corner to resize, the dot to turn. Tap the text again (or double-click) to type.' : 'Drag to move, the corner to resize, the dot to turn.') : 'Choose an object on the slide, or add one.'} Each language has its own layout.</p>
    </>, tools)}
  </>
}
