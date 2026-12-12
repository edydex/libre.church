import { useEffect, useRef, useState } from 'react'

/** A "⋯" button at the end of a row, with the row's less common actions under it. */
export default function RowMenu({ label, children }) {
  const [open, setOpen] = useState(false)
  const box = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const items = () => [...box.current.querySelectorAll('[role="menuitem"]:not([disabled])')]
    const away = event => { if (!box.current?.contains(event.target)) setOpen(false) }
    const keys = event => {
      if (event.key === 'Escape') { setOpen(false); box.current?.querySelector('.show-menu__button')?.focus(); return }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      event.preventDefault()
      const list = items(), at = list.indexOf(document.activeElement)
      list[(at + (event.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus()
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', keys)
    items()[0]?.focus()
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', keys) }
  }, [open])
  return <div className="show-menu" ref={box}>
    <button type="button" className="button show-menu__button" aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen(!open)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.9" /><circle cx="12" cy="12" r="1.9" /><circle cx="19" cy="12" r="1.9" /></svg></button>
    {open && <div className="show-menu__list" role="menu" aria-label={label}
      onClick={event => { if (event.target.closest('[role="menuitem"]')) setOpen(false) }}>{children}</div>}
  </div>
}
