'use client'
import { useEffect, useId, useRef, useState } from 'react'
import { eventAddress, mapLinks } from '../calendar-core/index.js'
import './calendar.css'

const ENGLISH = { copy: 'Copy address', copied: 'Address copied. Press and hold for maps.', failed: 'Could not copy. Press and hold for maps.',
  google: 'Open in Google Maps', apple: 'Open in Apple Maps', hint: 'Click to copy · right-click or press and hold for maps' }
const HOLD_MS = 500
const MOVE_LIMIT = 10

async function copyText(value) {
  try { await navigator.clipboard.writeText(value); return true } catch { /* older browsers and in-app web views */ }
  try {
    const area = document.createElement('textarea')
    area.value = value; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.opacity = '0'
    document.body.appendChild(area); area.select()
    const copied = document.execCommand('copy')
    area.remove()
    return copied
  } catch { return false }
}

/**
 * An event's place: shows its name, its address on hover, copies the address on
 * click, and offers Google Maps and Apple Maps on press-and-hold or right-click.
 */
export default function LocationLink({ location, address, labels }) {
  const text = { ...ENGLISH, ...labels }
  const name = String(location || '').trim()
  const place = eventAddress({ location, address })
  const [menu, setMenu] = useState(false)
  const [status, setStatus] = useState('')
  const timer = useRef(null), held = useRef(false), start = useRef(null), root = useRef(null), menuRef = useRef(null)
  const id = useId()

  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (!status) return undefined
    const clear = setTimeout(() => setStatus(''), 4000)
    return () => clearTimeout(clear)
  }, [status])
  useEffect(() => {
    if (!menu) return undefined
    menuRef.current?.querySelector('[role="menuitem"]')?.focus()
    const outside = event => { if (!root.current?.contains(event.target)) setMenu(false) }
    const key = event => { if (event.key === 'Escape') { setMenu(false); root.current?.querySelector('button')?.focus() } }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', key) }
  }, [menu])

  if (!place) return null
  const links = mapLinks(place)
  const stopHold = () => { clearTimeout(timer.current); timer.current = null }
  const openMenu = () => { stopHold(); held.current = true; setStatus(''); setMenu(true) }
  const copy = async () => { setMenu(false); setStatus(await copyText(place) ? text.copied : text.failed) }
  const moveFocus = event => {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return
    event.preventDefault()
    const items = [...menuRef.current.querySelectorAll('[role="menuitem"]')]
    const next = items.indexOf(document.activeElement) + (event.key === 'ArrowDown' ? 1 : -1)
    items[(next + items.length) % items.length]?.focus()
  }

  return <span className="church-location" ref={root}>
    <button type="button" className="church-location__place" aria-describedby={`${id}-address`} aria-haspopup="menu" aria-expanded={menu}
      onPointerDown={event => {
        held.current = false
        if (event.pointerType === 'mouse') return
        start.current = { x: event.clientX, y: event.clientY }
        stopHold()
        timer.current = setTimeout(openMenu, HOLD_MS)
      }}
      onPointerMove={event => {
        if (timer.current && start.current && Math.hypot(event.clientX - start.current.x, event.clientY - start.current.y) > MOVE_LIMIT) stopHold()
      }}
      onPointerUp={stopHold} onPointerCancel={stopHold} onPointerLeave={stopHold}
      onContextMenu={event => { event.preventDefault(); openMenu() }}
      onClick={() => { if (held.current) { held.current = false; return } void copy() }}>
      {name || place}
    </button>
    <span className="church-location__tip" id={`${id}-address`} role="tooltip">
      <span>{place}</span>
      <small>{text.hint}</small>
    </span>
    {menu && <span className="church-location__menu" role="menu" ref={menuRef} onKeyDown={moveFocus}>
      <a role="menuitem" href={links.google} target="_blank" rel="noopener noreferrer" onClick={() => setMenu(false)}>{text.google}</a>
      <a role="menuitem" href={links.apple} target="_blank" rel="noopener noreferrer" onClick={() => setMenu(false)}>{text.apple}</a>
      <button type="button" role="menuitem" onClick={() => void copy()}>{text.copy}</button>
    </span>}
    <span className="church-location__status" role="status">{status}</span>
  </span>
}
