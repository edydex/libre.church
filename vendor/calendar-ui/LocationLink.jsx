'use client'
import { useEffect, useId, useRef, useState } from 'react'
import { eventAddress, mapLinks } from '../calendar-core/index.js'
import './calendar.css'

const ENGLISH = { copy: 'Copy address', copied: 'Address copied', failed: 'Could not copy. Select the address above to copy it.',
  google: 'Open in Google Maps', apple: 'Open in Apple Maps', hint: 'Click for the address and maps' }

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

const Icon = ({ path }) => <svg className="church-location__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={path} /></svg>
const PIN = 'M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z'
const CLIPBOARD = 'M9 2h6a1 1 0 0 1 1 1v1h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2V3a1 1 0 0 1 1-1zm1 2v2h4V4h-4zM6 6v14h12V6h-2v1a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V6H6z'
const MAP = 'M9 3 3 5.5v15.5l6-2.5 6 2.5 6-2.5V3l-6 2.5L9 3zm1 2.2 4 1.7v12l-4-1.7v-12zM5 6.8l3-1.2v12l-3 1.2v-12zm11 .1 3-1.2v12l-3 1.2v-12z'

/**
 * An event's place. One interaction for everyone: click or tap the name for a small
 * menu with the full address, Copy address, and Google or Apple Maps. Hovering on a
 * computer previews the address.
 */
export default function LocationLink({ location, address, labels }) {
  const text = { ...ENGLISH, ...labels }
  const name = String(location || '').trim()
  const place = eventAddress({ location, address })
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState('')
  const root = useRef(null), menuRef = useRef(null), buttonRef = useRef(null)
  const id = useId()

  useEffect(() => {
    if (!status) return undefined
    const clear = setTimeout(() => setStatus(''), 4000)
    return () => clearTimeout(clear)
  }, [status])
  useEffect(() => {
    if (!open) return undefined
    menuRef.current?.querySelector('[role="menuitem"]')?.focus()
    const outside = event => { if (!root.current?.contains(event.target)) setOpen(false) }
    const key = event => { if (event.key === 'Escape') { setOpen(false); buttonRef.current?.focus() } }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', key) }
  }, [open])

  if (!place) return null
  const links = mapLinks(place)
  const copy = async () => {
    const copied = await copyText(place)
    setStatus(copied ? text.copied : text.failed)
    // If copying is blocked, keep the menu open so the address can be selected by hand.
    if (copied) { setOpen(false); buttonRef.current?.focus() }
  }
  const moveFocus = event => {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return
    event.preventDefault()
    const items = [...menuRef.current.querySelectorAll('[role="menuitem"]')]
    const next = items.indexOf(document.activeElement) + (event.key === 'ArrowDown' ? 1 : -1)
    items[(next + items.length) % items.length]?.focus()
  }

  return <span className="church-location" ref={root}>
    <button type="button" ref={buttonRef} className="church-location__place" aria-describedby={`${id}-address`} aria-haspopup="menu"
      aria-expanded={open} aria-controls={open ? `${id}-menu` : undefined} onClick={() => { setStatus(''); setOpen(value => !value) }}>
      <Icon path={PIN} />{name || place}
    </button>
    <span className="church-location__tip" id={`${id}-address`} role="tooltip">
      <span>{place}</span>
      <small>{text.hint}</small>
    </span>
    {open && <span className="church-location__popup">
      <span className="church-location__address">{place}</span>
      <span className="church-location__menu" role="menu" id={`${id}-menu`} aria-label={name || place} ref={menuRef} onKeyDown={moveFocus}>
        <button type="button" role="menuitem" onClick={() => void copy()}><Icon path={CLIPBOARD} />{text.copy}</button>
        <a role="menuitem" href={links.google} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}><Icon path={MAP} />{text.google}</a>
        <a role="menuitem" href={links.apple} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}><Icon path={MAP} />{text.apple}</a>
      </span>
    </span>}
    <span className="church-location__status" role="status">{status}</span>
  </span>
}
