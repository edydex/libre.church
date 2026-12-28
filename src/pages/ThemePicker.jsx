import { currentChurch } from '../lib/church.js'

// The page theme: the picture the whole event page sits on. The church's website serves the pictures.

export const THEMES = [['night', 'Night lights'], ['autumn', 'Autumn'], ['spring', 'Spring'], ['summer', 'Summer'], ['winter', 'Winter'], ['sunny', 'Sunny day']]
export const themeImage = theme => theme ? `${currentChurch()?.origin ?? ''}/covers/${theme}.svg` : null

export default function ThemePicker({ value, onChange }) {
  return <div className="themes" role="radiogroup" aria-label="Page theme">
    {[[null, 'None'], ...THEMES].map(([theme, name]) => <label key={name} className="themes__item">
      <input type="radio" name="page-theme" checked={(value || null) === theme} onChange={() => onChange(theme)} />
      <span className="themes__picture" style={theme ? { backgroundImage: `url("${themeImage(theme)}")` } : undefined} />
      <span>{name}</span></label>)}
  </div>
}
