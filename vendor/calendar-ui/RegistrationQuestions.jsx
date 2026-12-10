'use client'
// One sign-up question as a form field, shared by the public sign-up form (website and app) and the
// organizer's "add / edit a sign-up" form. No stylesheet here, so the workspace can use it too.

/** `name` keeps radio groups apart when the same question repeats for each person. */
export function QuestionInput({ question, value, onChange, error, name = question.id }) {
  const label = <>{question.label}{question.required && question.type !== 'checkbox' ? ' *' : ''}</>
  const help = question.help ? <small>{question.help}</small> : null
  const problem = error ? <span className="church-signup__field-error" role="alert">{error}</span> : null
  if (question.type === 'checkbox') return <label className="church-signup__check">
    <input type="checkbox" required={question.required} checked={value === true} onChange={event => onChange(event.target.checked)} />
    <span>{question.label}{help}</span>{problem}</label>
  if (question.type === 'choice') return <fieldset><legend>{label}</legend>{help}
    {question.options.map(option => <label key={option} className="church-signup__check">
      <input type="radio" name={name} value={option} required={question.required} checked={value === option} onChange={() => onChange(option)} /><span>{option}</span></label>)}
    {problem}</fieldset>
  if (question.type === 'choices') {
    const selected = Array.isArray(value) ? value : []
    return <fieldset><legend>{label}</legend>{help}
      {question.options.map(option => <label key={option} className="church-signup__check">
        <input type="checkbox" value={option} checked={selected.includes(option)}
          onChange={event => onChange(event.target.checked ? [...selected, option] : selected.filter(item => item !== option))} /><span>{option}</span></label>)}
      {problem}</fieldset>
  }
  if (question.type === 'paragraph') return <label>{label}{help}
    <textarea rows={4} required={question.required} maxLength={4000} value={typeof value === 'string' ? value : ''} onChange={event => onChange(event.target.value)} />{problem}</label>
  return <label>{label}{help}
    <input type={question.type === 'number' ? 'number' : 'text'} required={question.required} maxLength={500}
      value={typeof value === 'string' || typeof value === 'number' ? String(value) : ''} onChange={event => onChange(event.target.value)} />{problem}</label>
}

/** Keep one answers object per person as the number of people changes (answers already typed stay). */
export function resizePeople(people, count) {
  return Array.from({ length: Math.max(1, count) }, (_, index) => people[index] || {})
}
