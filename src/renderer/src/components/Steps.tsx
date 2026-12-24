import { Check, ChevronRight, X } from 'lucide-react'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { tr } from '@shared/i18n'
import { changedPaths } from '@shared/file-size'
import { currentTool, toolLabel, type StepRun } from '@shared/steps'
import { isPlanTool } from '@shared/plan-marks'
import type { ChatItem } from '@shared/types'
import { FileChips } from './FileChip'
import { lockPhase } from './phase'
import { ToolPics } from './PathPics'
import { MessageItem, readImages, takeOpenedThought, toolTarget, toolVerb } from './Messages'
import { SessionChips, useSessionStep } from './SessionStep'
import './composer-status.css'
import './chat-cards.css'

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

/** The files the finished calls of a run wrote or edited, once each, in order. */
function runFiles(items: readonly ChatItem[], run: StepRun): string[] {
  const seen = new Set<string>()
  for (let k = run.from; k <= run.to; k++) {
    const it = items[k]
    if (it.kind !== 'tool' || it.status !== 'done') continue
    const i = (it.input || {}) as Record<string, unknown>
    const p = i.file_path ?? i.notebook_path
    const writes = it.name === 'Write' || it.name === 'Edit' || it.name === 'MultiEdit' || it.name === 'NotebookEdit'
    if (!writes && !it.diffs?.length) continue
    for (const f of changedPaths(typeof p === 'string' ? p : undefined, it.diffs)) seen.add(f)
  }
  return [...seen]
}

/**
 * The arc of a card the agent works on: one stroke, a quarter of the ring, turned by a transform (compositor only: the
 * turn is on the box around the drawing, an animated <svg> repaints the page every frame). Every arc reads
 * the shared clock (phase.ts), so one drawn again (the chat opened again, the card re-rendered) carries on without a jump.
 */
function Spinner() {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => lockPhase(ref.current, 'steps-arc'), [])
  return (
    <span ref={ref} className="steps-spin" aria-hidden="true">
      <svg viewBox="0 0 16 16" width="14" height="14">
        <circle className="steps-spin-track" cx="8" cy="8" r="6" />
        <circle className="steps-spin-arc" cx="8" cy="8" r="6" pathLength="100" />
      </svg>
    </span>
  )
}

/**
 * One batch of tool calls as one card: an arc while it runs, a check when it is done, what it is doing now, a chevron that opens the
 * per-step view. The find opens it by itself when a hit is inside. A finished card does not render again while the answer streams
 * (see `same` below).
 */
export const StepsGroup = memo(function StepsGroup({ items, run, first, live }: { items: readonly ChatItem[]; run: StepRun; first: number; live: boolean }) {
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
  // a thought the reader opened while it arrived stays in sight when the next call folds it into this card
  useEffect(() => {
    for (let k = run.from; k <= run.to; k++) if (items[k].kind === 'reasoning' && takeOpenedThought(items[k].id)) setOpened(run.id, true)
  }, [items, run])
  // the find bar lays its highlights again once the steps are in the page
  useEffect(() => {
    if (open) window.dispatchEvent(new Event('jolty:steps'))
  }, [open])

  const calls = useMemo(() => items.slice(run.from, run.to + 1).filter((it) => it.kind === 'tool'), [items, run])
  const files = useMemo(() => (live ? [] : runFiles(items, run)), [live, items, run])
  // folded, the card stands for its calls: the images they read are on it (opened, each step has its own)
  const reads = useMemo(() => (live ? [] : items.slice(run.from, run.to + 1).flatMap(readImages)), [live, items, run])
  const tool = live && !open ? currentTool(items, run) : undefined
  // a card of one call reads as that call (a task list call beside it is drawn as the list, not counted)
  const one = run.tools === 1 ? currentTool(items, run) : undefined
  const session = useSessionStep(one ?? tool)
  // folded, the card also says when a step in it went wrong (the check would claim they all went well)
  const failed = useMemo(() => calls.filter((it) => it.kind === 'tool' && it.status === 'error' && !isPlanTool(it)).length, [calls])
  const wrong = !failed ? '' : one ? tr("eroare") : failed === 1 ? tr("{n} eșuat", { n: failed }) : tr("{n} eșuate", { n: failed })
  const label = one
    ? session ? `${session.verb} ${session.target}` : `${toolVerb(one.name)} ${toolTarget(one.name, one.title, one.input)}`
    : live
      ? tr("{n} pași până acum", { n: run.tools })
      : tr("{n} pași", { n: run.tools })
  const now = tool && !one ? session ? `${session.verb} ${session.target}` : tr("Folosește {tool} → {action}", { tool: toolLabel(tool.name), action: toolTarget(tool.name, tool.title, tool.input) }) : ''
  const hint = open ? tr("Ascunde pașii") : tr("Arată pașii")
  return (
    <div className={`steps ${live ? 'steps-running' : ''} ${open ? 'steps-open' : ''}`} data-item={run.id}>
      <button type="button" className="steps-head" aria-expanded={open} onClick={() => setOpened(run.id, !open)} title={hint}>
        <span className="steps-state" aria-hidden="true">
          {live ? <Spinner /> : failed ? <X size={14} strokeWidth={2.25} className="steps-failed" /> : <Check size={14} strokeWidth={2.25} className="steps-done" />}
        </span>
        <span className="steps-text">
          <span className="steps-line">
            <span className={`steps-count ${one ? 'steps-one' : ''}`}>{label}</span>
            {wrong && <span className="steps-wrong">{wrong}</span>}
          </span>
          {now && (
            <span className="steps-now" role="status">
              {now}
            </span>
          )}
        </span>
        <ChevronRight size={15} className="steps-chev" aria-hidden="true" />
      </button>
      {open && (
        <div className="steps-body">
          {items.slice(Math.max(run.from, first), run.to + 1).map((it) => (isPlanTool(it) ? null : <MessageItem key={it.id} item={it} live={false} />))}
        </div>
      )}
      {!open && !one && <SessionChips items={calls} />}
      {!open && reads.length > 0 && <ToolPics reads={reads} />}
      {files.length > 0 && <FileChips itemId={run.id} paths={files} />}
    </div>
  )
}, same)

/**
 * Props of a card that would draw the same thing. The transcript array is new on every streamed token, so comparing it would draw
 * every card again per token; a card only reads its own items, so those are compared (by reference: the store keeps an item that did
 * not change). Whether it is live comes from the chat (cardLive), so the streamed tail of the transcript does not touch it.
 */
function same(a: { items: readonly ChatItem[]; run: StepRun; first: number; live: boolean }, b: typeof a): boolean {
  if (a.live !== b.live || a.first !== b.first) return false
  if (a.run.id !== b.run.id || a.run.from !== b.run.from || a.run.to !== b.run.to || a.run.tools !== b.run.tools) return false
  for (let k = b.run.from; k <= b.run.to; k++) if (a.items[k] !== b.items[k]) return false
  return true
}
