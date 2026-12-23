import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { churchApi } from '../lib/church.js'
import { isNativeApp } from '../lib/native.js'
import { failureText, showToast } from '../lib/toast.js'
import { STATUS_NAMES, clipboardText, conditionKind, csvText, exportFields, exportFileName, exportRows, hasPeople, newCondition, saveTextFile, startingColumns } from '../lib/signupExport.js'

// A list to take away from an event's sign-ups: which people, which columns, and what it will look
// like before it is saved. Like the sign-ups themselves, nothing here is kept on the device.

const GROUPS = [['person', 'About each person'], ['answer', 'About the whole sign-up'], ['signup', 'Contact, status and payment']]
const PREVIEW_ROWS = 8
const counted = (count, by) => by === 'person' ? `${count} ${count === 1 ? 'person' : 'people'}` : `${count} ${count === 1 ? 'sign-up' : 'sign-ups'}`
const toggled = (list, item) => list.includes(item) ? list.filter(other => other !== item) : [...list, item]
const grouped = fields => GROUPS.map(([key, label]) => ({ key, label, fields: fields.filter(field => field.group === key) })).filter(group => group.fields.length)

function Condition({ condition, field, signups, fields, by, statuses, onChange, onRemove }) {
  // Each answer says how many rows it would leave on its own, so the numbers agree with the preview.
  const choices = useMemo(() => (conditionKind(field, signups).choices ?? []).map(choice => ({ ...choice,
    count: exportRows(signups, fields, { by, statuses, conditions: [{ field: field.id, kind: 'choice', values: [choice.value] }] }).rows.length })), [field, fields, signups, by, statuses])
  const set = patch => onChange({ ...condition, ...patch })
  return <li className="export__condition" role="group" aria-label={field.label}>
    <div className="export__condition-head"><strong>{field.label}</strong>
      <button type="button" className="export__link" aria-label={`Remove the condition “${field.label}”`} onClick={onRemove}>Remove</button></div>
    {condition.kind === 'choice' && <div className="export__checks">
      {choices.map(choice => <label key={choice.value} className="editor__check"><input type="checkbox" checked={condition.values.includes(choice.value)}
        onChange={() => set({ values: toggled(condition.values, choice.value) })} /><span>{choice.label} <span className="muted">({choice.count})</span></span></label>)}
    </div>}
    {condition.kind === 'number' && <div className="export__range">
      <label className="field"><span>From</span><input type="number" inputMode="numeric" min="0" value={condition.from} onChange={event => set({ from: event.target.value })} /></label>
      <label className="field"><span>To</span><input type="number" inputMode="numeric" min="0" value={condition.to} onChange={event => set({ to: event.target.value })} /></label>
    </div>}
    {condition.kind === 'text' && <div className="export__range">
      <label className="field"><span className="sr-only">How to match</span><select value={condition.match} onChange={event => set({ match: event.target.value })}>
        <option value="contains">contains</option><option value="answered">has an answer</option><option value="blank">has no answer</option>
      </select></label>
      {condition.match === 'contains' && <label className="field"><span className="sr-only">Words to look for</span>
        <input value={condition.text} placeholder="Words to look for" onChange={event => set({ text: event.target.value })} /></label>}
    </div>}
  </li>
}

