// A file size for people: 1024 steps like Explorer, one decimal from KB up, the decimal mark of the interface language.
import { dateLocale } from './i18n'

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB']

/** "812 B", "20,5 MB" (ro) or "20.5 MB" (en). A whole number loses its ",0". Locale defaults to the interface language. */
export function formatSize(bytes: number, locale: string = dateLocale()): string {
  if (!Number.isFinite(bytes) || bytes < 0) return ''
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024
    unit++
  }
  if (unit === 0) return `${Math.round(value)} B`
  // 1023.96 KB would round up to "1024,0 KB": step to the next unit instead
  if (Math.round(value * 10) / 10 >= 1024 && unit < UNITS.length - 1) {
    value /= 1024
    unit++
  }
  let text: string
  try {
    text = new Intl.NumberFormat(locale, { minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(value)
  } catch {
    text = String(Math.round(value * 10) / 10)
  }
  return `${text} ${UNITS[unit]}`
}

const ABSOLUTE = /^(?:[a-z]:[\\/]|\\\\|\/)/i

/** A path worth asking the main process about: absolute, no wildcards, and ending in a file name with an extension. */
export const statable = (p: unknown): p is string =>
  typeof p === 'string' && p.length < 1024 && ABSOLUTE.test(p) && !/[*?<>|"\r\n]/.test(p) && !/[\\/]$/.test(p) && /[^\\/]\.[a-z0-9]{1,8}$/i.test(p)

/** The files a write or edit touched: the tool's own file first, then the paths of its diffs, once each (case aside) and at most `max`. */
export function changedPaths(file: string | undefined, diffs: { path: string; kind?: string }[] | undefined, max = 5): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const p of [file, ...(diffs || []).filter((d) => d.kind !== 'delete').map((d) => d.path)]) {
    if (!statable(p)) continue
    const key = p.replace(/\//g, '\\').toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(p)
    if (out.length >= max) break
  }
  return out
}

/** "wade-play.html" from a full path. */
export const fileName = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() || p
