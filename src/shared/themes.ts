// The colour themes, one entry each: everything that has to know them (the picker in Settings, the window's frame, the marks computer
// control draws on the screen, the settings models may read) takes it from here. A new theme is an entry here plus its CSS:
//   - a look of its own: a sheet with its tokens (theme-volt.css says which) and its material, over theme-new.css;
//   - new colours of an existing look: only the tokens (Volt Light and Volt OLED are that, in theme-volt.css).
// theme.ts puts an entry on <html> as data-theme (id), data-look, data-kind and data-scheme.
import { tr } from './i18n'

export interface ThemeDef {
  id: string
  name: () => string
  /** one short line under the name in the picker */
  about: () => string
  /** the sheet it is drawn with; themes that only differ in colours share one */
  look: string
  /** glass: see-through panes, no cross-fade between pages, the desktop may show through */
  kind: 'solid' | 'glass'
  scheme: 'dark' | 'light'
  /** the small picture in the picker: its real colours (`page` may be any CSS background) */
  preview: { page: string; column: string; box: string; text: string; accent: string }
  /** the window's own parts, drawn by Windows: what is behind the page, the title bar and its buttons */
  frame: { page: string; bar: string; ink: string }
  /** computer control's marks and notes on the screen */
  mark: { accent: string; ink: string; edge: string; round: number }
}

const LIST = [
  {
    id: 'volt',
    name: () => 'Volt',
    about: () => tr("Cerneală neagră, cu volt doar pe ce contează acum."),
    look: 'volt',
    kind: 'solid',
    scheme: 'dark',
    preview: { page: '#0b0b0a', column: '#131311', box: '#22221f', text: '#efece3', accent: '#d4ff00' },
    frame: { page: '#0b0b0a', bar: '#11110f', ink: '#b3b0a6' },
    mark: { accent: '#d4ff00', ink: '#141414', edge: 'rgba(11,11,10,.82)', round: 6 }
  },
  {
    id: 'volt-light',
    name: () => tr("Volt deschis"),
    about: () => tr("Hârtie și cerneală, cu volt ca marker."),
    look: 'volt',
    kind: 'solid',
    scheme: 'light',
    preview: { page: '#efece3', column: '#e5e1d5', box: '#faf8f2', text: '#141414', accent: '#d4ff00' },
    frame: { page: '#efece3', bar: '#e5e1d5', ink: '#4c4a43' },
    mark: { accent: '#d4ff00', ink: '#141414', edge: 'rgba(20,20,20,.9)', round: 6 }
  },
  {
    id: 'volt-oled',
    name: () => 'Volt OLED',
    about: () => tr("Negru pur pentru ecrane OLED, nimic aprins degeaba."),
    look: 'volt',
    kind: 'solid',
    scheme: 'dark',
    preview: { page: '#000000', column: 'rgba(222, 219, 210, 0.07)', box: 'rgba(222, 219, 210, 0.16)', text: '#d8d5cb', accent: '#d4ff00' },
    frame: { page: '#000000', bar: '#000000', ink: '#a19e95' },
    mark: { accent: '#d4ff00', ink: '#141414', edge: 'rgba(0,0,0,.86)', round: 6 }
  },
  {
    id: 'glass',
    name: () => 'Glass',
    about: () => tr("Sticlă transparentă care refractă lumina, cu reflexii pe muchii și o aurora vie în spate."),
    look: 'glass',
    kind: 'glass',
    scheme: 'dark',
    preview: { page: 'radial-gradient(70% 90% at 0% 0%, #5b45b8, transparent 72%), radial-gradient(70% 90% at 100% 100%, #1f8577, transparent 72%), #0e0d1c', column: 'rgba(255, 255, 255, 0.14)', box: 'rgba(255, 255, 255, 0.2)', text: '#f4f3fc', accent: '#c4b5ff' },
    frame: { page: '#020204', bar: '#00000000', ink: '#e6e4f5' },
    mark: { accent: '#c4b5ff', ink: '#16132a', edge: 'rgba(22,18,44,.8)', round: 14 }
  },
  {
    id: 'frost',
    name: () => 'Frost',
    about: () => tr("Sticlă luminoasă, în tonuri pastel și cu muchii irizate, ca o placă groasă de cristal."),
    look: 'glass',
    kind: 'glass',
    scheme: 'light',
    preview: { page: 'radial-gradient(70% 90% at 0% 0%, #97e6d9, transparent 72%), radial-gradient(70% 90% at 100% 100%, #f6a9c1, transparent 72%), #e6e9f1', column: 'rgba(255, 255, 255, 0.55)', box: 'rgba(255, 255, 255, 0.8)', text: '#1c1e2c', accent: '#f0604d' },
    frame: { page: '#e6e9f1', bar: '#00000000', ink: '#1c1e2c' },
    mark: { accent: '#f0604d', ink: '#180b10', edge: 'rgba(255,255,255,.92)', round: 14 }
  },
  {
    id: 'legacy',
    name: () => tr("Legacy"),
    about: () => tr("Volt așa cum era: negru, linii subțiri, titluri înalte."),
    look: 'legacy',
    kind: 'solid',
    scheme: 'dark',
    preview: { page: '#020204', column: '#0a0b0e', box: '#171a20', text: '#f0f0f0', accent: '#d4ff00' },
    frame: { page: '#020204', bar: '#060709', ink: '#a3a3a3' },
    mark: { accent: '#d4ff00', ink: '#0b0c0e', edge: 'rgba(6,7,9,.82)', round: 4 }
  }
] as const satisfies readonly ThemeDef[]

export type ThemeId = (typeof LIST)[number]['id']
/** in the order the picker shows them; the first is the default */
export const THEMES: readonly (ThemeDef & { id: ThemeId })[] = LIST
export const THEME_IDS: ThemeId[] = LIST.map((t) => t.id)
export const DEFAULT_THEME: ThemeId = 'volt'

/** The theme with this id; the default one for a value from a newer version, or none. */
export const themeOf = (id: string | null | undefined): ThemeDef & { id: ThemeId } => THEMES.find((t) => t.id === id) ?? THEMES[0]