export function ExportBuilder({ data }) {
  const { signups, currency, event } = data
  const people = useMemo(() => hasPeople(signups), [signups])
  const [by, setBy] = useState(people ? 'person' : 'signup')
  const fields = useMemo(() => exportFields(signups, { by, currency }), [signups, by, currency])
  const [columns, setColumns] = useState(() => startingColumns(fields, by))
  const [statuses, setStatuses] = useState(['confirmed'])
  const [conditions, setConditions] = useState([])
  const listing = useMemo(() => exportRows(signups, fields, { by, statuses, conditions, columns }), [signups, fields, by, statuses, conditions, columns])
  const native = isNativeApp()

  const listBy = next => {
    setBy(next)
    setColumns(startingColumns(exportFields(signups, { by: next, currency }), next))
  }
  const statusCount = status => signups.filter(row => row.status === status).reduce((sum, row) => sum + (by === 'person' ? Math.max(1, row.partySize) : 1), 0)
  const used = Object.keys(STATUS_NAMES).filter(status => signups.some(row => row.status === status))
  const ready = listing.header.length > 0 && listing.rows.length > 0
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(clipboardText(listing))
      showToast(`Copied ${counted(listing.rows.length, by)}. Paste into a spreadsheet or a message.`)
    } catch { showToast('This browser did not allow copying.') }
  }

  return <div className="export stack">
    {people && <fieldset className="editor__group"><legend>One row for each</legend>
      <div className="segments segments--small" role="group" aria-label="One row for each">
        {[['person', 'Person'], ['signup', 'Sign-up']].map(([key, label]) => <button key={key} type="button" aria-pressed={by === key}
          className={`segments__item${by === key ? ' segments__item--on' : ''}`} onClick={() => listBy(key)}>{label}</button>)}
      </div>
    </fieldset>}

    <fieldset className="editor__group"><legend>Who to include</legend>
      <div className="export__checks">
        {used.map(status => <label key={status} className="editor__check"><input type="checkbox" checked={statuses.includes(status)} onChange={() => setStatuses(toggled(statuses, status))} />
          <span>{STATUS_NAMES[status]} <span className="muted">({statusCount(status)})</span></span></label>)}
      </div>
      {conditions.length > 0 && <ul className="export__conditions">
        {conditions.map((condition, index) => <Condition key={condition.key} condition={condition} field={fields.find(field => field.id === condition.field)}
          signups={signups} fields={fields} by={by} statuses={statuses}
          onChange={next => setConditions(conditions.map((item, at) => at === index ? next : item))}
          onRemove={() => setConditions(conditions.filter((_, at) => at !== index))} />)}
      </ul>}
      {conditions.length > 1 && <p className="muted editor__hint">Only those who match every condition are listed.</p>}
      <label className="field"><span className="sr-only">Add a condition</span>
        <select value="" onChange={change => {
          const field = fields.find(item => item.id === change.target.value)
          if (field) setConditions([...conditions, { key: Date.now() + Math.random(), ...newCondition(field, signups) }])
        }}>
          <option value="">{conditions.length ? 'Add another condition…' : 'Only those who… (choose a question)'}</option>
          {grouped(fields.filter(field => field.id !== 'status')).map(group => <optgroup key={group.key} label={group.label}>
            {group.fields.map(field => <option key={field.id} value={field.id}>{field.label}</option>)}
          </optgroup>)}
        </select></label>
    </fieldset>

    <fieldset className="editor__group"><legend>Columns</legend>
      <div className="export__all">
        <button type="button" className="export__link" onClick={() => setColumns(fields.map(field => field.id))}>Choose all</button>
        <button type="button" className="export__link" onClick={() => setColumns([])}>Clear</button>
      </div>
      {grouped(fields).map(group => <div key={group.key} role="group" aria-label={group.label}>
        <p className="muted export__group">{group.label}</p>
        <div className="export__checks">
          {group.fields.map(field => <label key={field.id} className="editor__check"><input type="checkbox" checked={columns.includes(field.id)}
            onChange={() => setColumns(toggled(columns, field.id))} /><span>{field.label}</span></label>)}
        </div>
      </div>)}
    </fieldset>

    <section className="editor__group" aria-label="Preview">
      <h2 className="export__preview-title">Preview <span className="muted" role="status">{counted(listing.rows.length, by)}</span></h2>
      {ready ? <div className="export__table" tabIndex={0} role="region" aria-label="First rows">
        <table><thead><tr>{listing.header.map((label, index) => <th key={index} scope="col">{label}</th>)}</tr></thead>
          <tbody>{listing.rows.slice(0, PREVIEW_ROWS).map((row, index) => <tr key={index}>{row.map((value, at) => <td key={at}>{value}</td>)}</tr>)}</tbody></table>
      </div> : <p className="muted">{listing.header.length ? 'No one matches.' : 'Choose at least one column.'}</p>}
      {ready && listing.rows.length > PREVIEW_ROWS && <p className="muted editor__hint">And {listing.rows.length - PREVIEW_ROWS} more.</p>}
      <div className="editor__actions">
        {!native && <button type="button" className="button button--primary" disabled={!ready} onClick={() => saveTextFile(csvText(listing), exportFileName(event.title))}>Download spreadsheet</button>}
        <button type="button" className={`button${native ? ' button--primary' : ''}`} disabled={!ready} onClick={copy}>Copy</button>
      </div>
      <p className="muted editor__hint">{native ? 'Copy pastes into a spreadsheet or a message. To download a file, open libre.church in a browser.' : 'The file opens in Excel, Google Sheets and Numbers.'}</p>
    </section>
  </div>
}

export default function SignupsExportPage() {
  const { id } = useParams()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    churchApi(`community/manage/events/${encodeURIComponent(id)}/registrations`).then(result => live && setData(result), reason => live && setError(failureText(reason)))
    return () => { live = false }
  }, [id])
  return <section className="stack">
    <Link to={`/events/${encodeURIComponent(id)}/sign-ups`}>← Back to the sign-ups</Link>
    {error ? <p className="error" role="alert">{error}</p> : !data ? <p className="muted">Loading…</p> : <>
      <div><h1 className="signups__title">Export sign-ups</h1><p className="muted signups__summary">{data.event.title}</p></div>
      {data.signups.length ? <ExportBuilder data={data} /> : <p className="muted">No one has signed up yet.</p>}
    </>}
  </section>
}
