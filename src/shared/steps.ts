import { isPlanTool } from './plan-marks'
import type { ChatItem } from './types'

/** A stretch of one turn that is nothing but steps: tool calls and the thinking between them. */
export interface StepRun {
  /** index of its first and last tool call in the transcript (thinking before the first and after the last stays outside) */
  from: number
  to: number
  /** the id of its first tool call: it does not change while the run grows, so the open/closed choice sticks */
  id: string
  /** tool calls in it (the task list calls are not counted: they show as the list, PlanInline) */
  tools: number
  /** nothing but thinking follows it: it is where the model is working now (when a turn runs) */
  last: boolean
}

/** More tool calls in a row than this fold into one card: every batch is a card, like the answer it belongs to. */
export const FOLD_AFTER = 0

/**
 * The runs of consecutive tool calls (with the thinking between them) that have more than FOLD_AFTER calls.
 * An assistant message, a user message or a notice ends a run. `runOf[i]` is the run item i belongs to, if any.
 */
export function stepRuns(items: readonly ChatItem[]): { runs: StepRun[]; runOf: (StepRun | undefined)[] } {
  const runs: StepRun[] = []
  const runOf: (StepRun | undefined)[] = new Array(items.length)
  let i = 0
  while (i < items.length) {
    if (items[i].kind !== 'tool' && items[i].kind !== 'reasoning') {
      i++
      continue
    }
    let end = i
    while (end < items.length && (items[end].kind === 'tool' || items[end].kind === 'reasoning')) end++
    // the block is items[i, end); trim the thinking off both ends
    let from = i
    let to = end - 1
    while (from <= to && items[from].kind !== 'tool') from++
    while (to >= from && items[to].kind !== 'tool') to--
    if (from <= to) {
      let tools = 0
      for (let k = from; k <= to; k++) if (items[k].kind === 'tool' && !isPlanTool(items[k])) tools++
      if (tools > FOLD_AFTER) {
        const run: StepRun = { from, to, id: items[from].id, tools, last: end === items.length }
        runs.push(run)
        for (let k = from; k <= to; k++) runOf[k] = run
      }
    }
    i = end
  }
  return { runs, runOf }
}

/** The tool a run is using now: the one still running, else the last one. */
export function currentTool(items: readonly ChatItem[], run: StepRun): Extract<ChatItem, { kind: 'tool' }> | undefined {
  let last: Extract<ChatItem, { kind: 'tool' }> | undefined
  for (let k = run.from; k <= run.to; k++) {
    const it = items[k]
    if (it.kind !== 'tool' || isPlanTool(it)) continue
    if (it.status === 'running') return it
    last = it
  }
  return last
}

/** A tool's own name for a person: the server prefix of an MCP tool and the underscores go. */
export function toolLabel(name: string): string {
  return name.replace(/^mcp__.*?__/, '').replace(/_/g, ' ').trim() || name
}
