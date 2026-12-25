// The agent's task list inside the conversation: under the reply that published it, one folded line with the
// progress (the list itself stands in the strip above the composer and in the Plan tab); a click opens it here. The newest one follows
// the store (the strip above the composer reads the same list); older turns keep how they ended.
import { Check, ChevronRight } from 'lucide-react'
import { Spin } from './Spin'
import { memo, useMemo, useRef, useState } from 'react'
import { tr } from '@shared/i18n'
import { keepSameMarks, planMarks, type PlanMark } from '@shared/plan-marks'
import type { StepRun } from '@shared/steps'
import type { ChatItem, PlanStep } from '@shared/types'
import { useStore } from '../store'
import './plan-inline.css'

const NONE: PlanStep[] = []

/** Where a list goes: `steps` is how its turn left it; `live` follows the store. */
export interface PlanSpot {
  steps: PlanStep[]
  live: boolean
}

/**
 * The lists of one conversation by the index they are drawn after (past a folded run of steps, not
 * inside it). Recomputed with the transcript, but the marks keep their identity while unchanged,
 * so streaming text does not redraw them.
 */
export function usePlanSpots(sessionId: string, items: readonly ChatItem[], runOf: readonly (StepRun | undefined)[]): Map<number, PlanSpot> {
  const prev = useRef<PlanMark[]>([])
  const marks = useMemo(() => (prev.current = keepSameMarks(prev.current, planMarks(items))), [items])
  const anchor = useStore((s) => s.planAt[sessionId])
  const hasList = useStore((s) => Boolean(s.plans[sessionId]?.length))
  return useMemo(() => {
    const out = new Map<number, PlanSpot>()
    const after = (at: number): number => runOf[at]?.to ?? at
    if (marks.length) {
      marks.forEach((m, k) => out.set(after(m.at), { steps: m.steps, live: k === marks.length - 1 }))
    } else if (anchor && hasList) {
      let at = items.length - 1
      while (at >= 0 && items[at].id !== anchor) at--
      if (at >= 0) out.set(after(at), { steps: NONE, live: true })
    }
    return out
  }, [marks, anchor, hasList, items, runOf])
}

/** A step's mark: a spinning ring while it runs, a dashed circle before, a filled check after. Shared with the strip above the composer. */
export function StepIcon({ status, running }: { status: PlanStep['status']; running: boolean }) {
  if (status === 'done')
    return (
      <span className="pi-icon pi-done" aria-hidden>
        <Check size={10} strokeWidth={3} />
      </span>
    )
  if (status === 'active' && running) return <Spin size={15} className="pi-icon pi-spin" />
  return <span className={`pi-icon ${status === 'active' ? 'pi-held' : 'pi-todo'}`} aria-hidden />
}

/** One list in the flow. `steps` is the fallback for the live one until the store has its list. */
export const PlanInline = memo(function PlanInline({ sessionId, steps: ended, live }: { sessionId: string; steps: PlanStep[]; live: boolean }) {
  const current = useStore((s) => (live ? s.plans[sessionId] : undefined))
  const running = useStore((s) => live && s.status[sessionId] === 'running')
  const [open, setOpen] = useState(false)
  const steps = live && current?.length ? current : ended
  if (!steps.length) return null
  const done = steps.filter((s) => s.status === 'done').length
  const lead = done === steps.length ? tr("Toate cele {n} sarcini sunt gata", { n: steps.length }) : tr("{done} din {n} sarcini gata", { done, n: steps.length })
  return (
    <section className={`plan-inline ${running ? 'pi-running' : ''}`} aria-label={tr("Sarcinile modelului")}>
      <button type="button" className="pi-lead" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronRight size={13} className="pi-chev" aria-hidden />
        {lead}
      </button>
      {open && <ol className="pi-list">
        {steps.map((s, i) => (
          <li key={i} className={`pi-step ${s.status}`}>
            <StepIcon status={s.status} running={running} />
            <span className="pi-text">{s.text}</span>
            <span className="sr-only">{s.status === 'done' ? tr(" (gata)") : s.status === 'active' ? tr(" (în lucru)") : ''}</span>
          </li>
        ))}
      </ol>}
    </section>
  )
})
