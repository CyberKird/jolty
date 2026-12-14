// Where the agent's task list sits in the conversation: one mark per turn that changed it, at the
// call that first published it in that turn, holding the list as that turn left it. The latest
// mark is drawn live from the store (the same list the strip above the composer shows).
import { TaskBoard } from './tasks'
import type { ChatItem, PlanStep } from './types'

/** The task list tools that leave a trace in the transcript (Claude). */
export const PLAN_TOOL = /^(?:TodoWrite|TaskCreate|TaskUpdate|TaskList)$/

export interface PlanMark {
  /** index of the call that first touched the list in its turn */
  at: number
  /** id of that call */
  id: string
  /** the list when the turn ended (or now, for the turn still running) */
  steps: PlanStep[]
}

/** A task list call: the list itself is drawn in the flow (PlanInline), so the call has no row of its own and is not a step. */
export const isPlanTool = (it: ChatItem): boolean => it.kind === 'tool' && PLAN_TOOL.test(it.name)

/** The marks of a transcript, in order. One pass; only the task list calls do any work. */
export function planMarks(items: readonly ChatItem[]): PlanMark[] {
  const board = new TaskBoard()
  const marks: PlanMark[] = []
  let cur: PlanMark | undefined
  const close = (): void => {
    if (cur) cur.steps = board.steps()
    cur = undefined
  }
  for (let i = 0; i < items.length; i++) {
    const it = items[i]
    if (it.kind === 'user') {
      close()
      continue
    }
    if (!isPlanTool(it)) continue
    board.apply(it)
    if (!cur) {
      cur = { at: i, id: it.id, steps: [] }
      marks.push(cur)
    }
  }
  close()
  return marks.filter((m) => m.steps.length)
}

const sameSteps = (a: readonly PlanStep[], b: readonly PlanStep[]): boolean =>
  a.length === b.length && a.every((s, i) => s.text === b[i].text && s.status === b[i].status)

/** `next`, reusing the objects of `prev` that did not change, so what draws them is not redrawn. */
export function keepSameMarks(prev: PlanMark[], next: PlanMark[]): PlanMark[] {
  let same = prev.length === next.length
  const out = next.map((m, k) => {
    const p = prev[k]
    if (p && p.id === m.id && p.at === m.at && sameSteps(p.steps, m.steps)) return p
    same = false
    return m
  })
  return same ? prev : out
}

/**
 * For engines whose list leaves no call in the transcript (Codex, ACP): the item the list hangs under.
 * The first update of a turn takes the newest item; later updates of the same turn keep that place.
 * Walks back only to the turn's start.
 */
export function planAnchor(items: readonly ChatItem[] | undefined, prev: string | undefined): string | undefined {
  if (!items?.length) return prev
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].id === prev) return prev
    if (items[i].kind === 'user') break
  }
  return items[items.length - 1].id
}
