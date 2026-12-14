import { ChevronRight } from 'lucide-react'
import { useEffect, useSyncExternalStore } from 'react'
import { tr } from '@shared/i18n'
import { currentTool, toolLabel, type StepRun } from '@shared/steps'
import { isPlanTool } from '@shared/plan-marks'
import type { ChatItem } from '@shared/types'
import { Collapse } from './Collapse'
import { MessageItem, toolTarget } from './Messages'
import './composer-status.css'

// which runs the reader opened, for as long as the app is open (a run keeps its id while it grows)
const opened = new Set<string>()
const listeners = new Set<() => void>()
const setOpened = (id: string, on: boolean): void => {
  if (opened.has(id) === on) return
  if (on) opened.add(id)
  else opened.delete(id)
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

/**
 * The tool calls of one stretch of a turn as one row: "12 pași până acum" while the model works, "12 pași" after, and while it
 * works the tool it uses now. A click opens the per-step view; the find opens it by itself when a hit is inside.
 */
export function StepsGroup({ items, run, first, live }: { items: readonly ChatItem[]; run: StepRun; first: number; live: boolean }) {
  const open = useSyncExternalStore(subscribe, () => opened.has(run.id))
  // the find bar asks for the step a hit is in
  useEffect(() => {
    const onReveal = (e: Event): void => {
      const id = (e as CustomEvent<string>).detail
      for (let k = run.from; k <= run.to; k++) if (items[k].id === id) return setOpened(run.id, true)
    }
    window.addEventListener('jolty:reveal', onReveal)
    return () => window.removeEventListener('jolty:reveal', onReveal)
  }, [items, run])
  // the find bar lays its highlights again once the steps are in the page
  useEffect(() => {
    if (open) window.dispatchEvent(new Event('jolty:steps'))
  }, [open])

  const tool = live && !open ? currentTool(items, run) : undefined
  const label = live ? tr("{n} pași până acum", { n: run.tools }) : tr("{n} pași", { n: run.tools })
  return (
    <div className={`steps ${live ? 'steps-running' : ''} ${open ? 'steps-open' : ''}`}>
      <button type="button" className="steps-head" aria-expanded={open} onClick={() => setOpened(run.id, !open)} title={open ? tr("Ascunde pașii") : tr("Arată pașii")}>
        <ChevronRight size={14} className="steps-chev" aria-hidden="true" />
        <span className="steps-count">{label}</span>
        {tool && (
          <span className="steps-now" role="status">
            {tr("Folosește {tool} → {action}", { tool: toolLabel(tool.name), action: toolTarget(tool.name, tool.title, tool.input) })}
          </span>
        )}
      </button>
      <Collapse open={open}>
        <div className="steps-body">
          {items.slice(Math.max(run.from, first), run.to + 1).map((it) => (isPlanTool(it) ? null : <MessageItem key={it.id} item={it} live={false} />))}
        </div>
      </Collapse>
    </div>
  )
}
