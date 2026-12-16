import { useEffect, useMemo, useState } from 'react'
import { failureText } from '../lib/toast.js'
import { deckFor, hasWordsToEmpty, saveTemplate } from './editing.js'
import SlideView from './SlideView.jsx'

/**
 * Chosen slides saved as one of the church's templates (or in place of one): which of them, its
 * name, whether its words start empty each time it is added, and whether every new service starts with it.
 */
export default function TemplateSheet({ core, show, project, syncId, rows, itemIds, left, screen, replacing, onSaved, onClose }) {
  const rowOf = id => rows.find(row => row.cue && row.itemId === id)
  const [picked, setPicked] = useState(() => new Set(itemIds))
  const [name, setName] = useState(() => replacing?.title || rowOf(itemIds[0])?.title || '')
  const [empty, setEmpty] = useState(false)
  const [autoStart, setAutoStart] = useState(Boolean(replacing?.autoStart))
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const chosen = itemIds.filter(id => picked.has(id))
  // The slides as the screens show them (the editor's own deck shows grey guides in empty parts).
  const deck = useMemo(() => { try { return deckFor(core, project, syncId) } catch { return null } }, [core, project, syncId])
  const words = useMemo(() => hasWordsToEmpty(project, chosen), [project, chosen.join('|')]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const keys = event => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [onClose])
  const save = async event => {
    event.preventDefault()
    setWorking(true); setError('')
    try {
      await saveTemplate(core, project, chosen, { id: replacing?.id, title: name, autoStart, empty: words && empty })
      onSaved(replacing ? `“${name.trim()}” in Templates now holds ${chosen.length === 1 ? 'this slide' : `these ${chosen.length} slides`}.`
        : `Saved in Templates as “${name.trim()}”. Add it from + Add slide › Templates.`)
    } catch (reason) { setError(failureText(reason)) } finally { setWorking(false) }
  }
  const toggle = id => setPicked(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next })
  return <form className="show__sheet show-template" role="dialog" aria-label={replacing ? `Replace “${replacing.title}”` : 'Save as a template'} onSubmit={save}>
    <div className="show__sheet-head"><strong>{replacing ? `Replace “${replacing.title}”` : itemIds.length === 1 ? `Save slide ${rowOf(itemIds[0])?.number} as a template` : 'Save as a template'}</strong></div>
    <fieldset className="show-template__slides">
      <legend className="sr-only">Slides in the template</legend>
      {itemIds.map(id => {
        const row = rowOf(id), index = deck ? deck.slides.findIndex(slide => slide.cue.itemId === id) : -1
        return <label key={id} className="show-template__slide">
          <span className="show-template__picture" aria-hidden="true">{show && index >= 0 && <SlideView show={show} deck={deck} index={index} screen={screen} animate={false} />}</span>
          <span className="editor__check">{itemIds.length > 1 && <input type="checkbox" checked={picked.has(id)} onChange={() => toggle(id)} />} {row ? `${row.number}. ${row.title || row.kind}` : 'Slide'}</span>
        </label>
      })}
    </fieldset>
    {left > 0 && <p className="muted">{left === 1 ? 'One chosen slide stays out' : `${left} chosen slides stay out`}: songs and readings come from their own libraries.</p>}
    <label className="field"><span>Name in Templates</span><input value={name} maxLength={200} required onChange={event => setName(event.target.value)} /></label>
    {words && <fieldset className="show-template__words">
      <legend>The words on the slides</legend>
      <label className="editor__check"><input type="radio" name="words" checked={!empty} onChange={() => setEmpty(false)} /> <span>Keep them as they are<small>For words that don’t change, like a welcome.</small></span></label>
      <label className="editor__check"><input type="radio" name="words" checked={empty} onChange={() => setEmpty(true)} /> <span>Start empty each time<small>Titles, pictures and verses stay; type that week’s words on the slide.</small></span></label>
    </fieldset>}
    <label className="editor__check"><input type="checkbox" checked={autoStart} onChange={event => setAutoStart(event.target.checked)} /> Start every new service with it</label>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="editor__actions">
      <button type="submit" className="button button--primary" disabled={working || !chosen.length || !name.trim()}>{working ? 'Saving…' : replacing ? 'Replace' : 'Save template'}</button>
      <button type="button" className="button" onClick={onClose}>Cancel</button>
    </div>
  </form>
}
