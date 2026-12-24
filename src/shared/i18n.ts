// Interface language. The Romanian text in the code is the key: tr('Setări') looks it up in the
// chosen language's dictionary and falls back to the key itself, so Romanian needs no dictionary
// and a missing entry shows the original instead of breaking. scripts/i18n-check.mjs keeps every
// dictionary complete. The languages are the ones the Claude apps offer, plus Romanian and Arabic.
// the dictionaries are handed in (addLocales): the interface loads only the chosen one, not all eleven
const LOCALES: Record<string, Record<string, string>> = {}

export function addLocales(dicts: Record<string, Record<string, string>>): void {
  Object.assign(LOCALES, dicts)
}

export const LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'ro', name: 'Română' },
  { code: 'fr', name: 'Français' },
  { code: 'de', name: 'Deutsch' },
  { code: 'es', name: 'Español' },
  { code: 'it', name: 'Italiano' },
  { code: 'pt-BR', name: 'Português (Brasil)' },
  { code: 'ja', name: '日本語' },
  { code: 'ko', name: '한국어' },
  { code: 'hi', name: 'हिन्दी' },
  { code: 'id', name: 'Bahasa Indonesia' },
  { code: 'ar', name: 'العربية' }
] as const

export type Lang = (typeof LANGUAGES)[number]['code']

const isLang = (l: unknown): l is Lang => LANGUAGES.some((x) => x.code === l)

// the interface gets its language from the preload before any module runs; the main process sets it in main/lang.ts
const preset = (globalThis as { joltyLang?: string }).joltyLang
let current: Lang = isLang(preset) ? preset : 'en'

/** The saved choice, else the system language when Jolty has it, else English. */
export function pickLang(saved?: string, system?: string): Lang {
  if (isLang(saved)) return saved
  const sys = (system || '').toLowerCase()
  const match = LANGUAGES.find((x) => x.code.toLowerCase() === sys) || LANGUAGES.find((x) => sys.startsWith(x.code.split('-')[0].toLowerCase()))
  return match?.code ?? 'en'
}

/**
 * The language a start begins with. An install from before languages existed was all Romanian and stays so until changed: it is known by an
 * account or folder in use with no language chosen. A new install looks the same after its first use, so it is marked at its first start
 * (`mark`: save systemLang), and from then on it follows the system.
 */
export function startLang(s: { language?: string; lastProfileId?: string; lastCwd?: string; systemLang?: boolean }, system?: string): { lang: Lang; mark: boolean } {
  const used = Boolean(s.lastProfileId || s.lastCwd)
  return { lang: pickLang(s.language ?? (used && !s.systemLang ? 'ro' : undefined), system), mark: !s.language && !used && !s.systemLang }
}

export function setLang(lang: string | undefined): void {
  current = isLang(lang) ? lang : 'en'
}

export const getLang = (): Lang => current

/** The language's English name, for telling a model which language to write in. */
export const LANG_ENGLISH_NAME: Record<Lang, string> = {
  en: 'English',
  ro: 'Romanian',
  fr: 'French',
  de: 'German',
  es: 'Spanish',
  it: 'Italian',
  'pt-BR': 'Brazilian Portuguese',
  ja: 'Japanese',
  ko: 'Korean',
  hi: 'Hindi',
  id: 'Indonesian',
  ar: 'Arabic'
}

/** Arabic reads right to left: the interface mirrors (see the end of styles.css). */
export const isRtl = (): boolean => current === 'ar'

/** For dates and numbers. */
export const dateLocale = (): string => (current === 'ro' ? 'ro-RO' : current)

const fill = (s: string, vars?: Record<string, unknown>): string => (vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s)

/** `tr('Continuă în {name}', { name })`: the text in the current language, with its {placeholders} filled. */
export function tr(src: string, vars?: Record<string, unknown>): string {
  // a text not translated into the chosen language yet shows in English (when English has it), not in the Romanian of the code
  return fill(current === 'ro' ? src : (LOCALES[current]?.[src] ?? LOCALES.en?.[src] ?? src), vars)
}

const plurals = new Map<string, Intl.PluralRules>()
const pluralOf = (n: number, lang: string): Intl.LDMLPluralRule => {
  let rules = plurals.get(lang)
  if (!rules) plurals.set(lang, (rules = new Intl.PluralRules(lang)))
  return rules.select(n)
}

/**
 * A text with a count in it, in the form the language uses for that number. `src` is the Romanian text for 2 to 19 and the
 * dictionaries' key, so the existing translation stays the general form. Romanian's other forms come with the call: `one`
 * (1) and `many` (20 and up, "20 de conversații"). A dictionary adds the forms its grammar has as `<key>#one`, `#two`,
 * `#few`, `#many` or `#zero` (Intl.PluralRules' names). `{n}` is filled with the count. A text the chosen language has not
 * got yet comes in English, with English's forms, like tr().
 */
export function trn(src: string, n: number, vars?: Record<string, unknown>, ro?: { one?: string; many?: string }): string {
  const all = { ...vars, n }
  if (current === 'ro') {
    const kind = pluralOf(n, 'ro-RO')
    return fill((kind === 'one' ? ro?.one : kind === 'other' ? ro?.many : undefined) ?? src, all)
  }
  const dict = LOCALES[current]
  if (dict?.[src] === undefined && LOCALES.en?.[src] !== undefined) {
    const en = LOCALES.en
    return fill(en[`${src}#${pluralOf(n, 'en')}`] ?? en[src], all)
  }
  return fill(dict?.[`${src}#${pluralOf(n, current)}`] ?? dict?.[src] ?? src, all)
}
