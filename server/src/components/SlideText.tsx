'use client'
import { useWorkspaceText } from './useWorkspaceText'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {usePresentationAccessibility,PresentationColorInput} from './PresentationAccessibility'
import {patternImage,paletteColor} from './presentationPalette'
import presentationText from '../../packages/service-core/node/services/project/PresentationText.js'
import formatting from '../../packages/service-core/node/services/project/SlideFormatting.js'

type Span = Record<string, any>
const EMPTY_SPANS: Span[] = []
type SelectionRange = { start: number; end: number; x: number; y: number }

export default function SlideText({ baseColor, text, label, role, placeholder, spans = EMPTY_SPANS, readOnly = false, canFormat = false, onDraftChange, onAdvance, onCommit }: {
  baseColor?:string; text: string; label: string; role: string; placeholder?: string; spans?: Span[]; readOnly?: boolean; canFormat?: boolean;
  onDraftChange?: (text: string, spans: Span[]) => void;
  onAdvance?: () => void;
  onCommit: (text: string, spans: Span[]) => void
}) {
  const t = useWorkspaceText()
  const {monochrome}=usePresentationAccessibility()
  const paintedMode=useRef(monochrome)
  const paintedBase=useRef(baseColor)
  const element = useRef<HTMLDivElement>(null)
  const toolbar = useRef<HTMLDivElement>(null)
  const draft = useRef({ text, spans })
  const commitTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const committed = useRef(JSON.stringify({ text, spans }))
  const commitLatest = useRef<() => void>(() => {})
  useEffect(() => () => { if (commitTimer.current) clearTimeout(commitTimer.current) }, [])
  useEffect(() => {
    const node=element.current
    const save=() => commitLatest.current()
    node?.addEventListener('heritage-editor:commit',save)
    return () => node?.removeEventListener('heritage-editor:commit',save)
  }, [])
  const editStart = useRef({text,spans})
  const painted = useRef(false)
  const [range, setRange] = useState<SelectionRange | null>(null)
  const rangeRef = useRef<SelectionRange | null>(null)
  const [error, setError] = useState('')
  function restore(start: number, end: number) {
    const root = element.current!
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const selection = document.createRange()
    let offset = 0, found = false, node: Node | null
    while ((node = walker.nextNode())) {
      const length = node.textContent?.length || 0
      if (!found && start <= offset + length) { selection.setStart(node, start - offset); found = true }
      if (found && end <= offset + length) { selection.setEnd(node, end - offset); break }
      offset += length
    }
    if (found) { const selected = window.getSelection(); selected?.removeAllRanges(); selected?.addRange(selection) }
  }
  function paint() {
    const node = element.current
    if (!node) return
    node.replaceChildren()
    let offset = 0
    const appendPlain=(text:string)=>{
      if(!text)return
      if(monochrome && baseColor && !['White','Black'].includes(paletteColor(baseColor).name)) {
        const part=document.createElement('span'); part.textContent=text;part.className='presentation-pattern-foreground';part.style.backgroundImage=patternImage(baseColor);node.append(part)
      } else node.append(document.createTextNode(text))
    }
    for (const span of draft.current.spans) {
      appendPlain(draft.current.text.slice(offset, span.start))
      const fragment = document.createElement('span')
      fragment.textContent = draft.current.text.slice(span.start, span.end)
      const foreground=span.foreground || baseColor
      if (span.foreground) fragment.style.color = monochrome ? '#111111' : span.foreground
      if(monochrome && foreground && !['White','Black'].includes(paletteColor(foreground).name)) { fragment.className='presentation-pattern-foreground'; fragment.style.backgroundImage=patternImage(foreground) }
      if (span.background) {
        fragment.style.backgroundColor = monochrome ? 'white' : span.background
        if(monochrome) {
          fragment.style.backgroundImage=(foreground ? `${patternImage(foreground)}, ` : '')+patternImage(span.background,true)
          fragment.style.backgroundRepeat=foreground?'repeat-x, repeat':'repeat'
          fragment.style.backgroundSize=foreground?'8px 4px, 8px 8px':'8px 8px'
          fragment.style.backgroundPosition=foreground?'left bottom, left top':'left top'
        }
      }
      if (span.weight) fragment.style.fontWeight = span.weight
      if (span.fontScale) fragment.style.fontSize = `${span.fontScale}em`
      if (span.italic !== undefined) fragment.style.fontStyle = span.italic ? 'italic' : 'normal'
      if (span.underline !== undefined) fragment.style.textDecoration = span.underline ? 'underline' : 'none'
      node.append(fragment); offset = span.end
    }
    appendPlain(draft.current.text.slice(offset))
    // DOM extraction retains every character and formatting span. Group only
    // the display nodes spanning a superscript number and its first word.
    for (const atom of [...presentationText.verseWordRanges(draft.current.text)].reverse()) {
      const walker=document.createTreeWalker(node,NodeFilter.SHOW_TEXT); let offset=0,part:Node|null,begin:Node|null=null,finish:Node|null=null,from=0,to=0;
      while((part=walker.nextNode())) { const end=offset+(part.textContent?.length||0); if(!begin && atom.start>=offset && atom.start<end){begin=part;from=atom.start-offset} if(atom.end>offset && atom.end<=end){finish=part;to=atom.end-offset;break} offset=end }
      if(begin && finish){ const range=document.createRange();range.setStart(begin,from);range.setEnd(finish,to);const wrapper=document.createElement('span');wrapper.className='heritage-verse-start';wrapper.append(range.extractContents());range.insertNode(wrapper) }
    }
    node.dataset.empty = String(!draft.current.text.length)
    painted.current = true
    paintedMode.current = monochrome
    paintedBase.current = baseColor
  }
  useLayoutEffect(() => {
    // Echoing a live edit through React must not replace the focused DOM/caret.
    if (painted.current && paintedMode.current===monochrome && paintedBase.current===baseColor && text === draft.current.text && JSON.stringify(spans) === JSON.stringify(draft.current.spans)) return
    // Titles are saved trimmed, so an idle save while typing echoes the words without the space just
    // typed at the end. Painting that would drop the space and send the caret to the start: while
    // the field is still being typed in, the words stay as typed.
    if (painted.current && paintedMode.current===monochrome && paintedBase.current===baseColor && document.activeElement === element.current
      && text !== draft.current.text && text === draft.current.text.trim()) return
    if (commitTimer.current) { clearTimeout(commitTimer.current); commitTimer.current = null }
    draft.current = { text, spans }; editStart.current = draft.current; committed.current = JSON.stringify({ text, spans }); paint()
    if (rangeRef.current && document.activeElement === element.current) restore(rangeRef.current.start, rangeRef.current.end)
  }, [text, spans, monochrome, baseColor])
  useEffect(() => {
    if (!canFormat) return
    const update = () => {
      const selection = window.getSelection(), root = element.current
      if (!root || !selection?.rangeCount) return
      if (document.activeElement !== root && !toolbar.current?.contains(document.activeElement)) { rangeRef.current = null; setRange(null); return }
      const selected = selection.getRangeAt(0)
      if (!root.contains(selected.startContainer) || !root.contains(selected.endContainer) || selected.collapsed) {
        if (toolbar.current?.contains(document.activeElement)) return
        rangeRef.current = null; setRange(null); return
      }
      const prefix = selected.cloneRange(); prefix.selectNodeContents(root); prefix.setEnd(selected.startContainer, selected.startOffset)
      const start = prefix.toString().length, end = start + selected.toString().length
      const rect = selected.getBoundingClientRect()
      const value = { start, end, x: Math.max(8, Math.min(rect.left, innerWidth - 380)), y: Math.max(8, rect.top - 48) }
      rangeRef.current = value; setRange(value)
    }
    document.addEventListener('selectionchange', update)
    return () => document.removeEventListener('selectionchange', update)
  }, [canFormat])
  function input() {
    const value = element.current?.textContent || ''
    draft.current = { text: value, spans: formatting.remapTextSpans(draft.current.text, value, draft.current.spans) }
    if (element.current) element.current.dataset.empty = String(!value.length)
    onDraftChange?.(value, draft.current.spans)
    if (commitTimer.current) clearTimeout(commitTimer.current)
    commitTimer.current = setTimeout(() => commitLatest.current(), 700)
    element.current?.dispatchEvent(new Event('input-fit', { bubbles: true }))
  }
  function insertPlain(value: string) {
    const selection = window.getSelection()
    if (!selection?.rangeCount) return
    const selected = selection.getRangeAt(0)
    if (!element.current?.contains(selected.commonAncestorContainer)) return
    selected.deleteContents(); const node = document.createTextNode(value); selected.insertNode(node)
    selected.setStartAfter(node); selected.collapse(true); selection.removeAllRanges(); selection.addRange(selected); input()
  }
  function active(key: string, value: unknown) {
    if (!range) return false
    const base = getComputedStyle(element.current!)
    const fallback = key === 'weight' ? base.fontWeight : key === 'italic' ? base.fontStyle === 'italic' : base.textDecorationLine.includes('underline')
    const points = [...new Set([range.start, range.end, ...draft.current.spans.flatMap(span => [span.start, span.end]).filter(offset => offset > range.start && offset < range.end)])].sort((a,b) => a-b)
    for (let index = 0; index < points.length - 1; index++) {
      const span = draft.current.spans.find(span => span.start <= points[index] && span.end >= points[index+1])
      const actual = span?.[key] ?? fallback
      if (key === 'weight' ? Number(actual) < 600 : actual !== value) return false
    }
    return true
  }
  function selectedColor(key:'foreground'|'background'):string|null {
    if(!range || !element.current)return ''
    const base=baseColor || getComputedStyle(element.current).color
    const rgb=base.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/)
    const fallback=key==='background' ? '' : rgb ? '#'+rgb.slice(1).map(value=>Number(value).toString(16).padStart(2,'0')).join('') : base
    const points=[...new Set([range.start,range.end,...draft.current.spans.flatMap(span=>[span.start,span.end]).filter(offset=>offset>range.start && offset<range.end)])].sort((a,b)=>a-b)
    const colors=new Set(points.slice(0,-1).map((start,index)=>draft.current.spans.find(span=>span.start<=start && span.end>=points[index+1])?.[key] || fallback))
    return colors.size===1 ? [...colors][0] : null
  }
  function apply(patch: Record<string, unknown> | null, focusEditor = true) {
    const selected = rangeRef.current
    if (!selected) return
    try {
      const next = formatting.applyTextStyle(draft.current.text, draft.current.spans, selected.start, selected.end, patch)
      draft.current = { ...draft.current, spans: next }; paint(); if (focusEditor) element.current?.focus(); restore(selected.start, selected.end)
      onDraftChange?.(draft.current.text, next); commit(); setRange({...selected}); setError('')
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Could not format text.') }
  }
  function commit() {
    if (commitTimer.current) { clearTimeout(commitTimer.current); commitTimer.current = null }
    const signature = JSON.stringify(draft.current)
    if (signature !== committed.current) { onCommit(draft.current.text, draft.current.spans); committed.current = signature }
    // Escape may cancel new typing, but must keep edits already committed by
    // idle-save, blur or formatting while this field stayed focused.
    editStart.current = draft.current
  }
  commitLatest.current = commit
  function focusEmpty() {
    if (readOnly || draft.current.text.length || !element.current) return
    const caret = document.createRange(); caret.selectNodeContents(element.current); caret.collapse(true)
    const selection = window.getSelection(); selection?.removeAllRanges(); selection?.addRange(caret)
  }
  return <><div ref={element} className="heritage-service-planner__editable-text" style={monochrome ? {color:'#111111'} : undefined} data-role={role} data-fit-text data-empty={!text.length} data-placeholder={readOnly ? undefined : placeholder} aria-placeholder={readOnly ? undefined : placeholder}
    contentEditable={readOnly ? false : 'plaintext-only'} suppressContentEditableWarning
    role={!readOnly || canFormat ? 'textbox' : undefined} aria-readonly={readOnly && canFormat || undefined} aria-multiline={!readOnly || canFormat || undefined} aria-label={label} tabIndex={readOnly && canFormat ? 0 : undefined}
    onInput={input} onFocus={()=>{editStart.current=draft.current;focusEmpty()}} onPointerUp={focusEmpty} onBlur={event => { if (!toolbar.current?.contains(event.relatedTarget as Node)) {
      commit(); rangeRef.current = null; setRange(null)
      // An inactive browser selection would mask the color the user just chose.
      const selected=window.getSelection()
      if(element.current?.contains(selected?.anchorNode || null))selected?.removeAllRanges()
    } }}
    onPaste={event => { if (readOnly) return; event.preventDefault(); insertPlain(event.clipboardData.getData('text/plain')) }}
    onKeyDown={event => {
      if (canFormat && (event.metaKey || event.ctrlKey) && ['b','i','u'].includes(event.key.toLowerCase())) { event.preventDefault(); const key = event.key.toLowerCase() === 'b' ? 'weight' : event.key.toLowerCase() === 'i' ? 'italic' : 'underline'; const value = key === 'weight' ? '700' : true; apply({ [key]: active(key, value) ? (key === 'weight' ? '400' : false) : value }); return }
      if (readOnly) return
      if (event.key === 'Escape') { draft.current = editStart.current; paint(); onDraftChange?.(draft.current.text,draft.current.spans); element.current?.blur() }
      if (event.key === 'Enter') { event.preventDefault(); if (event.metaKey || event.ctrlKey) element.current?.blur(); else if (onAdvance && !event.shiftKey) onAdvance(); else insertPlain('\n') }
    }} />
    {range && canFormat ? createPortal(<div ref={toolbar} className="heritage-slide-format" role="toolbar" aria-label={t("Selected text formatting")} style={{left:range.x,top:range.y}}>
      {([['Bold','B','weight','700'],['Italic','I','italic',true],['Underline','U','underline',true]] as const).map(([label,caption,key,value]) => <button key={key} type="button" aria-label={t(label)} aria-pressed={active(key,value)} onPointerDown={event => event.preventDefault()} onClick={() => apply({ [key]: active(key,value) ? (key === 'weight' ? '400' : false) : value })}>{caption}</button>)}
      <div className="heritage-slide-format__color"><span>{t("Color")}</span><PresentationColorInput label={t("Text color")} value={selectedColor('foreground')} onChange={value=>apply({foreground:value})} onReset={()=>apply({foreground:undefined})} resetLabel={t('Default text color')} /></div>
      <div className="heritage-slide-format__color"><span>{t("Highlight")}</span><PresentationColorInput label={t("Text highlight")} value={selectedColor('background')} onChange={value=>apply({background:value})} onReset={()=>apply({background:undefined})} resetLabel={t('No highlight')} /></div>
      <button type="button" aria-label={t("Clear formatting")} onPointerDown={event => event.preventDefault()} onClick={() => apply(null)}>{t("Clear")}</button>
      {error ? <span role="alert">{t(error)}</span> : null}
    </div>, document.body) : null}</>
}
