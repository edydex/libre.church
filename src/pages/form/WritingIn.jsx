import { FORM_LANGUAGES } from '../../../vendor/calendar-ui/formEditing.js'
import { publicText } from '../../../vendor/calendar-ui/registrationText.js'

/** Which language the text boxes write: the form's own, or a translation for people who switch the form. */
export default function WritingIn({ form, language, setLanguage }) {
  return <div className="form-writing">
    <div className="segments segments--small" role="radiogroup" aria-label="Language of the form’s text">
      {FORM_LANGUAGES.map(code => <button key={code} type="button" role="radio" aria-checked={language === code} className={`segments__item${language === code ? ' segments__item--on' : ''}`}
        onClick={() => setLanguage(code)}>{publicText(code).languageName}</button>)}
    </div>
    {language !== form.language && <p className="muted editor__hint">People who choose {publicText(language).languageName} on the form see this text. Where a box is empty, they see the {publicText(form.language).languageName} text.</p>}
  </div>
}
