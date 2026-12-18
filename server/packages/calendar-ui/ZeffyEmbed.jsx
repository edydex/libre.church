'use client'
import { useEffect, useId, useRef, useState } from 'react'
import { zeffyForm } from '../calendar-core/index.js'
import './calendar.css'

const ZEFFY_ORIGIN = 'https://www.zeffy.com'
const ENGLISH = { title: 'Sign-up and payment form', loading: 'Loading the form…', open: 'Open the form on Zeffy',
  trouble: 'Form not showing? Open it on Zeffy' }
const WAIT_MS = 10000
const LOADING_HEIGHT = 480
const FALLBACK_HEIGHT = 800

/**
 * A church's Zeffy form shown inside the page. Zeffy takes the payment inside its
 * own frame, so card details never reach us. The frame reports its height the way
 * Zeffy's own embed script expects, so we follow it without loading their script.
 */
export default function ZeffyEmbed({ link, labels }) {
  const text = { ...ENGLISH, ...labels }
  const form = zeffyForm(link)
  const embedId = `heritage-zeffy-${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const [src, setSrc] = useState('')
  const [height, setHeight] = useState(null)
  const [stuck, setStuck] = useState(false)
  const [connected, setConnected] = useState(false)
  const box = useRef(null)
  const reported = useRef(false)

  useEffect(() => {
    if (!form?.embedUrl) return undefined
    const address = new URL(form.embedUrl)
    address.searchParams.set('embed-version', 'v2')
    address.searchParams.set('embedId', embedId)
    // Apple Pay cannot run inside another site's frame on iPhone; Zeffy then offers cards only.
    if (/iPhone|iPod/i.test(navigator.userAgent)) address.searchParams.set('disableExpressCheckout', 'true')
    setSrc(address.toString())
    reported.current = false
    setHeight(null); setStuck(false); setConnected(false)
    const timer = setTimeout(() => { if (!reported.current) setStuck(true) }, WAIT_MS)
    const listen = event => {
      if (event.origin !== ZEFFY_ORIGIN) return
      const data = event.data
      if (!data || typeof data !== 'object' || data.embedId !== embedId || typeof data.type !== 'string') return
      if (data.type === 'zeffy-embed:connected') setConnected(true)
      if (data.type === 'zeffy-embed:resized' && Number.isFinite(data.height) && data.height > 0) {
        reported.current = true
        setStuck(false)
        setHeight(Math.min(Math.ceil(data.height), 20000))
      }
      if (data.type === 'zeffy-embed:step-changed') box.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
      if (data.type === 'zeffy-embed:thank-you-page-shown') box.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
    }
    window.addEventListener('message', listen)
    return () => { clearTimeout(timer); window.removeEventListener('message', listen) }
  }, [form?.embedUrl, embedId])

  if (!form) return null
  const open = <a className="church-zeffy__open" href={form.url} target="_blank" rel="noopener noreferrer">{form.embedUrl ? text.trouble : text.open} ↗</a>
  if (!form.embedUrl) return <div className="church-zeffy">{open}</div>
  const frameHeight = stuck ? FALLBACK_HEIGHT : height ?? LOADING_HEIGHT
  return <div className="church-zeffy">
    <div className="church-zeffy__frame" ref={box} style={{ height: `${frameHeight}px` }} data-ready={height !== null || undefined}>
      {src && <iframe title={text.title} src={src} allow="payment" allowpaymentrequest="true" scrolling={stuck ? 'yes' : 'no'} />}
      {!connected && height === null && !stuck && <p className="church-zeffy__loading" role="status">{text.loading}</p>}
    </div>
    {open}
  </div>
}
