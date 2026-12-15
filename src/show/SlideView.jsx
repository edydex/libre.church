import { useEffect, useMemo, useRef, useState } from 'react'
import { CANVAS, assetUrl, sceneAssets, sceneFor } from './core.js'
import { indexWords, isDark, markLayer, paintMarks, wordBoxes } from './marks.js'

const EMPTY_PICTURE = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

/**
 * One slide, drawn by SyncShow's projector renderer, with its marks on top. `onView` gets what
 * marking needs (the words, their boxes, a way to turn screen points into slide units).
 */
export default function SlideView({ show, deck, index, screen, marks = [], draft = null, animate = true, onView, className = '' }) {
  const { core, renderer } = show
  const host = useRef(null)
  const [view, setView] = useState(null)
  const seen = useRef(new Set())
  const scene = useMemo(() => sceneFor(core, deck, index, screen), [core, deck, index, screen])

  useEffect(() => {
    if (!scene || !host.current) return undefined
    let live = true, built = null, observer = null
    const container = host.current
    ;(async () => {
      const urls = {}
      await Promise.all(sceneAssets(scene).map(async id => { urls[id] = await assetUrl(deck.syncId, id) }))
      if (!live) return
      // A picture that can't be fetched leaves its place empty; the rest of the slide still shows.
      try { built = renderer.buildScene(scene, { resolveAssetUrl: id => urls[id] || EMPTY_PICTURE }) } catch (reason) {
        // Say so on the slide rather than leaving it black.
        const note = document.createElement('p')
        note.className = 'show-slide__note'
        note.textContent = 'This slide shows only in SyncShow.'
        container.replaceChildren(note)
        console.warn('Slide could not be drawn', reason)
        return
      }
      container.replaceChildren(built.element)
      // A slide in a hidden box (the next-slide preview on a sideways phone) has nothing to fit yet.
      // The renderer keeps each text box's last height limit when it fits the words again, so a slide
      // that grows (a phone turned sideways, a screen window made full screen) would cut its words
      // off at the old size: the limits go before each fit, and the fit sets them anew.
      const relayout = () => {
        try {
          for (const node of built.element.querySelectorAll('[style*="max-height"]')) node.style.maxHeight = ''
          built.relayout(); return true
        } catch { return false /* no size yet; the next resize fits it */ }
      }
      await built.prepare().catch(() => {})
      await document.fonts?.ready
      if (!live) return
      // A box that is still being laid out (a page that just changed) gets a few frames to take its size.
      for (let frame = 0; frame < 30 && live && !relayout(); frame++) await new Promise(resolve => requestAnimationFrame(resolve))
      if (!live) return
      const surface = built.element.querySelector('.native-scene-surface')
      const words = indexWords(surface)
      const under = markLayer(surface, CANVAS, true), over = markLayer(surface, CANVAS, false)
      const measure = () => {
        const frame = surface.getBoundingClientRect()
        return { surface, words, under, over, dark: isDark(scene.background), boxes: wordBoxes(surface, words, CANVAS),
          scale: frame.width / CANVAS.width || 1,
          // A point on the screen, in slide units.
          toSlide: (clientX, clientY) => { const rect = surface.getBoundingClientRect(), scale = rect.width / CANVAS.width || 1
            return { x: (clientX - rect.left) / scale, y: (clientY - rect.top) / scale } } }
      }
      seen.current = new Set()
      setView(measure())
      observer = new ResizeObserver(() => { if (!live) return; relayout(); setView(measure()) })
      observer.observe(container)
      observer.observe(built.element)
    })()
    return () => { live = false; observer?.disconnect(); built?.destroy?.(); container.replaceChildren() }
  }, [scene, renderer, deck.syncId])

  useEffect(() => {
    if (!view) return
    const all = draft ? [...marks, draft] : marks
    // Marks already on screen when this slide opened appear at once; new ones draw in.
    if (!animate) for (const mark of all) if (mark.id) seen.current.add(mark.id)
    paintMarks(view, all, seen.current)
    onView?.(view)
  }, [view, marks, draft, animate, onView])

  return <div className={`show-slide ${className}`} ref={host} />
}
