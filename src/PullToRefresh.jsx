import { useEffect, useRef, useState } from 'react'
import { pullRefresh } from './lib/cache.js'

const TRIGGER = 64 // how far (after easing) the page must be pulled to refresh
const LONGEST = 96

/**
 * Pull down from the top of any screen to load it again, as in most phone apps. The browser's
 * own pull-to-reload is turned off in the styles so the two do not fight.
 * The sandbox says "heritage:refresh" when someone else changed something, which does the same
 * without being pulled.
 */
export default function PullToRefresh() {
  const [distance, setDistance] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const start = useRef(null)
  const pulled = useRef(0)
  const busy = useRef(false)

  useEffect(() => {
    const show = value => { pulled.current = value; setDistance(value) }
    const begin = event => {
      start.current = !busy.current && window.scrollY <= 0 && event.touches.length === 1
        ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null
    }
    const follow = event => {
      if (!start.current) return
      const dy = event.touches[0].clientY - start.current.y
      const dx = Math.abs(event.touches[0].clientX - start.current.x)
      // Sideways (a swipe between dates) or upwards: not a pull.
      if (dy <= 0 || dx > dy || window.scrollY > 0) { if (dy < -4 || dx > 12) { start.current = null; show(0) } return }
      show(Math.min(LONGEST, dy * 0.45))
    }
    const release = async () => {
      if (!start.current) return
      start.current = null
      if (pulled.current < TRIGGER) { show(0); return }
      busy.current = true
      setRefreshing(true)
      show(TRIGGER * 0.75)
      // Long enough to see that something happened, even when the answer is quick.
      await Promise.all([pullRefresh(), new Promise(resolve => setTimeout(resolve, 600))])
      busy.current = false
      setRefreshing(false)
      show(0)
    }
    window.addEventListener('touchstart', begin, { passive: true })
    window.addEventListener('touchmove', follow, { passive: true })
    window.addEventListener('touchend', release)
    window.addEventListener('touchcancel', release)
    const changed = () => { void pullRefresh() }
    window.addEventListener('heritage:refresh', changed)
    return () => {
      window.removeEventListener('heritage:refresh', changed)
      window.removeEventListener('touchstart', begin)
      window.removeEventListener('touchmove', follow)
      window.removeEventListener('touchend', release)
      window.removeEventListener('touchcancel', release)
    }
  }, [])

  const ready = distance >= TRIGGER
  return <div className={`pull${refreshing ? ' pull--busy' : ''}`} aria-hidden={!refreshing && distance === 0}
    style={{ transform: `translate(-50%, ${distance - 44}px)`, opacity: distance ? 1 : 0 }} role="status">
    <svg viewBox="0 0 24 24" aria-hidden="true" style={{ transform: `rotate(${refreshing ? 0 : distance * 4}deg)` }}>
      <path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5" />
    </svg>
    <span>{refreshing ? 'Refreshing…' : ready ? 'Release to refresh' : 'Pull to refresh'}</span>
  </div>
}
