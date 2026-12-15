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

/**
 * Whether a card is live (its arc turns): the turn runs and the card is where the model works now, thinking after it included, or
 * one of its own calls still runs. It does not hold still while the model thinks after it: the arc turns until the card is finished
 * (then it shows the check), so a working agent never leaves a card that looks frozen.
 */
export function cardLive(items: readonly ChatItem[], run: StepRun, running: boolean): boolean {
  if (!running) return false
  if (run.last) return true
  for (let k = run.from; k <= run.to; k++) {
    const it = items[k]
    if (it.kind === 'tool' && it.status === 'running') return true
  }
  return false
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

export type ToolKind = 'run' | 'read' | 'edit' | 'write' | 'search' | 'web' | 'agent' | 'plan' | 'other'

/** What kind of work a tool does, by its name (the chat's verbs, the Live panel's phases and the working line all read this). */
export function toolKind(name: string): ToolKind {
  if (name === 'Bash' || name === 'Shell' || name === 'BashOutput') return 'run'
  if (name === 'Read' || name === 'NotebookRead') return 'read'
  if (name === 'Edit' || name === 'MultiEdit' || name === 'NotebookEdit') return 'edit'
  if (name === 'Write') return 'write'
  if (name === 'Glob' || name === 'Grep' || name === 'LS') return 'search'
  if (name === 'WebFetch' || name === 'WebSearch') return 'web'
  if (name === 'Task' || name === 'Agent') return 'agent'
  if (name === 'TodoWrite' || name === 'ExitPlanMode') return 'plan'
  return 'other'
}
