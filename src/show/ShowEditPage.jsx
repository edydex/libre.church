import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { SHOW_HOME, servicePath } from './paths.js'
import SlideView from './SlideView.jsx'
import CanvasEditor from './CanvasEditor.jsx'
import FormatBar from './FormatBar.jsx'
import { editInPlace } from './richText.js'
import { loadShowCore, rememberAssetUrl, screenName } from './core.js'
import { ALIGN_ROLES, addPassage, addPictureSlide, addSlide, addSong, canvasObjects, deckFor, documentSourceFor, dropDestination, duplicateSlides, guidedProject, hasTextLayout, headingChoice, listParts, moveSlidesTo, regroupSermons, withoutEmptiedGroups, newCanvasObject, passageEdited,
  passageTranslation, prepareAdded, prepareLoaded, readingLook, rememberSongLayout, restorePassage, rowsFor, setTranslationCue, slideFields, slidePlaces, songLanguages, songLayout, TEXT_SIZES, textLayout, titlePicture, translationCue,
  uploadPicture, uuid, withAlignment, withBlankScreens, withCanvas, withCanvasEverywhere, withHeadingChoice, withPictureSlide, withReadingLook, withSlideLanguage, withSongAudience, withTextSize, withTitleLook, withTitlePicture,
  withTitleTranslation, withTranslation } from './editing.js'
import { churchApi } from '../lib/church.js'
import { failureText } from '../lib/toast.js'
import Comments from './Comments.jsx'
import RowMenu, { ContextMenu } from './RowMenu.jsx'
import ShareDialog from './ShareDialog.jsx'
import { readComments } from './sharing.js'
import { ExportItems, useTransfer } from './Transfer.jsx'

// What can be added, by kind, as in the church workspace.
const CATEGORIES = [['sermon', 'Sermon', 'Title, points, quotes, verses'], ['song', 'Song', 'From the song library'], ['passage', 'Bible', 'A reading in each language'], ['picture', 'Picture', 'Fills the screen'],
  ['other', 'Free-form', 'Text, pictures and shapes anywhere']]
const SERMON_SLIDES = [['title', 'Sermon title', 'The sermon’s name; a picture can go behind it'], ['point', 'Main point', 'The next point of the outline'],
  ['quote', 'Quote or text', 'Words on their own, with a source if you like'], ['verses', 'Bible passage', 'Verses as part of the sermon, in each language']]
const ADDED_NOTE = { other: 'Add text, pictures and shapes, and place them anywhere.', blank: '', title: '' }
// Language names short enough for a phone's header, as on the Show page.
const SHORT_NAMES = { english: 'Eng', russian: 'Рус' }
const draftKey = syncId => `libre-show:draft:${syncId}`
const readDraft = syncId => { try { return JSON.parse(localStorage.getItem(draftKey(syncId))) } catch { return null } }
const writeDraft = (syncId, value) => { try { value ? localStorage.setItem(draftKey(syncId), JSON.stringify(value)) : localStorage.removeItem(draftKey(syncId)) } catch { /* storage full or off */ } }

