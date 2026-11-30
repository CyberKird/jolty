import { tr } from './i18n'

/** 30 s, 2 min 05 s, 1 h 03 min: the time of a turn in words small enough for a status line. */
export function workElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h) return tr("{h} h {m} min", { h, m: String(m).padStart(2, '0') })
  if (m) return tr("{m} min {s} s", { m, s: String(s).padStart(2, '0') })
  return tr("{s} s", { s })
}

/**
 * The line above the composer while a turn runs: "Lucrez · 30 s · ↓2,7k tokeni".
 * `out` is the output tokens the engine has reported for this turn; without a real number the line is just the time.
 */
export function workStatus(ms: number, out: number | undefined, fmtTokens: (n: number) => string): string {
  const parts = [tr("Lucrez"), workElapsed(ms)]
  if (out && out > 0) parts.push(tr("↓{n} tokeni", { n: fmtTokens(out) }))
  return parts.join(' · ')
}
