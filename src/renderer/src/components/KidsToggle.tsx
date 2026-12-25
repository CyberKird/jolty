// The sessions a chat started, folded under it in the Live list: one line that says how many work, wait for the user and are done, closed
// until it is clicked; what the user opened is kept. The conversation list and Recent show them as conversations like any other.
import { ChevronRight } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { tr } from '@shared/i18n'
import './kids-toggle.css'

const KEY = 'jolty.openKids'
const read = (): Set<string> => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) || '[]')
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}
let open: ReadonlySet<string> = read()
const listeners = new Set<() => void>()
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}
export const kidsOpen = (lead: string): boolean => open.has(lead)
/** The set changes as a whole, so a list that depends on it can keep it as a dependency. */
export const useOpenKids = (): ReadonlySet<string> => useSyncExternalStore(subscribe, () => open)
export function toggleKids(lead: string): void {
  const next = new Set(open)
  if (!next.delete(lead)) next.add(lead)
  // conversations come and go: the newest few hundred are plenty
  open = new Set([...next].slice(-300))
  localStorage.setItem(KEY, JSON.stringify([...open]))
  listeners.forEach((l) => l())
}

export interface KidCounts {
  running: number
  waiting: number
  done: number
}

export function KidsToggle({ lead, counts, active }: { lead: string; counts: KidCounts; /** the open conversation is one of them */ active?: boolean }) {
  const on = useOpenKids().has(lead)
  return (
    <button
      type="button"
      className={`kids-toggle ${on ? 'is-open' : ''} ${active && !on ? 'has-active' : ''}`}
      aria-expanded={on}
      title={on ? tr("Clic: strânge sesiunile pornite") : tr("Clic: arată sesiunile pornite")}
      onClick={() => toggleKids(lead)}
    >
      <ChevronRight size={12} className="kids-chev" aria-hidden />
      {counts.waiting > 0 && <span className="kids-wait">{tr("{n} așteaptă", { n: counts.waiting })}</span>}
      {counts.running > 0 && <span className="kids-run">{tr("{n} rulează", { n: counts.running })}</span>}
      {counts.done > 0 && <span>{tr("{n} gata", { n: counts.done })}</span>}
    </button>
  )
}
