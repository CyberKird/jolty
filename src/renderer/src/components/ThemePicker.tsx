import { THEMES, themeOf, type ThemeDef, type ThemeId } from '@shared/themes'
import { tr } from '@shared/i18n'
import { Select } from './Select'

/** A tiny window in the theme's own colours: its column, a box, two lines of text and the accent (shared/themes.ts). */
function Preview({ t }: { t: ThemeDef }) {
  const p = t.preview
  return (
    <span className="theme-pic" aria-hidden style={{ background: p.page, color: p.text }}>
      <i className="tp-column" style={{ background: p.column }} />
      <i className="tp-box" style={{ background: p.box }} />
      <i className="tp-text" />
      <i className="tp-text tp-short" />
      <i className="tp-accent" style={{ background: p.accent }} />
    </span>
  )
}

/** The themes as a drop-down: a picture, the name and a line for each. The list scrolls, so it takes as many as there will be. */
export function ThemePicker({ value, onPick }: { value?: string; onPick: (id: ThemeId) => void }) {
  return (
    <Select className="select theme-sel" roomy value={themeOf(value).id} aria-label={tr("Temă")} onChange={(e) => onPick(e.target.value as ThemeId)}>
      {THEMES.map((t) => (
        <option key={t.id} value={t.id} aria-label={t.name()}>
          <span className="theme-row">
            <Preview t={t} />
            <span className="theme-words">
              <b>{t.name()}</b>
              <span className="theme-about">{t.about()}</span>
            </span>
          </span>
        </option>
      ))}
    </Select>
  )
}