/** Change a service: add songs, passages and sermon slides, type on slides, reorder, delete, save. */
export default function ShowEditPage() {
  const { syncId } = useParams()
  // A sermon's own slides (prepared under Sermons) open here too.
  const sermon = syncId.startsWith('slides-')
  const [show, setShow] = useState(null)
  const [envelope, setEnvelope] = useState(null)
  const [saved, setSaved] = useState(null)
  const [project, setProject] = useState(null)
  // Undo and Redo: the service as it was before each change, and the changes undone.
  const [history, setHistory] = useState([])
  const [future, setFuture] = useState([])
  const [selected, setSelected] = useState(null)
  // The slides chosen in the list (several with Shift or Ctrl/⌘) and where a Shift range starts.
  const [chosen, setChosen] = useState([])
  const anchor = useRef(null)
  // Parts of the list closed or opened by hand; a long service opens only the part being edited.
  const [closed, setClosed] = useState(() => new Set())
  const [opened, setOpened] = useState(() => new Set())
  const frame = useRef(null)
  const [screen, setScreen] = useState('english')
  const [adding, setAdding] = useState(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [loadError, setLoadError] = useState('')
  // The drawn slide, the fields typed straight on it, and a redraw after typing that changed nothing.
  const [slideView, setSlideView] = useState(null)
  // Which fields are typed on the drawn slide, and for which fields that was worked out: until the
  // slide just chosen is drawn, nothing shows below it (its fields would flash there and go).
  const [onSlide, setOnSlide] = useState(() => ({ fields: null, keys: new Set() }))
  const [redraw, setRedraw] = useState(0)
  const commit = useRef(null)
  // A sub-point opened under an earlier point, and the part to type in once the slide is drawn
  // again (the next row after Enter, a sub-point just opened).
  const [expanded, setExpanded] = useState(null)
  const follow = useRef(null)
  // The bar under the slide: the part last typed in (what alignment applies to), the church's Bible
  // list, a size being changed step by step, and work that waits on the church server.
  const [part, setPart] = useState('body')
  const [catalog, setCatalog] = useState(null)
  const sizing = useRef(null)
  const [busy, setBusy] = useState(false)
  // On a phone the slide's words are too small to type on, so a tap opens them in a sheet instead.
  const [sheet, setSheet] = useState(null)
  // Pictures: for a free-form slide's object, or a whole-screen picture slide.
  const picker = useRef(null)
  const pictureFor = useRef(null)
  const [uploading, setUploading] = useState(false)
  const [canvasTools, setCanvasTools] = useState(null)
  // The bar over selected words (bold, color, highlight…) while typing on the slide.
  const [formatBar, setFormatBar] = useState(null)
  // Sharing, and the comments and suggested changes people it is shared with leave.
  const [access, setAccess] = useState(null)
  const [comments, setComments] = useState([])
  const [commentsOpen, setCommentsOpen] = useState(false)
  const [sharing, setSharing] = useState(false)
  // The slide menu (right-click a slide, or ⋯ under it), and the dialogs it opens.
  const [menu, setMenu] = useState(null)
  const [cueFor, setCueFor] = useState(null)
  const [moveFor, setMoveFor] = useState(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const navigate = useNavigate()
  const transfer = useTransfer()

  const load = useCallback(async ({ keepDraft = true } = {}) => {
    const [{ core, renderer }, result] = await Promise.all([loadShowCore(), churchApi(`community/service-documents/${encodeURIComponent(syncId)}`)])
    const document = result.serviceDocument
    // Shared to look at or comment on, not to change: the view page is the place for that.
    if (result.access && result.access.role !== 'editor') { navigate(`/${encodeURIComponent(syncId)}/view`, { replace: true }); return }
    // A church server before sharing says nothing about access: planners edit, and nothing is shared.
    setAccess(result.access || { role: 'editor', planner: true, canShare: false })
    // A church server without comments answers "not found"; there are none to show then.
    readComments(syncId).then(found => setComments(found.comments), () => setComments([]))
    const server = prepareLoaded(core, core.parseHeritageServiceDocumentSource(document.documentSource, { requireCanonical: false }).project)
    const local = keepDraft ? readDraft(syncId) : null
    setShow({ core, renderer }); setEnvelope(document); setSaved(server); setConflict(false); setHistory([]); setFuture([])
    if (local?.baseRevision === document.revision && local.project) { setProject(local.project); setMessage('Your unsaved changes on this device are back.') }
    else {
      if (local) setMessage('This service was changed elsewhere since your unsaved changes here, so it opens as saved.')
      writeDraft(syncId, null); setProject(server)
    }
  }, [syncId, navigate])

  useEffect(() => { load().catch(reason => setLoadError(failureText(reason))) }, [load])

  const core = show?.core
  const dirty = Boolean(project && saved && project !== saved)
  useEffect(() => { if (project && envelope && dirty) writeDraft(syncId, { baseRevision: envelope.revision, project }) }, [project, envelope, dirty, syncId])
  useEffect(() => {
    const warn = event => { if (dirty) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const rows = useMemo(() => core && project ? rowsFor(core, project, screen) : [], [core, project, screen])
  const slides = rows.filter(row => row.cue)
  const row = slides.find(item => item.id === selected) || slides[0] || null
  useEffect(() => { setExpanded(null); follow.current = null; setPart('body') }, [row?.id, screen])
  const bible = row && project.items[row.itemId]?.kind === 'bible'
  useEffect(() => {
    if (!bible || catalog) return
    churchApi('community/service-documents/library/bible-passage').then(setCatalog, () => setCatalog({ translations: [], books: [] }))
  }, [bible, catalog])
  const { fields, note, canvas } = useMemo(() => core && project && row ? slideFields(core, project, row, screen, { expanded }) : { fields: [], note: '' }, [core, project, row, screen, expanded])
  // The slide as it is edited: its empty parts show their grey words, which never reach the screens.
  const deck = useMemo(() => {
    if (!core || !project) return null
    try { return deckFor(core, guidedProject(project, row, screen, fields), syncId) } catch { return deckFor(core, project, syncId) }
  }, [core, project, row, screen, fields, syncId])
  const deckIndex = row && deck ? deck.slides.findIndex(slide => slide.id === row.id) : -1
  const titleItem = row && project.items[row.itemId]?.sermonTemplate === 'title' ? project.items[row.itemId] : null
  const picture = titleItem ? titlePicture(titleItem, screen) : null

  // Typing on the slide: a click on a part of it turns that place into an editor holding the words
  // as written, with their formatting (an empty part starts empty, its grey words behind the caret);
  // leaving it writes them, Escape puts them back.
  useEffect(() => {
    if (!slideView?.surface?.isConnected) { setOnSlide(current => current.fields ? { fields: null, keys: current.keys } : current); return undefined }
    const matched = slidePlaces(slideView.surface, fields)
    const detach = [], starters = new Map()
    for (const [field, place] of matched) {
      let editing = null, starting = false
      const guide = !field.value && Boolean(field.placeholder)
      place.classList.add('show-editable')
      place.classList.toggle('show-editable--guide', guide)
      place.closest('.native-outline-row')?.classList.toggle('show-edit__guide-row', guide)
      place.tabIndex = 0
      place.setAttribute('role', 'textbox')
      place.setAttribute('aria-label', guide ? `${field.label}, empty. Click to type.` : `${field.label}. Click to change.`)
      if (field.multiline) place.setAttribute('aria-multiline', 'true')
      const begin = () => {
        // Opening the editor focuses the place, which asks to begin again: once is enough.
        if (editing || starting) return
        if (parseFloat(getComputedStyle(place).fontSize) < 13) { place.blur(); setSheet(field); return }
        starting = true
        setPart(field.part || 'body')
        // New lines stay in view while typing; the slide fits them again afterwards.
        place.style.overflow = 'visible'
        if (place.parentElement) place.parentElement.style.overflow = 'visible'
        editing = editInPlace(place, { core, text: field.value, spans: field.spans, placeholder: field.placeholder, multiline: field.multiline, canFormat: field.canFormat, onFormat: setFormatBar,
          // Enter in an outline row goes on to the next row of its kind.
          onAdvance: field.part === 'row' ? () => { follow.current = { after: field } } : null,
          onCommit: (text, spans) => { editing = null; commit.current(field, text, spans) },
          onCancel: () => { editing = null; if (field.key.endsWith(`|row|${expanded}`)) setExpanded(null); setRedraw(value => value + 1) } })
        starting = false
      }
      starters.set(field.key, begin)
      place.addEventListener('focus', begin); place.addEventListener('click', begin)
      detach.push(() => { place.removeEventListener('focus', begin); place.removeEventListener('click', begin); editing?.finish(false) })
      // "+ A." under an earlier point opens a row for its first sub-point.
      const line = field.addSubpoint && place.closest('.native-outline-row')
      if (line) {
        const chip = document.createElement('button')
        chip.type = 'button'; chip.className = 'show-edit__chip'; chip.textContent = `+ ${field.addSubpoint.marker}`
        chip.setAttribute('aria-label', `Add sub-point ${field.addSubpoint.marker} under ${field.label.replace(/^Point /, '')}`)
        chip.addEventListener('click', event => { event.stopPropagation(); follow.current = { key: field.addSubpoint.key }; setExpanded(field.addSubpoint.id) })
        line.style.position = 'relative'
        line.append(chip)
        detach.push(() => chip.remove())
      }
    }
    setOnSlide({ fields, keys: new Set([...matched.keys()].map(field => field.key)) })
    // Typing goes on where it was asked to, now that the slide is drawn again.
    const wanted = follow.current
    if (wanted) {
      follow.current = null
      let key = wanted.key
      if (!key) {
        // After Enter: the next row of its kind under the same point, as in the workspace. A sub-point
        // row folded into a "+" opens first.
        const { index, kind, parentId } = wanted.after
        const lines = fields.filter(field => field.part === 'row')
        const next = lines.find(field => field.index > index && field.kind === kind && field.parentId === parentId)
        const folded = !next && kind === 'subpoint' && lines.find(field => field.addSubpoint?.parentId === parentId)?.addSubpoint
        if (next) key = next.key
        else if (folded) { follow.current = { key: folded.key }; setExpanded(folded.id) }
      }
      const start = key && starters.get(key)
      if (start) start()
    }
    return () => { for (const off of detach) off() }
  }, [slideView, fields, core, expanded])

  /** Every change goes through here: it must still make a valid service, or nothing changes. */
  const change = (make, { select, note = '' } = {}) => {
    try {
      // Sermon sections follow the slide order after every change, as in the workspace.
      const next = regroupSermons(core, make(project))
      core.compileServiceProject(next, { allowEmpty: true })
      setHistory(list => [...list.slice(-29), project]); setFuture([])
      setProject(next); setError(''); setMessage(note)
      const nextSlides = rowsFor(core, next, screen).filter(item => item.cue)
      if (select) {
        const first = nextSlides.find(item => item.itemId === select || item.sectionItemId === select || item.parentId === select)
        if (first) setSelected(first.id)
      } else if (row && !nextSlides.some(item => item.id === row.id)) {
        // Changing a song's words can renumber its slides: stay on the same one.
        const same = nextSlides.find(item => item.itemId === row.itemId && item.index === row.index) || nextSlides[slides.indexOf(row)]
        if (same) setSelected(same.id)
      }
      return true
    } catch (reason) { setError(failureText(reason)); return false }
  }
  commit.current = (field, text, spans) => { if (!change(current => field.apply(current, text, spans))) setRedraw(value => value + 1) }

  /** A suggested change put into the service (it is saved with the next Save). */
  const putInSuggestion = comment => {
    const { suggestion } = comment
    const where = comment.screen || screen
    for (const candidate of rowsFor(core, project, where).filter(item => item.cue && item.itemId === comment.itemId)) {
      const field = slideFields(core, project, candidate, where).fields.find(found => found.key === suggestion.fieldKey)
      if (!field) continue
      if (field.value !== suggestion.before && !window.confirm('These words changed since the suggestion was made. Put the suggestion in anyway?')) return false
      if (where !== screen) setScreen(where)
      setSelected(candidate.id)
      return change(current => field.apply(current, suggestion.after), { note: 'Suggestion put in. Save to keep it.' })
    }
    setError('That part of the slide isn’t there any more, so the suggestion can’t be put in.')
    return false
  }
  const choosePicture = target => { pictureFor.current = target; if (picker.current) { picker.current.value = ''; picker.current.click() } }
  const pictureChosen = async file => {
    if (!file) return
    const target = pictureFor.current
    setUploading(true); setError('')
    try {
      const { asset, url } = await uploadPicture(file)
      rememberAssetUrl(syncId, asset.id, url)
      if (target === 'slide') {
        const made = addPictureSlide(core, project, asset, row?.itemId || null)
        if (change(() => made.project, { select: made.id })) setAdding(null)
      } else if (target?.title) {
        change(current => withTitlePicture(core, current, target.title, target.screen, asset))
      } else if (target?.picture) {
        change(current => withPictureSlide(core, current, target.picture, { altText: asset.altText, title: asset.altText || 'Picture' }, asset))
      } else if (row) {
        const object = newCanvasObject('image', { assetId: asset.id, altText: asset.altText, frame: { x: 0.25, y: 0.15, width: 0.5, height: 0.7, rotation: 0 } })
        change(current => withCanvas(core, current, row.itemId, screen, [...canvasObjects(current, row.itemId, screen), object], asset))
      }
    } catch (reason) { setError(failureText(reason)) } finally { setUploading(false) }
  }
  const undo = () => { const last = history.at(-1); if (!last) return; setHistory(list => list.slice(0, -1)); setFuture(list => [project, ...list].slice(0, 30)); setProject(last); setMessage('') }
  const redo = () => { const next = future[0]; if (!next) return; setFuture(list => list.slice(1)); setHistory(list => [...list.slice(-29), project]); setProject(next); setMessage('') }

  /**
   * A new text size. Changed step by step, a Bible passage is laid out again from where the sizing
   * began, so its pages don't drift with each step, and one Undo puts the old layout back.
   */
  const resize = size => {
    if (!row) return
    const again = sizing.current?.after === project && sizing.current.itemId === row.itemId
    const base = again ? sizing.current.before : project
    try {
      const result = withTextSize(core, base, row.itemId, size)
      core.compileServiceProject(result.project, { allowEmpty: true })
      if (!again) { setHistory(list => [...list.slice(-29), project]); setFuture([]) }
      sizing.current = { itemId: row.itemId, before: base, after: result.project }
      setProject(result.project); setError('')
      if (!bible) { setMessage(''); return }
      setMessage(result.protectedPages ? 'Size changed. Pages whose words were changed here keep their breaks.' : 'Pages laid out again at this size; both languages keep the same verse breaks. Undo puts the old pages back.')
      const shown = rowsFor(core, result.project, screen).find(item => item.cue && item.itemId === result.selectedId)
      if (shown) setSelected(shown.id)
    } catch (reason) { setError(failureText(reason)) }
  }

  /** Waits on the church server (a translation, a song's layout); the service must not change meanwhile. */
  const fetching = async (work, note) => {
    setBusy(true); setError('')
    try { await work(); if (note) setMessage(note) } catch (reason) { setError(failureText(reason)) } finally { setBusy(false) }
  }
  const translate = translationId => {
    const target = row, before = project
    const scope = passageTranslation(core, project, target.itemId, screen)
    if (scope?.edited && !window.confirm('Words in this passage were changed for this service. Show the other translation’s words instead?')) return
    const name = catalog?.translations.find(edition => edition.id === translationId)?.name
    fetching(async () => {
      const next = await withTranslation(core, before, target.itemId, screen, translationId, name)
      if (latest.current !== before) throw new Error('The service changed while the translation was loading. Choose the translation again.')
      change(() => next, { note: 'This passage now shows that translation, with the same verses and pages. Undo puts the old words back.' })
    })
  }
  const latest = useRef(null)
  latest.current = project

  // ── Choosing slides in the list, and what is done to them (the workspace's own steps) ──
  const selection = useMemo(() => new Set(core && chosen.length ? core.selectedPlannerSlides(rows, chosen).map(item => item.id) : row ? [row.id] : []), [core, rows, chosen, row])
  const chosenIds = () => chosen.length && row && selection.has(row.id) ? chosen : row ? [row.id] : []
  // A slide shown some other way (added, Undo, a comment) is chosen alone.
  useEffect(() => { if (row && !selection.has(row.id)) { setChosen([row.id]); anchor.current = row.id } }, [row?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  /** A click in the list: one slide (a song's or section's title chooses all of it); Shift a range; Ctrl/⌘ one more. */
  const pickRow = (target, modifiers = {}) => {
    if (!target) return
    const ids = core.plannerClickSelection(rows, target, [...selection], modifiers, anchor.current || row?.id || target.id)
    const picked = core.selectedPlannerSlides(rows, ids)
    setChosen(ids)
    if (!modifiers.shiftKey) anchor.current = target.id
    const shown = picked.some(item => item.id === target.id) ? target : picked.at(-1)
    if (shown) setSelected(shown.id)
  }
  /** Duplicate, move or delete with the workspace's own steps; the slides it leaves are chosen after. */
  const runOnSlides = (make, removing = false) => {
    let result = null
    const done = change(current => { result = make(current); return removing ? withoutEmptiedGroups(core, current, result.project) : result.project })
    if (!done) return
    setSelected(result.activeId)
    setChosen(result.selectedIds.length ? result.selectedIds : result.activeId ? [result.activeId] : [])
    anchor.current = result.activeId
  }
  const removeSlides = ids => {
    const doomed = core.selectedPlannerSlides(rows, ids)
    if (!doomed.length) return
    const [first] = doomed
    const whole = doomed.length > 1 && (first.sectionItemId || core.isSongTitleSlide(first)) && core.plannerClickSelection(rows, first).length === doomed.length
    const question = doomed.length === 1 ? 'Delete this slide?' : whole ? `Delete “${first.title || 'this part'}”, all ${doomed.length} slides?` : `Delete these ${doomed.length} slides?`
    if (window.confirm(`${question} Undo brings ${doomed.length === 1 ? 'it' : 'them'} back.`)) runOnSlides(current => core.changePlannerSelection(current, ids, 'delete'), true)
  }
  const openMenu = (target, x, y) => {
    const ids = selection.has(target.id) ? chosenIds() : core.plannerClickSelection(rows, target)
    if (!selection.has(target.id)) { setChosen(ids); setSelected(target.id); anchor.current = target.id }
    setMenu({ row: target, ids, x, y })
  }
  /** Slides dragged in the list: the chosen ones, or the one (or whole song or section) the drag starts on. */
  const dragIds = target => {
    if (selection.has(target.id)) return chosenIds()
    const ids = core.plannerClickSelection(rows, target)
    setChosen(ids); anchor.current = target.id
    if (target.cue) setSelected(target.id)
    return ids
  }
  const dropSlides = (ids, target, after) => {
    const destination = dropDestination(core, rows, ids, target, after)
    if (destination) runOnSlides(current => core.changePlannerSelection(current, ids, 'move', destination))
  }
  // Parts of the list: a long service (over 20 slides) opens only the part being edited, and any opened by hand.
  const parts = useMemo(() => listParts(rows), [rows])
  const activeHeads = useMemo(() => new Set(parts.find(part => part.row.id === row?.id)?.within || []), [parts, row?.id])
  useEffect(() => { setClosed(current => [...activeHeads].some(id => current.has(id)) ? new Set([...current].filter(id => !activeHeads.has(id))) : current) }, [activeHeads])
  const long = slides.length > 20
  const isOpen = id => !closed.has(id) && (!long || opened.has(id) || activeHeads.has(id))
  const toggle = (id, open) => {
    setClosed(current => { const next = new Set(current); if (open) next.delete(id); else next.add(id); return next })
    setOpened(current => { const next = new Set(current); if (open) next.add(id); else next.delete(id); return next })
  }
  /** Keys on a slide in the list: arrows move (with Shift, choose a range), Ctrl/⌘+A chooses all, Delete deletes. */
  const listKeys = (target, event) => {
    const key = event.key
    if (key === 'ContextMenu' || (event.shiftKey && key === 'F10')) {
      event.preventDefault(); const box = event.currentTarget.getBoundingClientRect(); openMenu(target, box.left + 16, box.bottom)
    } else if ((event.metaKey || event.ctrlKey) && key.toLowerCase() === 'a') {
      event.preventDefault(); setChosen(slides.map(item => item.id))
    } else if (key === 'Delete' || key === 'Backspace') {
      event.preventDefault(); removeSlides(selection.has(target.id) ? chosenIds() : core.plannerClickSelection(rows, target))
    } else if (key === 'Escape' && row) {
      setChosen([row.id])
    } else if (key === 'ArrowUp' || key === 'ArrowDown') {
      const shown = parts.filter(part => part.row.cue && part.within.every(isOpen)).map(part => part.row)
      const next = shown[shown.findIndex(item => item.id === target.id) + (key === 'ArrowDown' ? 1 : -1)]
      if (!next) return
      event.preventDefault()
      pickRow(next, { shiftKey: event.shiftKey })
      event.currentTarget.closest('ol')?.querySelector(`[data-row-id="${CSS.escape(next.id)}"]`)?.focus()
    }
  }
  /** On a phone the slide is above the list: a slide picked down the list comes into view. */
  const pickFromList = (target, modifiers) => {
    pickRow(target, modifiers)
    if (!modifiers.shiftKey && !modifiers.ctrlKey && !modifiers.metaKey && !matchMedia('(min-width: 1000px)').matches) frame.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }

  const save = async () => {
    if (!dirty || saving) return
    setSaving(true); setError('')
    try {
      const result = await churchApi(`community/service-documents/${encodeURIComponent(syncId)}`, { method: 'PUT', body: {
        schemaVersion: 1, requestId: uuid(), syncId, baseSyncVersion: envelope.syncVersion, baseRevision: envelope.revision,
        documentSource: documentSourceFor(core, project, saved), status: 'planning', saveKind: 'manual' } })
      const document = result.serviceDocument
      const server = prepareLoaded(core, core.parseHeritageServiceDocumentSource(document.documentSource, { requireCanonical: false }).project)
      writeDraft(syncId, null)
      setEnvelope(document); setSaved(server); setProject(server); setHistory([]); setFuture([]); setMessage('Saved. SyncShow and the Show screens get it on their next load.')
    } catch (reason) {
      if (reason.status === 412 || reason.status === 409) setConflict(true)
      setError(reason.status === 412 || reason.status === 409 ? 'Someone saved this service elsewhere while you were editing.' : failureText(reason))
    } finally { setSaving(false) }
  }

  // Ctrl/⌘+Z undoes and Shift+Ctrl/⌘+Z (or Ctrl+Y) redoes, except while typing, where they undo the typing;
  // Ctrl/⌘+S saves (finishing any typing first).
  const latestActions = useRef({})
  latestActions.current = { undo, redo, save }
  useEffect(() => {
    const keys = event => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return
      const key = event.key.toLowerCase(), focus = document.activeElement
      const typing = focus?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(focus?.tagName || '')
      if (key === 's') {
        event.preventDefault()
        if (typing) focus.blur()
        setTimeout(() => latestActions.current.save(), 50)
      } else if (!typing && !document.querySelector('.show-add, .show__sheet, [role="menu"]')) {
        if (key === 'z' && !event.shiftKey) { event.preventDefault(); latestActions.current.undo() }
        else if ((key === 'z' && event.shiftKey) || key === 'y') { event.preventDefault(); latestActions.current.redo() }
      }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [])

  const openComments = comments.filter(comment => !comment.parentId && comment.status === 'open').length
  if (loadError) return <div className="show show--message"><Link to={SHOW_HOME}>← Services</Link><p className="error" role="alert">{loadError}</p></div>
  if (!core || !project) return <div className="show show--message"><Link to={SHOW_HOME}>← Services</Link><p className="muted">Loading the service…</p></div>

  // Below the slide: only words the slide doesn't draw where they can be typed on (rare).
  const below = onSlide.fields === fields ? fields.filter(field => !field.hidden && !onSlide.keys.has(field.key)) : []
  const guides = onSlide.fields === fields && fields.some(field => onSlide.keys.has(field.key) && !field.value && field.placeholder)
  const hiddenTitle = fields.find(field => field.hidden && field.part === 'heading')
  return <div className="show show-edit">
    <header className="show__bar">
      <Link to={sermon ? '/sermons' : SHOW_HOME} className="show__back" aria-label={sermon ? 'Back to sermons' : 'Back to services'}>‹</Link>
      <div className="show__title"><strong>{project.title || 'Service'}</strong><small>{dirty ? 'Not saved yet' : 'Saved'} · {slides.length} slides</small></div>
      <div className="show-edit__history">
        <button type="button" className="button show-edit__icon" onClick={undo} disabled={!history.length} aria-label="Undo" title="Undo (Ctrl+Z or ⌘Z)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg></button>
        <button type="button" className="button show-edit__icon" onClick={redo} disabled={!future.length} aria-label="Redo" title="Redo (Shift+Ctrl+Z or Shift+⌘Z)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 14 5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" /></svg></button>
      </div>
      <div className="show__bar-end">
        <Link className="button" to={servicePath(syncId)} onClick={event => { if (dirty && !window.confirm('Go to Show without saving? Screens show the saved service.')) event.preventDefault() }}>Show</Link>
        <div className="show__screens" role="group" aria-label="Language">
          {project.channelIds.filter(id => id !== 'media').map(which => <button key={which} type="button" aria-pressed={screen === which} onClick={() => setScreen(which)} aria-label={screenName(which)}>
            <span className="show__long">{screenName(which)}</span><span className="show__short" aria-hidden="true">{SHORT_NAMES[which] || screenName(which)}</span></button>)}
        </div>
        {openComments > 0 && <button type="button" className="button show-edit__comments-button" aria-pressed={commentsOpen} onClick={() => setCommentsOpen(open => !open)}>
          {openComments} {openComments === 1 ? 'comment' : 'comments'}</button>}
        <RowMenu label="More for this service">
          {access?.canShare && <button type="button" role="menuitem" onClick={() => setSharing(true)}>Share…</button>}
          <button type="button" role="menuitem" onClick={() => setCommentsOpen(open => !open)}>{commentsOpen ? 'Hide comments' : 'Comments'}</button>
          <ExportItems onPick={(kind, label) => { if (!dirty || window.confirm('Export the saved service? Your unsaved changes aren’t in it.')) transfer.exportIt(syncId, kind, `${project.title || 'the service'} as ${label}`) }} />
        </RowMenu>
        <button type="button" className="button button--primary" onClick={save} disabled={!dirty || saving}>{saving ? 'Saving…' : dirty ? 'Save' : 'Saved'}</button>
      </div>
    </header>

    <main className="show-edit__stage">
      <aside className="show-edit__list" aria-label="Slides">
        <button type="button" className="button button--primary show-edit__add" onClick={() => setAdding('sermon')}>+ Add slide</button>
        <EditList parts={parts} rows={rows} active={row?.id} selection={selection} isOpen={isOpen} onToggle={toggle} onPick={pickFromList} onMenu={openMenu} onKeys={listKeys} dragIds={dragIds} onDrop={dropSlides} />
        {slides.length > 1 && <p className="muted show-edit__list-tip">Drag to move{matchMedia('(pointer: coarse)').matches ? ' (by ⋮⋮)' : ''}. Shift or Ctrl/⌘ chooses several.</p>}
      </aside>
      <section className="show-edit__slide">
        {row && deckIndex >= 0 ? <div className="show-edit__frame" ref={frame}>
          <SlideView key={redraw} show={show} deck={deck} index={deckIndex} screen={screen} animate={false} onView={setSlideView} />
          {titleItem && !picture && <>
            <div className="show-edit__picture-area" aria-hidden="true" />
            <button type="button" className="show-edit__picture" disabled={uploading} onClick={() => choosePicture({ title: row.itemId, screen })}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01" /></svg>
              <span>{uploading ? 'Uploading…' : 'Choose a picture'}</span></button>
          </>}
          {canvas && <CanvasEditor core={core} project={project} itemId={row.itemId} screen={screen} surface={slideView?.surface} busy={uploading} tools={canvasTools} onFormat={setFormatBar}
            onPicture={() => choosePicture('canvas')}
            onChange={(objects, options = {}) => { if (options.redraw) setRedraw(value => value + 1); else if (!change(current => withCanvas(core, current, row.itemId, screen, objects))) setRedraw(value => value + 1) }} />}
        </div> : <div className="show-slide show-edit__empty"><p>This service has no slides yet. Add the first one.</p></div>}
        <input ref={picker} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={event => pictureChosen(event.target.files?.[0])} />
        {row && <div className="show-edit__step" role="group" aria-label="Step through the slides">
          <button type="button" className="button show-edit__icon" aria-label="Previous slide" disabled={slides.indexOf(row) <= 0} onClick={() => pickRow(slides[slides.indexOf(row) - 1])}>‹</button>
          <span><strong>{row.number}</strong> of {slides.length}</span>
          <button type="button" className="button show-edit__icon" aria-label="Next slide" disabled={slides.indexOf(row) >= slides.length - 1} onClick={() => pickRow(slides[slides.indexOf(row) + 1])}>›</button>
        </div>}
        {row && deckIndex >= 0 && <SlideBar core={core} project={project} rows={rows} row={row} screen={screen} part={part} setPart={setPart} picture={picture} uploading={uploading} busy={busy}
          hiddenTitle={hiddenTitle} catalog={catalog} onChange={change} onResize={resize} onTranslate={translate} onChoosePicture={choosePicture} menuOpen={Boolean(menu)}
          onMenu={box => openMenu(row, box.left, box.bottom + 4)}
          onRemember={layout => fetching(() => rememberSongLayout(layout), 'This song’s size and alignment are saved in the song library for the next services it is added to.')} />}
        {canvas && <div className="show-edit__canvas-tools" ref={setCanvasTools} />}
        {message && <p className="show-edit__message" role="status">{message}</p>}
        {error && <div className="error show-edit__error" role="alert"><p>{error}</p>
          {conflict && <button type="button" className="button" onClick={() => { writeDraft(syncId, null); load({ keepDraft: false }).then(() => setMessage('The latest saved version is open. Your changes here were set aside.')) }}>Open the latest version</button>}
        </div>}
        {commentsOpen && <Comments syncId={syncId} role="editor" comments={comments} onChange={setComments} slideTitle={row?.title}
          current={row ? { itemId: row.itemId, screen, fields: [] } : null} onAccept={putInSuggestion}
          onPick={comment => { if (comment.screen && comment.screen !== screen) setScreen(comment.screen); const target = rowsFor(core, project, comment.screen || screen).find(item => item.cue && item.itemId === comment.itemId); if (target) setSelected(target.id) }} />}
        {row && <div className="show-edit__fields">
          {onSlide.keys.size > 0 && <p className="muted show-edit__tip">{matchMedia('(pointer: coarse)').matches ? 'Tap' : 'Click'} {guides ? 'a part of the slide to type in it' : 'the words on the slide to change them'}{fields.some(field => field.canFormat && onSlide.keys.has(field.key)) ? '; select words to make them bold, colored or highlighted' : ''}.{guides ? ' Grey words and dashed outlines never show on the screens.' : ''}{fields.some(field => field.part === 'row') ? ' Enter goes to the next point.' : ''}{row.kind === 'bible' ? ' Bible words changed here change only this service.' : ''}</p>}
          {below.map(field => <TextField key={field.key} field={field} onCommit={text => change(current => field.apply(current, text))} />)}
          {note && <p className="muted">{note}</p>}
        </div>}
      </section>
      <button type="button" className="button button--primary show-edit__fab" onClick={() => setAdding('sermon')} aria-label="Add a slide">+ Add</button>
    </main>

    {sheet && <WordsSheet core={core} field={sheet} onFormat={setFormatBar} onDone={(text, spans) => { setSheet(null); commit.current(sheet, text, spans) }} onCancel={() => { setSheet(null); setRedraw(value => value + 1) }} />}
    {menu && <SlideMenu core={core} project={project} rows={rows} slides={slides} screen={screen} menu={menu} onClose={closeMenu}
      onDuplicate={() => runOnSlides(current => duplicateSlides(core, current, menu.ids))}
      onMoveTo={number => runOnSlides(current => moveSlidesTo(core, current, menu.ids, number))}
      onMoveToAsk={() => setMoveFor(menu)}
      onCue={action => action === 'start' ? setCueFor(menu.row) : change(current => setTranslationCue(core, current, menu.row, action))}
      onRestore={() => change(current => restorePassage(core, current, menu.row, screen), { note: 'The edition’s own words are back. Save to keep it.' })}
      onDelete={() => removeSlides(menu.ids)} />}
    {cueFor && <TranslationCueSheet row={cueFor} core={core} onClose={() => setCueFor(null)}
      onSave={settings => { if (change(current => setTranslationCue(core, current, cueFor, 'start', settings), { note: 'Translation starts at this slide. Save to keep it.' })) setCueFor(null) }} />}
    {moveFor && <MoveSheet menu={moveFor} total={slides.length} onClose={() => setMoveFor(null)}
      onMove={number => { setMoveFor(null); runOnSlides(current => moveSlidesTo(core, current, moveFor.ids, number)) }} />}
    <FormatBar state={formatBar} />
    {transfer.panel}
    {sharing && <ShareDialog syncId={syncId} title={project.title} planner={Boolean(access?.planner)} onClose={() => setSharing(false)} />}
    {adding && <AddSheet core={core} project={project} kind={adding} setKind={setAdding} selectedId={row?.itemId || null} after={row ? `${row.number} · ${row.title || row.kind}` : ''} busyPicture={uploading} onPicture={() => choosePicture('slide')} onAdded={(made, note, kind) => {
      const prepared = prepareAdded(core, project, made.project)
      if (!change(() => prepared, { select: made.id, note })) return
      setAdding(null)
      // A sermon title starts with its picture: the picker opens at once (Cancel leaves the slide's own "Choose a picture").
      if (kind === 'title') choosePicture({ title: made.id, screen })
    }} onError={setError} onClose={() => setAdding(null)} />}
  </div>
}

/** A slide's words, large enough to type (and format) on a phone. */
function WordsSheet({ core, field, onFormat, onDone, onCancel }) {
  const box = useRef(null)
  const editor = useRef(null)
  useEffect(() => {
    editor.current = editInPlace(box.current, { core, text: field.value, spans: field.spans, placeholder: field.placeholder, multiline: field.multiline, canFormat: field.canFormat, commitOnBlur: false,
      onFormat, onCommit: onDone, onCancel })
    return () => editor.current?.finish(false)
    // The sheet is made again for each field, so this runs once per field.
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const keep = event => event.preventDefault()
  return <div className="show__sheet show-edit__words" role="dialog" aria-label={field.label}>
    <div className="show__sheet-head"><strong>{field.label}</strong>
      <span className="editor__actions"><button type="button" className="button" onPointerDown={keep} onMouseDown={keep} onClick={() => editor.current.finish(false)}>Cancel</button>
        <button type="button" className="button button--primary" onPointerDown={keep} onMouseDown={keep} onClick={() => editor.current.finish(true)}>Done</button></span></div>
    <div ref={box} className={`show-edit__rich${field.multiline ? ' show-edit__rich--lines' : ''}`} role="textbox" aria-multiline={field.multiline} aria-label={field.label} />
    {field.canFormat && <p className="muted">Select words to make them bold, colored or highlighted.</p>}
  </div>
}

/** Words the slide doesn't draw where they can be typed on: typed here, written when you pause or leave. */
function TextField({ field, onCommit }) {
  const [text, setText] = useState(field.value)
  const timer = useRef(null)
  const last = useRef(field.value)
  const input = useRef(null)
  // Undo, another language or a saved copy changes the slide: show it, unless this field is being typed in.
  useEffect(() => {
    if (document.activeElement === input.current || field.value === last.current) return
    last.current = field.value; setText(field.value)
  }, [field.value])
  const commit = value => { clearTimeout(timer.current); if (value === last.current) return; last.current = value; onCommit(value) }
  useEffect(() => () => clearTimeout(timer.current), [])
  const props = { ref: input, value: text, placeholder: field.placeholder || '', onBlur: () => commit(text),
    onChange: event => { const value = event.target.value; setText(value); clearTimeout(timer.current); timer.current = setTimeout(() => commit(value), 700) } }
  return <label className="field">
    <span>{field.label}</span>
    {field.multiline ? <textarea rows={Math.min(8, Math.max(3, text.split('\n').length + 1))} {...props} /> : <input {...props} />}
  </label>
}

const ALIGN_ICONS = { left: 'M4 6h16M4 10h10M4 14h16M4 18h10', center: 'M4 6h16M7 10h10M4 14h16M7 18h10', right: 'M4 6h16M10 10h10M4 14h16M10 18h10' }
const PART_NAMES = { bodyAlign: 'Text', titleAlign: 'Heading', creditAlign: 'Source' }
const PICTURE_FITS = [['fit', 'Whole picture'], ['fill', 'Fill the screen'], ['stretch', 'Stretch']]
const PictureIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01" /></svg>

/**
 * Under the slide: what can be set for the kind of slide shown, in one row. Alignment and size
 * apply to the part last typed in (or chosen here).
 */
function SlideBar({ core, project, rows, row, screen, part, setPart, picture, uploading, busy, hiddenTitle, catalog, menuOpen, onChange, onResize, onTranslate, onChoosePicture, onRemember, onMenu }) {
  const item = project.items[row.itemId]
  const layout = hasTextLayout(project, row) ? textLayout(core, project, row, screen) : null
  const role = layout?.parts.includes(ALIGN_ROLES[part]) ? ALIGN_ROLES[part] : 'bodyAlign'
  const heading = item.kind === 'sermon' && ['point', 'quote'].includes(item.sermonTemplate) ? headingChoice(core, project, row.itemId, screen) : null
  const song = songLanguages(core, project, row)
  const library = item.kind === 'song' ? songLayout(project, rows, row.itemId) : null
  const passage = item.kind === 'bible' ? passageTranslation(core, project, row.itemId, screen) : null
  const look = readingLook(project, row.itemId)
  const editions = (catalog?.translations || []).filter(edition => !edition.language || edition.language === (screen === 'russian' ? 'ru' : 'en'))
  const title = item.sermonTemplate === 'title' ? { showText: true, darkenBackground: true, ...item.sermonPresentation } : null
  const set = make => onChange(current => make(current))
  const pieces = []
  if (title) pieces.push(<div key="title" className="show-edit__bar-group">
    <button type="button" className="button" disabled={uploading} onClick={() => onChoosePicture({ title: row.itemId, screen })}><PictureIcon />{uploading ? 'Uploading…' : picture ? 'Change picture' : 'Choose picture'}</button>
    {picture && <button type="button" className="button" disabled={uploading} onClick={() => set(current => withTitlePicture(core, current, row.itemId, screen, null))}>Remove picture</button>}
    <label className="editor__check"><input type="checkbox" checked={title.showText} onChange={event => set(current => withTitleLook(current, row.itemId, { showText: event.target.checked }))} /> Show the title</label>
    <label className="editor__check"><input type="checkbox" checked={title.darkenBackground} disabled={!picture} onChange={event => set(current => withTitleLook(current, row.itemId, { darkenBackground: event.target.checked }))} /> Darken the picture</label>
  </div>)
  if (heading) pieces.push(<label key="heading" className="show-edit__bar-pick"><span>Heading</span>
    <select aria-label="Heading on this slide" value={heading.value} onChange={event => set(current => withHeadingChoice(core, current, row.itemId, event.target.value))}>
      {heading.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>)
  if (song) pieces.push(<div key="song" className="show-edit__bar-group">
    <span className="show-edit__bar-label" id="song-lyrics">Lyrics</span>
    <div className="show-edit__seg" role="group" aria-labelledby="song-lyrics">
      {[['both', 'Both'], ['english', 'English'], ['russian', 'Русский']].map(([id, label]) => <button key={id} type="button" aria-pressed={song.audience === id} disabled={!song.can[id]}
        onClick={() => set(current => withSongAudience(core, current, row.itemId, id))}>{label}</button>)}</div>
    {song.first && <label className="show-edit__bar-pick"><span>First on this slide</span>
      <select aria-label="First language on this slide" value={song.first.value} onChange={event => set(current => withSlideLanguage(core, current, row, event.target.value))}>
        <option value="">As the song · {screenName(song.first.song)}</option>
        {song.first.options.map(id => <option key={id} value={id}>{screenName(id)}</option>)}</select></label>}
    {song.titleTranslation && <label className="editor__check"><input type="checkbox" checked={song.titleTranslation.on} disabled={!song.titleTranslation.can}
      onChange={event => set(current => withTitleTranslation(core, current, row.itemId, event.target.checked))} /> Second language under the title</label>}
  </div>)
  if (passage) pieces.push(<div key="passage" className="show-edit__bar-group">
    <label className="show-edit__bar-pick"><span>Translation</span>
      <select aria-label="Bible translation" value={passage.value} disabled={busy || !catalog} onChange={event => onTranslate(event.target.value)}>
        {!passage.value && <option value="" disabled>Different on each page</option>}
        {passage.value && !editions.some(edition => edition.id === passage.value) && <option value={passage.value}>{passage.value}</option>}
        {editions.map(edition => <option key={edition.id} value={edition.id}>{edition.name || edition.id}</option>)}</select></label>
    {passageEdited(project, row, screen) && <button type="button" className="button" onClick={() => onChange(current => restorePassage(core, current, row, screen), { note: 'The edition’s own words are back. Save to keep it.' })}>Restore the original words</button>}
  </div>)
  if (item.kind === 'picture') pieces.push(<div key="picture" className="show-edit__bar-group">
    <button type="button" className="button" disabled={uploading} onClick={() => onChoosePicture({ picture: row.itemId })}><PictureIcon />{uploading ? 'Uploading…' : 'Change picture'}</button>
    <span className="show-edit__bar-label" id="picture-fit">Fit</span>
    <div className="show-edit__seg" role="group" aria-labelledby="picture-fit">
      {PICTURE_FITS.map(([id, label]) => <button key={id} type="button" aria-pressed={(item.fit || 'fit') === id} onClick={() => set(current => withPictureSlide(core, current, row.itemId, { fit: id }))}>{label}</button>)}</div>
    <DescriptionField key={row.itemId} value={item.altText || ''} onCommit={text => set(current => withPictureSlide(core, current, row.itemId, { altText: text }))} />
  </div>)
  if (item.kind === 'blank') pieces.push(<div key="blank" className="show-edit__bar-group" role="group" aria-label="Screens this slide makes black">
    <span className="show-edit__bar-label">Makes black</span>
    {project.channelIds.map(id => <label key={id} className="editor__check"><input type="checkbox" checked={item.channelIds.includes(id)} disabled={item.channelIds.length === 1 && item.channelIds.includes(id)}
      onChange={event => set(current => withBlankScreens(core, current, row.itemId, event.target.checked ? [...item.channelIds, id] : item.channelIds.filter(other => other !== id)))} /> {screenName(id)}</label>)}
  </div>)
  if (look) pieces.push(<label key="look" className="show-edit__bar-pick"><span>Look</span>
    <select aria-label="Look of the reading title" value={look} onChange={event => set(current => withReadingLook(core, current, row.itemId, event.target.value))}>
      <option value="centered">Centered title</option><option value="pre-sermon">Before the sermon (passage, edition, topic)</option></select></label>)
  if (item.sermonTemplate === 'other' && project.channelIds.length > 1) pieces.push(<button key="copy" type="button" className="button"
    onClick={() => { if (window.confirm('Lay out every other screen as this one? Their own text, pictures and shapes on this slide are replaced.')) onChange(current => withCanvasEverywhere(core, current, row.itemId, screen), { note: 'Every screen has this layout now. Type each language’s words on its own screen.' }) }}>Same on every screen</button>)
  if (layout) pieces.push(<div key="layout" className="show-edit__bar-group">
    {layout.parts.length > 1 ? <label className="show-edit__bar-pick show-edit__bar-part"><span>Align</span>
      <select aria-label="Part to align" value={role} onChange={event => setPart(Object.keys(ALIGN_ROLES).find(key => ALIGN_ROLES[key] === event.target.value))}>
        {layout.parts.map(id => <option key={id} value={id}>{PART_NAMES[id]}</option>)}</select></label>
      : <span className="show-edit__bar-label">Align</span>}
    <div className="show-edit__seg" role="group" aria-label={`Align the ${PART_NAMES[role].toLowerCase()}`}>
      {['left', 'center', 'right'].map(align => <button key={align} type="button" aria-label={`Align ${align}`} aria-pressed={layout[role] === align}
        onClick={() => set(current => withAlignment(core, current, row.itemId, role, align))}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={ALIGN_ICONS[align]} /></svg></button>)}</div>
    {layout.sized && <SizeControl key={`${row.itemId}|${layout.size}`} value={layout.size} label={item.kind === 'song' ? 'Size of the song’s words' : item.kind === 'bible' ? 'Size of the passage' : 'Text size'} onChange={onResize} />}
    {library && layout.sized && <button type="button" className="button" disabled={busy} onClick={() => onRemember(songLayout(project, rows, row.itemId))}>Remember for this song</button>}
  </div>)
  if (hiddenTitle) pieces.push(<TextField key={hiddenTitle.key} field={{ ...hiddenTitle, label: 'Sermon title (not shown on this slide; the points after it use it as their heading)' }}
    onCommit={text => onChange(current => hiddenTitle.apply(current, text))} />)
  return <div className="show-edit__bar" role="group" aria-label="Settings for this slide">{pieces}
    <button type="button" className="button show-menu__button show-edit__more" aria-haspopup="menu" aria-expanded={menuOpen} aria-label="More for this slide" title="More for this slide: duplicate, move, translation, delete"
      onClick={event => onMenu(event.currentTarget.getBoundingClientRect())}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.9" /><circle cx="12" cy="12" r="1.9" /><circle cx="19" cy="12" r="1.9" /></svg></button>
  </div>
}

/** Smaller and larger text, or a size typed in (written on Enter or when leaving the box). */
function SizeControl({ value, label, onChange }) {
  const [text, setText] = useState(String(value))
  const commit = typed => { const size = Number(typed); if (Number.isFinite(size) && size > 0 && Math.round(size) !== value) onChange(size); else setText(String(value)) }
  return <div className="show-edit__seg show-edit__size" role="group" aria-label={label}>
    <button type="button" aria-label="Smaller" disabled={value <= TEXT_SIZES.min} onClick={() => onChange(value - TEXT_SIZES.step)}>A−</button>
    <input type="number" inputMode="numeric" min={TEXT_SIZES.min} max={TEXT_SIZES.max} aria-label={label} value={text} onChange={event => setText(event.target.value)}
      onBlur={() => commit(text)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); commit(text) } }} />
    <button type="button" aria-label="Larger" disabled={value >= TEXT_SIZES.max} onClick={() => onChange(value + TEXT_SIZES.step)}>A+</button>
  </div>
}

/** A picture's description (read aloud by screen readers), written when leaving the box. */
function DescriptionField({ value, onCommit }) {
  const [text, setText] = useState(value)
  return <label className="show-edit__bar-pick show-edit__bar-wide"><span>Description</span>
    <input aria-label="Picture description" value={text} placeholder="What the picture shows" onChange={event => setText(event.target.value)} onBlur={() => { if (text !== value) onCommit(text) }}
      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} /></label>
}

/**
 * The slides, as parts that open and close. Click shows a slide (a song's or section's title
 * chooses all of it); Shift or Ctrl/⌘ chooses several; dragging moves them (on a touch screen by
 * the ⋮⋮ handle, so the list still scrolls); right-click or the menu key offers more.
 */
function EditList({ parts, rows, active, selection, isOpen, onToggle, onPick, onMenu, onKeys, dragIds, onDrop }) {
  const list = useRef(null)
  const [drop, setDrop] = useState(null)
  const dragged = useRef(0)
  const visible = parts.filter(part => part.within.every(isOpen))
  useEffect(() => { list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' }) }, [active])

  const begin = (event, part, handle) => {
    if (event.button !== 0 || (event.pointerType !== 'mouse' && !handle)) return
    if (handle) event.preventDefault()
    const state = { x: event.clientX, y: event.clientY, ids: null, target: null }
    const move = moved => {
      if (!state.ids) {
        if (Math.hypot(moved.clientX - state.x, moved.clientY - state.y) < (handle ? 3 : 6)) return
        state.ids = dragIds(part.row)
        window.getSelection()?.removeAllRanges()
        document.body.classList.add('show-edit--dragging')
      }
      moved.preventDefault()
      // Near the top or bottom of the list (or of the page, on a phone), the list scrolls along.
      const box = list.current.closest('.show-edit__list')
      const scrolls = box && box.scrollHeight > box.clientHeight + 1 && getComputedStyle(box).overflowY !== 'visible'
      const area = scrolls ? box.getBoundingClientRect() : { top: 0, bottom: innerHeight }
      if (moved.clientY < area.top + 48) (scrolls ? box : window).scrollBy(0, -14)
      else if (moved.clientY > area.bottom - 48) (scrolls ? box : window).scrollBy(0, 14)
      const over = document.elementFromPoint(moved.clientX, moved.clientY)?.closest('[data-row-id]')
      if (!over || !list.current.contains(over)) { state.target = null; setDrop(null); return }
      const rect = over.getBoundingClientRect()
      state.target = { id: over.dataset.rowId, after: moved.clientY > rect.top + rect.height / 2 }
      setDrop(state.target)
    }
    const end = finished => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', cancel)
      document.body.classList.remove('show-edit--dragging')
      setDrop(null)
      if (!state.ids) return
      dragged.current = Date.now()
      const target = finished && state.target && rows.find(item => item.id === state.target.id)
      if (target) onDrop(state.ids, target, state.target.after)
    }
    const up = () => end(true), cancel = () => end(false)
    window.addEventListener('pointermove', move, { passive: false })
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
  }

  return <ol className="show__slides show-edit__slides" ref={list}>
    {visible.map(part => {
      const { row } = part
      const open = part.head && isOpen(row.id)
      const chosen = row.cue && selection.has(row.id)
      return <li key={row.id} style={{ '--depth': Math.min(row.depth, 3) }} data-drop={drop?.id === row.id ? (drop.after ? 'after' : 'before') : undefined} data-chosen={chosen || undefined}>
        {part.head ? <button type="button" className="show-edit__toggle" aria-expanded={open} aria-label={`${open ? 'Close' : 'Open'} ${row.title || 'this part'}, ${part.count} slides`}
          onClick={() => onToggle(row.id, !open)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={open ? 'm6 9 6 6 6-6' : 'm9 6 6 6-6 6'} /></svg></button>
          : <span className="show-edit__toggle-space" aria-hidden="true" />}
        <button type="button" data-row-id={row.id} className={`show-edit__row${row.cue ? '' : ' show-edit__row--group'}`} aria-current={row.id === active} aria-pressed={chosen}
          onPointerDown={event => begin(event, part, false)}
          onClick={event => { if (Date.now() - dragged.current < 400) return; onPick(row, { shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey }) }}
          onContextMenu={event => { event.preventDefault(); onMenu(row, event.clientX, event.clientY) }}
          onKeyDown={event => onKeys(row, event)}>
          {row.cue && <span className="show__number">{row.number}</span>}
          <span className="show-edit__row-title">{row.title || row.kind}{row.cue?.translationAction && <small className="show-edit__cue">{row.cue.translationAction === 'start' ? '▶ Start translation' : '■ Stop translation'}</small>}</span>
          {part.head && !open && <small className="show-edit__count" aria-hidden="true">{part.count}</small>}
        </button>
        {row.cue && <span className="show-edit__grip" aria-hidden="true" onPointerDown={event => begin(event, part, true)}>
          <svg viewBox="0 0 24 24"><circle cx="9" cy="6" r="1.5" /><circle cx="15" cy="6" r="1.5" /><circle cx="9" cy="12" r="1.5" /><circle cx="15" cy="12" r="1.5" /><circle cx="9" cy="18" r="1.5" /><circle cx="15" cy="18" r="1.5" /></svg></span>}
      </li>
    })}
  </ol>
}

/** What can be done to a slide, as in the workspace's right-click menu. */
function SlideMenu({ core, project, rows, slides, screen, menu, onClose, onDuplicate, onMoveTo, onMoveToAsk, onCue, onRestore, onDelete }) {
  const { row, ids } = menu
  const chosen = slides.filter(slide => ids.includes(slide.id))
  const first = chosen[0]?.number || row.number || 1
  const last = slides.length - chosen.length + 1
  const cue = translationCue(core, rows, row)
  return <ContextMenu x={menu.x} y={menu.y} label="Slide actions" onClose={onClose}>
    <p className="show-menu__label">{chosen.length > 1 ? `${row.title || 'Slides'} · ${chosen.length} slides` : `Slide ${row.number}`}</p>
    <button type="button" role="menuitem" onClick={onDuplicate}>Duplicate</button>
    <button type="button" role="menuitem" disabled={first <= 1} onClick={() => onMoveTo(first - 1)}>Move up</button>
    <button type="button" role="menuitem" disabled={first >= last} onClick={() => onMoveTo(first + 1)}>Move down</button>
    <button type="button" role="menuitem" disabled={last <= 1} onClick={onMoveToAsk}>Move to…</button>
    <p className="show-menu__label">Translation</p>
    {cue.current === 'start' && <button type="button" role="menuitem" onClick={() => onCue('start')}>Translation settings…</button>}
    {!cue.current && <button type="button" role="menuitem" onClick={() => onCue(cue.next)}>{cue.next === 'start' ? 'Add “Start translation” cue…' : 'Add “Stop translation” cue'}</button>}
    {cue.current && <button type="button" role="menuitem" onClick={() => onCue(null)}>Remove translation cue</button>}
    {passageEdited(project, row, screen) && <>
      <p className="show-menu__label">Bible passage</p>
      <button type="button" role="menuitem" onClick={onRestore}>Restore the original words</button>
    </>}
    <button type="button" role="menuitem" className="show-menu__danger" onClick={onDelete}>Delete…</button>
  </ContextMenu>
}

/** Where translation starts, and how it shows: the workspace's translation cue settings. */
function TranslationCueSheet({ core, row, onSave, onClose }) {
  const [settings, setSettings] = useState(() => core.normalizeTranslationCueSettings(row.cue?.translationSettings))
  const update = value => setSettings(current => ({ ...current, ...value }))
  const band = core.translationCueReservation(settings, settings.captionChannel === 'both' ? 'english' : settings.captionChannel)
  useEffect(() => {
    const keys = event => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [onClose])
  return <form className="show__sheet show-edit__cue-sheet" role="dialog" aria-label={`Translation from slide ${row.number}`} onSubmit={event => { event.preventDefault(); onSave(settings) }}>
    <div className="show__sheet-head"><strong>Translation from slide {row.number}</strong></div>
    <p className="muted">The desktop app gets the sound ready on the slide before this one and translates from this slide until a “Stop translation” cue.</p>
    <label className="field"><span>Speaker’s language</span>
      <select value={settings.sourceLanguage} onChange={event => update({ sourceLanguage: event.target.value, targetLanguage: event.target.value === 'en' ? 'ru' : 'en', captionChannel: event.target.value === 'en' ? 'russian' : 'english' })}>
        <option value="en">English → Russian</option><option value="ru">Russian → English</option></select></label>
    <label className="editor__check"><input type="checkbox" checked={settings.speechEnabled} onChange={event => update({ speechEnabled: event.target.checked })} /> Translated audio for listeners on their phones</label>
    <label className="field"><span>Translation on the screen</span>
      <select value={settings.captionStyle} onChange={event => update({ captionStyle: event.target.value })}>
        <option value="hidden">Off</option><option value="ticker">A scrolling line at the bottom (12% of the screen)</option><option value="lower-third">Sentences appearing at the bottom (29% of the screen)</option></select></label>
    {band > 0 && <>
      <label className="field"><span>Show it on</span>
        <select value={settings.captionChannel} onChange={event => update({ captionChannel: event.target.value })}>
          <option value="english">The English screen</option><option value="russian">The Russian screen</option><option value="both">Both audience screens</option></select></label>
      <p className="muted">The slide keeps its full width above the translation; its words get smaller only if they need to. The stage-facing screen keeps its whole layout.</p>
    </>}
    <p className="muted">Choose the sound source (the mixer or this computer) in the desktop app before the service.</p>
    <div className="editor__actions"><button type="button" className="button" onClick={onClose}>Cancel</button><button type="submit" className="button button--primary">Save translation cue</button></div>
  </form>
}

/** Move to a slide number, as the workspace's Move To. */
function MoveSheet({ menu, total, onMove, onClose }) {
  const count = menu.ids.length
  const last = Math.max(1, total - count + 1)
  const [number, setNumber] = useState(String(Math.min(menu.row.number || 1, last)))
  const value = Number(number)
  const valid = Number.isInteger(value) && value >= 1 && value <= last
  useEffect(() => {
    const keys = event => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [onClose])
  return <form className="show__sheet" role="dialog" aria-label="Move to" onSubmit={event => { event.preventDefault(); if (valid) onMove(value) }}>
    <div className="show__sheet-head"><strong>Move {count > 1 ? `${count} slides` : `slide ${menu.row.number}`}</strong></div>
    <label className="field"><span>{count > 1 ? 'Starting at slide' : 'To slide'} (1–{last})</span>
      <input type="number" inputMode="numeric" min="1" max={last} autoFocus value={number} onChange={event => setNumber(event.target.value)} /></label>
    <div className="editor__actions"><button type="button" className="button" onClick={onClose}>Cancel</button><button type="submit" className="button button--primary" disabled={!valid}>Move</button></div>
  </form>
}

/** Adding after the chosen slide: a sermon slide, a song, a Bible passage, a picture or a blank. */
function AddSheet({ core, project, kind, setKind, selectedId, after, busyPicture, onAdded, onPicture, onError, onClose }) {
  const [busy, setBusy] = useState(false)
  // Verses inside the sermon: chosen from the Sermon cards, added without a reading's title or blank.
  const [verses, setVerses] = useState(false)
  const run = async work => {
    setBusy(true); onError('')
    try { await work() } catch (reason) { onError(failureText(reason)) } finally { setBusy(false) }
  }
  const add = key => run(async () => onAdded(addSlide(core, project, key, selectedId), ADDED_NOTE[key] ?? 'Type the words for each language on the slide.', key))
  // A page of its own, over the editor: Escape or Cancel goes back without adding anything.
  useEffect(() => {
    const keys = event => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [onClose])
  return <div className="show-add" role="dialog" aria-modal="true" aria-label="Add a slide">
    <header className="show__bar show-add__bar">
      <button type="button" className="button" onClick={onClose}>Cancel</button>
      <div className="show__title"><strong>Add a slide</strong>{after && <small>After {after}</small>}</div>
    </header>
    <div className="show-add__body">
      <div className="show-add__kinds" role="tablist" aria-label="Kind of slide">
        {CATEGORIES.map(([key, label, hint]) => <button key={key} type="button" role="tab" aria-selected={kind === key} className="show-add__kind" onClick={() => setKind(key)}>
          <KindMark kind={key} /><span className="show-add__kind-text"><span>{label}</span><small>{hint}</small></span></button>)}
      </div>
      <button type="button" className="show-add__blank" disabled={busy} onClick={() => add('blank')}>Blank slide</button>
      <div className="show-add__pane" role="tabpanel">
        {kind === 'sermon' && !verses && <ul className="show-add__cards">
          {SERMON_SLIDES.map(([key, label, hint]) => <li key={key}><button type="button" className="show-add__card" disabled={busy} aria-label={label} onClick={() => key === 'verses' ? setVerses(true) : add(key)}>
            <SlideSketch kind={key} /><strong>{label}</strong><span className="muted">{hint}</span></button></li>)}
        </ul>}
        {kind === 'sermon' && verses && <div className="stack">
          <button type="button" className="button show-add__back" onClick={() => setVerses(false)}>‹ Sermon slides</button>
          <h2 className="show-add__heading">Bible passage in the sermon</h2>
          <PassagePicker busy={busy} sermon onAdd={choice => run(async () => onAdded(await addPassage(core, project, { ...choice, selectedId }), ''))} />
        </div>}
        {kind === 'song' && <SongPicker busy={busy} onPick={syncId => run(async () => {
          const made = await addSong(core, project, syncId, selectedId)
          onAdded(made, made.unaligned ? 'Added. One translation doesn’t follow the same verses, so its screen shows the main language for now.' : '')
        })} />}
        {kind === 'other' && <div className="show-add__picture">
          <SlideSketch kind="other" />
          <p>Text, pictures and shapes (a brace, a circle) placed anywhere on the slide, each language on its own.</p>
          <button type="button" className="button button--primary" disabled={busy} onClick={() => add('other')}>Add a free-form slide</button>
        </div>}
        {kind === 'passage' && <PassagePicker busy={busy} onAdd={choice => run(async () => onAdded(await addPassage(core, project, { ...choice, selectedId }), ''))} />}
        {kind === 'picture' && <div className="show-add__picture">
          <SlideSketch kind="picture" />
          <p>A picture that fills the screen, on every language’s screen. PNG, JPEG or WebP.</p>
          <button type="button" className="button button--primary" disabled={busyPicture} onClick={onPicture}>{busyPicture ? 'Uploading…' : 'Choose a picture'}</button>
          <p className="muted">To place pictures with words or shapes, add a free-form slide under Sermon.</p>
        </div>}
      </div>
    </div>
  </div>
}

/** A small line mark for each kind of slide. */
function KindMark({ kind }) {
  const path = { sermon: 'M5 5h14M5 10h10M5 15h14M5 20h8', song: 'M9 18V6l10-2v12M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm10-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
    passage: 'M4 5c3-1 6-1 8 1 2-2 5-2 8-1v14c-3-1-6-1-8 1-2-2-5-2-8-1V5Zm8 1v14', picture: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01',
    other: 'M4 4h7v7H4zM17.5 4a3.5 3.5 0 1 1 0 7 3.5 3.5 0 1 1 0-7ZM7.5 14 11 20H4ZM14 14h6v6h-6z' }[kind]
  return <svg className="show-add__mark" viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg>
}

/** What each kind of slide looks like, drawn small (sample words, not the service’s). */
function SlideSketch({ kind }) {
  return <div className={`show-add__sketch show-add__sketch--${kind}`} aria-hidden="true"><div className="show-add__slide">
    {kind === 'title' && <><b>Walk in the light</b><span>1 John 1:5–7</span></>}
    {kind === 'point' && <><b>From darkness to light</b><span>I. Walk in the light</span><span className="show-add__indent">A. Know the truth</span></>}
    {kind === 'quote' && <><b>I. Walk in the light</b><span>“The truth will set you free.”</span><span className="show-add__source">John 8:32</span></>}
    {kind === 'verses' && <><b>I. Walk in the light</b><span><sup>5</sup>God is light, and in Him there is no darkness at all.</span><span className="show-add__source">1 John 1:5</span></>}
    {kind === 'other' && <><span className="show-add__free">Your text</span>
      <svg viewBox="0 0 160 90" preserveAspectRatio="none"><path d="M112 24c10 0 10 4 10 14v4c0 4 6 6 12 6-6 0-12 2-12 6v4c0 10 0 14-10 14" /><circle cx="140" cy="62" r="12" /></svg></>}
    {kind === 'picture' && <svg viewBox="0 0 160 90"><path d="M0 70 45 38l30 22 25-16 60 34v12H0Z" /><circle cx="118" cy="24" r="9" /></svg>}
  </div></div>
}

function SongPicker({ busy, onPick }) {
  const [songs, setSongs] = useState(null)
  const [search, setSearch] = useState('')
  useEffect(() => { churchApi('community/service-documents/library/songs').then(result => setSongs(result.items), () => setSongs([])) }, [])
  const words = search.trim().toLowerCase()
  const shown = (songs || []).filter(song => !words || `${song.title} ${song.russianTitle || ''}`.toLowerCase().includes(words)).slice(0, 40)
  return <>
    <label className="field"><span className="sr-only">Find a song</span><input type="search" autoFocus placeholder="Find a song" value={search} onChange={event => setSearch(event.target.value)} /></label>
    {songs === null ? <p className="muted">Loading the song library…</p> : <ul className="show-edit__songs">
      {shown.map(song => <li key={song.syncId}><button type="button" disabled={busy} onClick={() => onPick(song.syncId)}>
        <strong>{song.title}</strong>{song.russianTitle && song.russianTitle !== song.title && <span className="muted">{song.russianTitle}</span>}</button></li>)}
      {!shown.length && <li className="muted">{songs.length ? 'No song matches.' : 'The song library is empty.'}</li>}
    </ul>}
  </>
}

function PassagePicker({ busy, onAdd, sermon: inSermon = false }) {
  const [catalog, setCatalog] = useState(null)
  const [reference, setReference] = useState('')
  const [english, setEnglish] = useState('')
  const [russian, setRussian] = useState('')
  const [sermon, setSermon] = useState(inSermon)
  useEffect(() => {
    churchApi('community/service-documents/library/bible-passage').then(result => {
      setCatalog(result)
      const first = language => result.translations.find(edition => edition.language === language)?.id || result.translations[0]?.id || ''
      setEnglish(value => value || first('en')); setRussian(value => value || first('ru'))
    }, () => setCatalog({ translations: [], books: [] }))
  }, [])
  if (!catalog) return <p className="muted">Loading the Bible list…</p>
  const editions = language => catalog.translations.filter(edition => !edition.language || edition.language === language)
  return <form className="stack" onSubmit={event => { event.preventDefault(); onAdd({ reference, catalog, english, russian, sermon }) }}>
    <label className="field"><span>Passage</span><input autoFocus value={reference} placeholder="John 3:16-18" onChange={event => setReference(event.target.value)} /></label>
    <div className="editor__row">
      <label className="field"><span>English</span><select value={english} onChange={event => setEnglish(event.target.value)}>
        {editions('en').map(edition => <option key={edition.id} value={edition.id}>{edition.name || edition.id}</option>)}</select></label>
      <label className="field"><span>Русский</span><select value={russian} onChange={event => setRussian(event.target.value)}>
        {editions('ru').map(edition => <option key={edition.id} value={edition.id}>{edition.name || edition.id}</option>)}</select></label>
    </div>
    {!inSermon && <label className="editor__check"><input type="checkbox" checked={sermon} onChange={event => setSermon(event.target.checked)} /> Part of the sermon (no reading title or blank after it)</label>}
    <button type="submit" className="button button--primary" disabled={busy || !reference.trim()}>{busy ? 'Adding…' : inSermon ? 'Add to the sermon' : 'Add passage'}</button>
  </form>
}
