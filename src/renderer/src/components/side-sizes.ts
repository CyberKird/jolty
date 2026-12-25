// The heights of the sidebar's sections as the user dragged them. The menu, Live and the usage are capped at what was chosen (never taller
// than what they have to show), the conversations keep what was left to them as a share of the window, so everything shrinks together in a
// smaller window and comes back in a larger one. styles.css has the default balance and the least each section gets.
const KEY = 'jolty.sideSizes'
/** the conversations never get less than this from a drag */
const LIST_MIN = 96

export type Section = 'nav' | 'live' | 'meter'
interface Sizes { nav?: number; live?: number; meter?: number; /** the conversations, in hundredths of the window */ list: number }
const SELECTOR: Record<Section | 'list', string> = { nav: '.nav', live: '.live-list', meter: '.meter', list: '.session-list' }

const height = (s: Section | 'list'): number => document.querySelector(`.sidebar > ${SELECTOR[s]}`)?.getBoundingClientRect().height ?? 0
/** all a section has to show */
function whole(s: Section): number {
  const el = document.querySelector(`.sidebar > ${SELECTOR[s]}`)
  if (!el) return 0
  const inner = s === 'meter' ? el.querySelector('.meter-list') : el
  return Math.ceil(height(s) + (inner ? inner.scrollHeight - inner.clientHeight : 0))
}

function read(): Sizes | undefined {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null') as Sizes | null
    if (v && Number.isFinite(v.list)) return v
    // before the other sections could be dragged too
    const meter = Number(localStorage.getItem('jolty.meterHeight'))
    return meter > 0 ? { meter, list: NaN } : undefined
  } catch {
    return undefined
  }
}

export function applySizes(v: Sizes | undefined = read()): void {
  const side = document.querySelector<HTMLElement>('.sidebar')
  if (!side) return
  for (const s of ['nav', 'live', 'meter'] as const) {
    if (v?.[s]) side.style.setProperty(`--${s}-h`, `${v[s]}px`)
    else side.style.removeProperty(`--${s}-h`)
  }
  const sized = Boolean(v && Number.isFinite(v.list))
  if (sized) side.style.setProperty('--list-h', `${v!.list.toFixed(2)}vh`)
  else side.style.removeProperty('--list-h')
  side.toggleAttribute('data-sized', sized)
}

export interface SectionDrag {
  /** the section's height now, and the most a drag may give it */
  from: number
  max: number
  to: (v: number) => void
  save: () => void
}

/** Only the line that is dragged moves: the other sections stay as they are, the conversations take or give the difference. */
export function dragSection(s: Section): SectionDrag {
  const old = read()
  const from = height(s)
  const list = height('list')
  const live = height('live')
  const now: Sizes = { nav: Math.round(height('nav')), meter: document.querySelector('.meter.folded') ? old?.meter : Math.round(height('meter')), live: old?.live, list: 0 }
  // Live comes and goes: while the user has not set it, the room up to its usual height is not promised to the conversations
  const spare = s !== 'live' && !old?.live && whole('live') <= live + 1 ? Math.max(0, window.innerHeight * 0.33 - live) : 0
  let v = from
  return {
    from,
    max: Math.max(from, Math.min(whole(s), from + list - LIST_MIN)),
    to: (next) => {
      v = next
      now[s] = Math.round(next)
      now.list = (100 * Math.max(LIST_MIN, list - (v - from) - spare)) / window.innerHeight
      applySizes(now)
    },
    save: () => {
      try { localStorage.setItem(KEY, JSON.stringify(now)) } catch { /* remembering the sizes is a convenience only */ }
    }
  }
}

export function resetSizes(): void {
  try {
    localStorage.removeItem(KEY)
    localStorage.removeItem('jolty.meterHeight')
  } catch { /* see above */ }
  applySizes(undefined)
}
