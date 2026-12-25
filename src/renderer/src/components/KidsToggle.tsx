// The sessions a chat started, folded under it: one line that says how many work, wait for the user and are done, closed until it is
// clicked. The Live list and the conversation list both use it, each with its own memory of what the user opened.
import { ChevronRight } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { tr, trn } from '@shared/i18n'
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
export type KidsPlace = 'live' | 'list'
export const kidsOpen = (place: KidsPlace, lead: string): boolean => open.has(`${place}:${lead}`)
/** The set changes as a whole, so a list that depends on it can keep it as a dependency. */
export const useOpenKids = (): ReadonlySet<string> => useSyncExternalStore(subscribe, () => open)
export function toggleKids(place: KidsPlace, lead: string): void {
  const next = new Set(open)
  const id = `${place}:${lead}`
  if (!next.delete(id)) next.add(id)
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

export function KidsToggle({ place, lead, counts, active }: { place: KidsPlace; lead: string; counts: KidCounts; /** the open conversation is one of them */ active?: boolean }) {
  const on = useOpenKids().has(`${place}:${lead}`)
  const total = counts.running + counts.waiting + counts.done
  const parts = [
    counts.waiting > 0 && <span key="w" className="kids-wait">{tr("{n} așteaptă", { n: counts.waiting })}</span>,
    // the list has less room and says the more urgent one; the Live list says it all
    counts.running > 0 && !(place === 'list' && counts.waiting > 0) && <span key="r" className="kids-run">{tr("{n} rulează", { n: counts.running })}</span>,
    counts.done > 0 && (place === 'live' ? <span key="d">{tr("{n} gata", { n: counts.done })}</span> : null)
  ].filter(Boolean)
  return (
    <button
      type="button"
      className={`kids-toggle ${on ? 'is-open' : ''} ${active && !on ? 'has-active' : ''}`}
      aria-expanded={on}
      title={on ? tr("Clic: strânge sesiunile pornite") : tr("Clic: arată sesiunile pornite")}
      onClick={() => toggleKids(place, lead)}
    >
      <ChevronRight size={12} className="kids-chev" aria-hidden />
      {(place === 'list' || !parts.length) && <span>{trn("{n} sesiuni", total, undefined, { one: "o sesiune", many: "{n} de sesiuni" })}</span>}
      {parts}
    </button>
  )
}
