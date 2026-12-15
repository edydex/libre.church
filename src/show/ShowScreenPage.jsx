import { useEffect, useMemo, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import SlideView from './SlideView.jsx'
import { loadDeck, screenName } from './core.js'
import { openLive } from './live.js'
import { failureText } from '../lib/toast.js'

/**
 * The screen: the slide the controller is on, full screen, with its marks drawing in. Open it on
 * the computer that drives the TV or projector; click once to go full screen.
 */
export default function ShowScreenPage() {
  const { syncId } = useParams()
  const [params] = useSearchParams()
  const screen = params.get('screen') || 'english'
  const [show, setShow] = useState(null)
  const [error, setError] = useState('')
  const [state, setState] = useState(null)
  const [link, setLink] = useState('connecting')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let alive = true
    loadDeck(syncId).then(value => alive && setShow(value), reason => alive && setError(failureText(reason)))
    return () => { alive = false }
  }, [syncId, revision])

  useEffect(() => {
    const live = openLive(syncId, { onState: setState, onStatus: setLink })
    live.watch(screen)
    return () => live.close()
  }, [syncId, screen])

  // The controller saved a newer version of the service: load it again.
  useEffect(() => {
    if (show && state?.revision && state.revision !== show.deck.revision) setRevision(value => value + 1)
  }, [show, state?.revision])

  useEffect(() => {
    document.documentElement.classList.add('show-screen-page')
    return () => document.documentElement.classList.remove('show-screen-page')
  }, [])

  const index = useMemo(() => {
    if (!show || !state) return -1
    const byCue = show.deck.slides.findIndex(slide => slide.id === state.cueId)
    return byCue >= 0 ? byCue : Math.min(Number(state.index) || 0, show.deck.slides.length - 1)
  }, [show, state])

  const full = () => { if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {}) }
  const marks = state?.marks?.[screen] ?? []
  const draft = state?.draft?.screen === screen ? state.draft.mark : null

  return <div className="show-screen" onClick={full}>
    {show && index >= 0 && !state.blank && <SlideView key={index} className="show-screen__slide" show={show} deck={show.deck} index={index} screen={screen} marks={marks} draft={draft} />}
    {(!state || error) && <div className="show-screen__wait">
      {error ? <p>{error}</p> : <>
        <p><strong>{show?.deck.title || 'Loading…'}</strong></p>
        <p>{screenName(screen)} screen · waiting for the controller{link === 'unavailable' ? ' on this computer' : ''}</p>
        <p className="show-screen__tip">Click anywhere for full screen.</p>
      </>}
    </div>}
  </div>
}
