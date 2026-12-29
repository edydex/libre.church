import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { churchApi } from '../lib/church.js'
import { useOnPull } from '../lib/cache.js'
import { afterChanges, useOptimistic } from '../lib/optimistic.js'
import { suggestTeams, teamTakes } from '../lib/teams.js'
import { failureText } from '../lib/toast.js'
import RowMenu from '../show/RowMenu.jsx'
import EventPeopleNav, { EVERY_PAGE } from './EventPeopleNav.jsx'

// An event's teams, for its organizers: who is in each, who could not be placed and why, moving
// someone by hand, and setting the teams up (whom each takes, its leaders, and what leaders see).

const people = count => `${count} ${count === 1 ? 'person' : 'people'}`
const PHONE = '@phone', EMAIL = '@email'

function Move({ person, team, teams, onMove }) {
  return <select className="team__move" aria-label={`${person.name}’s team`} value={team ?? ''}
    onChange={event => onMove(person, event.target.value === 'auto' || event.target.value === 'none' ? event.target.value : Number(event.target.value))}>
    {team === null && <option value="">Choose a team…</option>}
    {teams.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    {team !== null && <option value="none">No team</option>}
    {(person.byHand || person.reason === 'Left out by hand') && <option value="auto">Place automatically</option>}
  </select>
}

const Person = ({ person, note, ...move }) => <li className="team__person">
  <span><span className="team__name">{person.name}{person.age !== null && `, ${person.age}`}</span>
    <small className="muted">{[note, person.signedUpBy !== person.name && `Signed up by ${person.signedUpBy}`, person.friend && `Asked to be with ${person.friend}`].filter(Boolean).join(' · ')}</small></span>
  <Move person={person} {...move} />
</li>

const same = (a, b) => a.registration === b.registration && a.person === b.person
/** How the teams look once this person is moved. Where “Place automatically” puts them only the church knows. */
export function moved(data, person, team) {
  if (team === 'auto') {
    const say = item => same(item, person) ? { ...item, placing: true } : item
    return { ...data, waiting: data.waiting.map(say), teams: data.teams.map(item => ({ ...item, members: item.members.map(say) })) }
  }
  const { reason: _reason, placing: _placing, ...rest } = person
  return { ...data, waiting: [...data.waiting.filter(item => !same(item, person)), ...(team === 'none' ? [{ ...rest, reason: 'Left out by hand' }] : [])],
    teams: data.teams.map(item => ({ ...item, members: [...item.members.filter(member => !same(member, person)), ...(item.id === team ? [{ ...rest, byHand: true }] : [])] })) }
}

function Teams({ data, id, optimistic, onEdit }) {
  const [placing, setPlacing] = useState(false)
  const base = `community/manage/events/${encodeURIComponent(id)}/teams`
  // A move shows at once. Every answer holds all the teams, so moves are sent one after another.
  const move = (person, team) => void optimistic(value => moved(value, person, team), signal => churchApi(`${base}/place`, { method: 'POST', signal,
    body: { registration: person.registration, person: person.person, team } }), { lane: 'teams', failed: `Moving ${person.name} didn’t go through` })
  const again = async () => {
    setPlacing(true)
    await optimistic(null, signal => churchApi(`${base}/again`, { method: 'POST', body: {}, signal }), { lane: 'teams', failed: 'Placing everyone again didn’t go through', wait: 15_000 })
    setPlacing(false)
  }
  const placed = data.coming - data.waiting.length
  return <>
    <div className="signups__top">
      <p className="muted signups__summary">{people(placed)} in {data.teams.length} {data.teams.length === 1 ? 'team' : 'teams'}
        {data.waiting.length > 0 && ` · ${data.waiting.length} not in a team`}{placing && <span role="status"> · Placing everyone again…</span>}</p>
      <div className="signup__actions teams__actions">
        {data.canSetUp && <button type="button" className="button" onClick={onEdit}>Edit teams</button>}
        <RowMenu label="More" below={70}>
          <button type="button" role="menuitem" disabled={placing} onClick={() => window.confirm('Place everyone again? People you moved by hand stay where they are.') && void again()}>Place everyone again</button>
        </RowMenu>
      </div>
    </div>
    {data.waiting.length > 0 && <section className="team">
      <h2>Not in a team</h2>
      <ul className="team__people">{data.waiting.map(person => <Person key={`${person.registration}:${person.person}`} person={person} note={person.placing ? 'Placing…' : person.reason}
        team={null} teams={data.teams} onMove={move} />)}</ul>
    </section>}
    {data.teams.map(team => <section key={team.id} className="team">
      <div className="team__head">
        <h2>{team.name} <span className="muted">{team.size ? `${team.members.length} of ${team.size}` : team.members.length}</span></h2>
        <Link to={`/events/${encodeURIComponent(id)}/my-team?team=${team.id}`}>What leaders see</Link>
      </div>
      <p className="muted team__about">{teamTakes(team)} · {team.leaders.length ? `Led by ${team.leaders.map(person => person.name).join(', ')}` : 'No leader yet'}
        {data.canSetUp && <> · <Link to={`/events/${encodeURIComponent(id)}/leaders`}>{team.leaders.length ? 'Change' : 'Choose a leader'}</Link></>}</p>
      {team.members.length > 0 ? <ul className="team__people">{team.members.map(person => <Person key={`${person.registration}:${person.person}`} person={person}
        note={person.placing ? 'Placing…' : person.byHand ? 'Placed by hand' : ''} team={team.id} teams={data.teams} onMove={move} />)}</ul> : <p className="muted">No one yet.</p>}
    </section>)}
  </>
}

const number = value => value === '' || value === null ? null : Number(value)

/** A first set of teams from ages, so nobody types eight of them. */
function MakeTeams({ genders, ages, onMake }) {
  const [form, setForm] = useState({ from: ages.length ? Math.min(...ages) : 6, to: ages.length ? Math.max(...ages) : 12, years: 3, size: '', separate: genders.length > 1 })
  const field = (key, label, props) => <label className="field"><span>{label}</span>
    <input type="number" inputMode="numeric" value={form[key]} onChange={event => setForm({ ...form, [key]: event.target.value })} {...props} /></label>
  const from = Number(form.from), to = Number(form.to), years = Number(form.years)
  const ready = form.from !== '' && form.to !== '' && from >= 0 && to >= from && to <= 120 && years >= 1
  return <fieldset className="editor__group">
    <legend>Make teams by age</legend>
    <div className="editor__row teams__numbers">
      {field('from', 'Youngest', { min: 0, max: 120 })}{field('to', 'Oldest', { min: 0, max: 120 })}
      {field('years', 'Years in a team', { min: 1, max: 100 })}{field('size', 'Most in a team', { min: 1, max: 500, placeholder: 'No limit' })}
    </div>
    {genders.length > 1 && <label className="editor__check"><input type="checkbox" checked={form.separate} onChange={event => setForm({ ...form, separate: event.target.checked })} /> Separate teams for {genders.join(' and ')}</label>}
    <div><button type="button" className="button" disabled={!ready} onClick={() => onMake(suggestTeams({ from, to, years, genders: form.separate ? genders : [], size: number(form.size) }))}>Make teams</button></div>
  </fieldset>
}

function TeamFields({ team, genders, listed, onChange, onRemove }) {
  const set = patch => onChange({ ...team, ...patch })
  const leaders = team.leaders.map(id => listed.find(person => person.id === id) ?? { id, name: 'Someone no longer listed' })
  const others = listed.filter(person => !team.leaders.includes(person.id))
  return <fieldset className="editor__group" aria-label={team.name || 'New team'}>
    <label className="field"><span>Team name</span><input value={team.name} maxLength={80} required onChange={event => set({ name: event.target.value })} /></label>
    <div className="editor__row teams__numbers">
      {genders.length > 0 && <label className="field"><span>Takes</span><select value={team.gender ?? ''} onChange={event => set({ gender: event.target.value || null })}>
        <option value="">Everyone</option>{genders.map(gender => <option key={gender} value={gender}>{gender}</option>)}</select></label>}
      {[['ageFrom', 'From age', 'Any'], ['ageTo', 'To age', 'Any'], ['size', 'Most people', 'No limit']].map(([key, label, placeholder]) => <label key={key} className="field"><span>{label}</span>
        <input type="number" inputMode="numeric" min={key === 'size' ? 1 : 0} placeholder={placeholder} value={team[key] ?? ''} onChange={event => set({ [key]: event.target.value })} /></label>)}
    </div>
    <div className="teams__leaders">
      {leaders.map(person => <button key={person.id} type="button" className="button editor__remove" aria-label={`Remove ${person.name} as leader`}
        onClick={() => set({ leaders: team.leaders.filter(id => id !== person.id) })}>{person.name} <span aria-hidden="true">×</span></button>)}
      <label><span className="sr-only">Add a leader to {team.name}</span>
        <select value="" onChange={event => event.target.value && set({ leaders: [...team.leaders, Number(event.target.value)] })}>
          <option value="">Add a leader…</option>{others.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
        </select></label>
      <button type="button" className="button editor__remove teams__remove" onClick={onRemove}>Remove team</button>
    </div>
  </fieldset>
}

const questionFields = [['genderQuestion', 'Gender', ['choice']], ['ageQuestion', 'Age', ['number']], ['nameQuestion', 'Name', ['text']], ['friendQuestion', 'Friend to be with', ['text']], ['pickupQuestion', 'Who may pick up', ['text', 'paragraph', 'choice', 'choices']]]

function SetUp({ data, id, onSaved, onCancel }) {
  const [settings, setSettings] = useState(data.settings)
  const [teams, setTeams] = useState(() => data.teams.map(({ members: _members, leaders, ...team }) => ({ ...team, leaders: leaders.map(person => Number(person.id)) })))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const listed = data.people.map(person => ({ ...person, id: Number(person.id) }))
  const genders = data.questions.find(question => question.id === settings.genderQuestion)?.options ?? []
  const basics = new Set(questionFields.map(([key]) => settings[key]).filter(Boolean))
  const sees = key => <input type="checkbox" checked={settings.leadersSee.includes(key)}
    onChange={event => setSettings({ ...settings, leadersSee: event.target.checked ? [...settings.leadersSee, key] : settings.leadersSee.filter(item => item !== key) })} />
  const save = async event => {
    event.preventDefault()
    if (data.teams.some(team => team.members.length && !teams.some(item => item.id === team.id))
      && !window.confirm('Some teams you removed have people in them. They will be placed in the other teams. Save?')) return
    setSaving(true); setError('')
    try {
      onSaved(await churchApi(`community/manage/events/${encodeURIComponent(id)}/teams`, { method: 'PUT', body: { settings, teams } }))
    } catch (reason) { setError(failureText(reason)); setSaving(false) }
  }
  return <form className="stack editor" onSubmit={save}>
    {teams.length === 0 && <MakeTeams genders={genders} ages={data.ages} onMake={setTeams} />}
    {teams.map((team, index) => <TeamFields key={team.id ?? `new-${index}`} team={team} genders={genders} listed={listed}
      onChange={next => setTeams(teams.map((item, at) => at === index ? next : item))} onRemove={() => setTeams(teams.filter((_, at) => at !== index))} />)}
    <div><button type="button" className="button" onClick={() => setTeams([...teams, { id: null, name: '', gender: null, ageFrom: null, ageTo: null, size: null, leaders: [] }])}>Add a team</button></div>

    <fieldset className="editor__group">
      <legend>What team leaders see</legend>
      <p className="muted editor__hint">Leaders see only the people in their own team: always their name, age, gender and who may pick them up, and what you check here. The sign-up form tells parents the same.</p>
      <div className="export__checks">
        <label className="editor__check">{sees(PHONE)} Parent’s phone</label>
        <label className="editor__check">{sees(EMAIL)} Parent’s email</label>
        {data.questions.filter(question => !basics.has(question.id)).map(question => <label key={question.id} className="editor__check">{sees(question.id)} {question.label}</label>)}
      </div>
    </fieldset>

    <fieldset className="editor__group">
      <legend>How people are placed</legend>
      <label className="editor__check"><input type="checkbox" checked={settings.siblingsTogether} onChange={event => setSettings({ ...settings, siblingsTogether: event.target.checked })} /> Keep brothers and sisters together when they fit the same team</label>
      <details>
        <summary>Questions used</summary>
        <div className="editor__row teams__questions">
          {questionFields.map(([key, label, types]) => <label key={key} className="field"><span>{label}</span>
            <select value={settings[key] ?? ''} onChange={event => setSettings({ ...settings, [key]: event.target.value || null })}>
              <option value="">Not asked</option>
              {data.questions.filter(question => types.includes(question.type)).map(question => <option key={question.id} value={question.id}>{question.label}</option>)}
            </select></label>)}
        </div>
      </details>
    </fieldset>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="editor__actions">
      <button type="submit" className="button button--primary" disabled={saving}>{saving ? 'Saving…' : 'Save teams'}</button>
      <button type="button" className="button" disabled={saving} onClick={onCancel}>Cancel</button>
    </div>
  </form>
}

export default function TeamsPage() {
  const { id } = useParams()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(false)
  const load = () => afterChanges(() => churchApi(`community/manage/events/${encodeURIComponent(id)}/teams`))
  const optimistic = useOptimistic({ data, keep: setData, reload: () => load().then(value => optimistic.arrived(value), () => {}) })
  useEffect(() => {
    let live = true
    load().then(result => live && setData(result), reason => live && setError(failureText(reason)))
    return () => { live = false }
  }, [id])
  // Not while the teams are being set up: that would change the form under someone's hands.
  useOnPull(() => editing ? Promise.resolve(data) : load(), { setData: optimistic.arrived, setError })
  const back = <Link to={`/events/${id}`}>← Back to the event</Link>
  if (error) return <section className="stack">{back}<p className="error" role="alert">{error}</p></section>
  if (!data) return <section className="stack">{back}<p className="muted">Loading…</p></section>
  return <section className="stack">
    {back}
    <h1 className="signups__title">{data.event.title}</h1>
    <EventPeopleNav id={id} pages={data.pages ?? EVERY_PAGE.organizer} />
    {editing ? <SetUp data={data} id={id} onCancel={() => setEditing(false)} onSaved={result => { setData(result); setEditing(false); window.scrollTo(0, 0) }} />
      : data.teams.length ? <Teams data={data} id={id} optimistic={optimistic} onEdit={() => { setEditing(true); window.scrollTo(0, 0) }} />
        : <>
          <p>{data.takesSignups ? 'No teams yet. Make them by age and gender, and everyone who signs up is placed in one by itself.' : 'This event has no sign-up form yet, so there is no one to place in teams.'}</p>
          {data.canSetUp && data.takesSignups && <div><button type="button" className="button button--primary" onClick={() => setEditing(true)}>Set up teams</button></div>}
        </>}
  </section>
}
