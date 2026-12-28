import { useCallback, useEffect, useRef, useState } from 'react'

// The sign-up form being changed, until it is saved: undo and redo, and a copy for this browser tab, so
// opening another page and coming back does not lose what was typed.

const KEY = id => `libre-church:form-draft:${id}`
const text = form => JSON.stringify(form ?? null)
const read = id => { try { return JSON.parse(sessionStorage.getItem(KEY(id)) || 'null') } catch { return null } }
const write = (id, value) => { try { value ? sessionStorage.setItem(KEY(id), JSON.stringify(value)) : sessionStorage.removeItem(KEY(id)) } catch { /* storage off */ } }

/** Typing in one box within a moment is one step back. */
const ONE_STEP = 1200

/** The unsaved copy for this event, if it was made from the form as it is now. */
export const keptDraft = (id, saved) => { const kept = read(id); return kept && kept.base === text(saved) && kept.form ? kept.form : null }

export function useFormDraft(id) {
  const [state, setState] = useState({ form: null, saved: null, past: [], future: [] })
  const last = useRef({ key: '', at: 0 })
  const dirty = text(state.form) !== text(state.saved)
  useEffect(() => { if (state.form) write(id, dirty ? { base: text(state.saved), form: state.form } : null) }, [id, state.form, state.saved, dirty])
  /** The form as the church has it. */
  const start = useCallback(saved => { last.current = { key: '', at: 0 }; setState({ form: keptDraft(id, saved) ?? saved, saved, past: [], future: [] }) }, [id])
  const change = useCallback((form, key = '') => {
    const now = Date.now(), same = Boolean(key) && key === last.current.key && now - last.current.at < ONE_STEP
    last.current = { key, at: now }
    setState(current => form === current.form ? current : { ...current, form, past: same ? current.past : [...current.past.slice(-199), current.form], future: [] })
  }, [])
  const step = (from, to) => setState(current => {
    if (!current[from].length) return current
    last.current = { key: '', at: 0 }
    return { ...current, form: current[from].at(-1), [from]: current[from].slice(0, -1), [to]: [...current[to], current.form] }
  })
  return { form: state.form, dirty, start, change, discard: () => { write(id, null); setState(current => ({ form: current.saved, saved: current.saved, past: [], future: [] })) },
    undo: state.past.length ? () => step('past', 'future') : null, redo: state.future.length ? () => step('future', 'past') : null }
}
