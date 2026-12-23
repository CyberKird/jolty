// Extra buckets an account may have next to its 5 h / 7 d limits: a model included for a share of the weekly limit
// ("Fable: up to 50%"), or any other promotion the server lists. Nothing here names a model or an offer: what the
// account reports is shown, an account without any gets nothing. Pure, so a test can feed it a recorded answer.
import type { LimitWindow } from './types'
import { tr } from './i18n'

const LIMIT_ERROR = /rate.?limit|usage limit|hit your limit|limit reached|quota|limite|too many requests|429|out of (usage|credits)/i
/** An error that says the account ran out of usage, whatever engine it comes from. */
export const isLimitError = (text: string): boolean => LIMIT_ERROR.test(text) || text === tr("Ai atins limita abonamentului Claude pentru acest profil.")

interface Row {
  kind?: string
  percent?: number | null
  resets_at?: string | null
  scope?: { model?: { display_name?: string | null } | null; surface?: { display_name?: string | null } | null } | null
}
interface ShareRow {
  limit_index?: number
  allowance_percent_of_weekly?: number | null
}

/** the plain limits, already shown as the 5 h and 7 d meters */
const MAIN_KINDS = new Set(['session', 'weekly_all'])

const pct = (n: unknown): number | undefined => (typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100 ? n : undefined)
const when = (s: unknown): number | undefined => {
  const t = typeof s === 'string' ? Date.parse(s) : NaN
  return Number.isNaN(t) ? undefined : t
}
const words = (key: string): string => {
  const t = key.replace(/_/g, ' ').trim()
  return t.charAt(0).toUpperCase() + t.slice(1)
}

/** every extra bucket of the usage answer as a meter; `scope` is set when the bucket belongs to one model */
export function extraWindows(raw: unknown): LimitWindow[] {
  const o = raw as Record<string, unknown> | null
  if (!o || typeof o !== 'object' || Array.isArray(o)) return []
  const out: LimitWindow[] = []
  const shares = Array.isArray(o.weekly_scoped_shares) ? (o.weekly_scoped_shares as ShareRow[]) : []
  if (Array.isArray(o.limits)) {
    ;(o.limits as Row[]).forEach((row, index) => {
      if (!row || typeof row !== 'object' || !row.kind || MAIN_KINDS.has(row.kind)) return
      const used = pct(row.percent)
      if (used === undefined) return
      const model = row.scope?.model?.display_name?.trim()
      const label = model || row.scope?.surface?.display_name?.trim() || words(row.kind)
      const allowance = shares.find((s) => s.limit_index === index)?.allowance_percent_of_weekly
      out.push({
        label,
        extra: true,
        usedPercent: used,
        resetsAt: when(row.resets_at),
        ...(model ? { scope: model } : {}),
        ...(typeof allowance === 'number' && allowance > 0 && allowance < 100 ? { allowance } : {})
      })
    })
  }
  // promotions that come as a window of their own (omelette_promotional, an *_offer ...), when they carry a percentage
  for (const [key, v] of Object.entries(o)) {
    if (!/promo|offer/i.test(key) || !v || typeof v !== 'object' || Array.isArray(v)) continue
    const w = v as { utilization?: unknown; resets_at?: unknown }
    const used = pct(w.utilization)
    if (used !== undefined) out.push({ label: words(key), extra: true, usedPercent: used, resetsAt: when(w.resets_at) })
  }
  return out
}

/** the bucket a model draws from: its name starts with the bucket's ("Fable 5.2" -> "Fable") */
export function bucketFor(windows: LimitWindow[] | undefined, modelLabel: string): LimitWindow | undefined {
  const label = modelLabel.trim().toLowerCase()
  return windows?.find((w) => w.scope && (label === w.scope.toLowerCase() || label.startsWith(`${w.scope.toLowerCase()} `)))
}

/** extra buckets the account lists now that the last read did not have: the promotion that just appeared */
export function newExtras(before: LimitWindow[] | undefined, now: LimitWindow[]): LimitWindow[] {
  const known = new Set((before || []).filter((w) => w.extra).map((w) => w.label))
  return now.filter((w) => w.extra && !known.has(w.label))
}

/**
 * The usage answer sends `five_hour: null` while no 5 h window is running (nothing sent for 5 hours): the limit is untouched,
 * not unknown. A read that lists the other main limits but not this one shows it as 0% used, as Claude desktop does.
 */
export function withIdleSession(windows: LimitWindow[], label: string): LimitWindow[] {
  const main = windows.filter((w) => !w.extra)
  return main.length && !main.some((w) => w.label === label) ? [{ label, usedPercent: 0 }, ...windows] : windows
}

/** two reset times of the same window differ by rounding (ISO with microseconds vs epoch seconds) */
const SAME_WINDOW_MS = 120_000

/**
 * Which reading a window shows when a new one arrives for the same label. Readings come from several places at different
 * times (the usage endpoint, Claude Code's probe, live events of every open chat), and a long-lived chat keeps sending the
 * window it saw last, even after that window ended. Without a rule the meter jumps between the current value, an old
 * window's last value (99%) and the idle 0%.
 *  - a reading of a window that already ended is old news: it never replaces a window that is still running;
 *  - a reading of an older window than the stored one is ignored;
 *  - inside one window the usage only grows, so a live event can raise the value but a late, lower one cannot pull it down
 *    (a full read of the account is the authority and may set any value);
 *  - an "idle, 0%" placeholder (no reset time) does not replace a window that is still running.
 */
export function pickReading(stored: LimitWindow | undefined, next: LimitWindow, complete: boolean, now: number): LimitWindow {
  // buckets beyond the plan's own limits follow what the account lists; only the 5 h / 7 d windows need the rule
  if (next.extra) return next
  const running = stored?.resetsAt !== undefined && stored.resetsAt > now
  if (next.resetsAt !== undefined && next.resetsAt <= now) {
    // that window is over: untouched until something new is read, so 0%
    return running ? stored : { label: next.label, usedPercent: 0 }
  }
  if (!stored) return next
  if (next.resetsAt === undefined) return running ? stored : next
  if (stored.resetsAt === undefined || stored.resetsAt <= now) return next
  if (next.resetsAt < stored.resetsAt - SAME_WINDOW_MS) return stored
  if (next.resetsAt > stored.resetsAt + SAME_WINDOW_MS) return next
  return complete ? next : { ...next, usedPercent: Math.max(stored.usedPercent, next.usedPercent) }
}
