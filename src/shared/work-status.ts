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
  const { time, tokens } = workParts(ms, out, fmtTokens)
  return [tr("Lucrez"), time, ...(tokens ? [tokens] : [])].join(' · ')
}

/** The two parts of that line, for the task strip that shows them on its own (the step it names says what is being done). */
export function workParts(ms: number, out: number | undefined, fmtTokens: (n: number) => string): { time: string; tokens?: string } {
  return { time: workElapsed(ms), tokens: out && out > 0 ? tr("↓{n} tokeni", { n: fmtTokens(out) }) : undefined }
}

/** "3 s · 131 tokeni": the quiet footer of a finished turn. Without a real token count it is the time alone. */
export function turnFooter(turn: { ms: number; out?: number }, fmtTokens: (n: number) => string): string {
  const parts = [workElapsed(turn.ms)]
  if (turn.out && turn.out > 0) parts.push(tr("{n} tokeni", { n: fmtTokens(turn.out) }))
  return parts.join(' · ')
}

/**
 * Which item of the transcript carries the footer of the turn that just ended: the last assistant answer with text, looking back
 * no further than the user message that started the turn. -1 when the turn ended without an answer (a stop, an error).
 */
export function turnFooterIndex(items: readonly { kind: string; text?: string }[]): number {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]
    if (it.kind === 'user') return -1
    if (it.kind === 'assistant' && it.text?.trim()) return i
  }
  return -1
}
