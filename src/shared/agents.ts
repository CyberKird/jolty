// Agents a chat starts (Workflow runs and Agent tool subagents): what the panel shows and the pure rules behind it.
// Claude Code writes each agent's conversation next to the chat's own transcript:
//   <projects>/<cwd slug>/<session id>/subagents/agent-<id>.jsonl (+ .meta.json)            Agent tool
//   <projects>/<cwd slug>/<session id>/subagents/workflows/<run id>/agent-<id>.jsonl          one Workflow run
//   <projects>/<cwd slug>/<session id>/subagents/workflows/<run id>/journal.jsonl             started / result / failed per agent
// Nothing here touches the disk: main/agents.ts reads, this decides.

export type AgentState = 'running' | 'done' | 'failed' | 'stopped'

export interface AgentInfo {
  id: string
  /** the Workflow run it belongs to; absent for an Agent tool subagent */
  runId?: string
  label: string
  phase?: string
  model?: string
  agentType?: string
  state: AgentState
  /** ms, first line of its transcript */
  startedAt?: number
  /** ms, last line of its transcript (set once it is no longer running) */
  endedAt?: number
  /** one line: its last tool call or its last words */
  now?: string
  nowKind?: 'tool' | 'text' | 'thinking'
  /** order of start inside its run */
  order: number
  /** the tool call of the chat (or of another agent) that started it */
  toolUseId?: string
}

export interface AgentRun {
  /** wf_... for a Workflow run, 'agents' for the chat's Agent tool subagents */
  id: string
  kind: 'workflow' | 'agents'
  startedAt?: number
  /** phases in the order they first appear */
  phases: string[]
  agents: AgentInfo[]
}

export interface AgentsSnapshot {
  runs: AgentRun[]
}

/** What one request for an agent's conversation asks: a window of its items, and only what changed since `since`. */
export interface AgentViewRequest {
  sessionId: string
  runId?: string
  agentId: string
  /** first item index wanted; absent = the latest `tail` items */
  from?: number
  tail?: number
  /** end of the window (exclusive); absent = up to the newest item */
  to?: number
  /** revision the caller already holds; items not changed after it are left out */
  since?: number
  /** the reader the revision belongs to (from the last answer) */
  epoch?: number
}

export interface AgentViewChunk {
  total: number
  /** first index of the window this answer covers */
  from: number
  rev: number
  epoch: number
  items: { i: number; item: import('./types').ChatItem }[]
  /** bytes still unread after this call (a big file comes in over several ticks) */
  pending: boolean
  missing?: boolean
}

export const AGENT_ID = /^agent-[A-Za-z0-9]{1,64}$/
export const RAW_AGENT_ID = /^[A-Za-z0-9]{1,64}$/
export const RUN_ID = /^wf_[A-Za-z0-9-]{1,64}$/
export const SESSION_UUID = /^[0-9a-fA-F-]{8,64}$/

/** An agent untouched this long while not marked done is no longer running (the chat ended, crashed or hit a limit). */
export const STALE_MS = 10 * 60_000

/** Claude Code's folder name for a working folder: every character that is not a letter or digit becomes '-'. */
export function projectSlug(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-')
}

/** Splits text into whole lines; the unfinished tail is kept for the next chunk. */
export class LineSplitter {
  private rest = ''
  push(chunk: string): string[] {
    const text = this.rest + chunk
    const parts = text.split('\n')
    this.rest = parts.pop() ?? ''
    return parts.map((l) => l.replace(/\r$/, '')).filter((l) => l.trim())
  }
}

export function parseLine(line: string): Record<string, unknown> | undefined {
  try {
    const o = JSON.parse(line)
    return o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

export interface JournalEntry {
  agentId: string
  label?: string
  phase?: string
  state: 'running' | 'done' | 'failed'
  order: number
}

/** A Workflow run's journal, read line by line as it grows. */
export class JournalReader {
  private lines = new LineSplitter()
  readonly agents = new Map<string, JournalEntry>()
  launched = false
  private n = 0

  push(chunk: string): void {
    for (const line of this.lines.push(chunk)) this.apply(parseLine(line))
  }

  private apply(o: Record<string, unknown> | undefined): void {
    if (!o) return
    const type = o.type
    if (type === 'launched') {
      this.launched = true
      return
    }
    const id = typeof o.agentId === 'string' && RAW_AGENT_ID.test(o.agentId) ? o.agentId : undefined
    if (!id) return
    const was = this.agents.get(id)
    if (type === 'started') {
      this.agents.set(id, {
        agentId: id,
        label: typeof o.label === 'string' ? o.label : was?.label,
        phase: typeof o.phase === 'string' ? o.phase : was?.phase,
        // a retry starts again: it runs, whatever the try before it did
        state: 'running',
        order: was?.order ?? this.n++
      })
    } else if (type === 'result' || type === 'failed') {
      this.agents.set(id, { ...(was ?? { agentId: id, order: this.n++ }), state: type === 'result' ? 'done' : 'failed' })
    }
  }
}

export interface StateInput {
  /** from the run's journal */
  journal?: 'running' | 'done' | 'failed'
  /** .meta.json says finished */
  finished?: boolean
  /** the last model message ended its turn (stop_reason end_turn) with no tool call after it */
  ended?: boolean
  /** ms since the transcript was last written */
  quietMs: number
}

/** running / done / failed / stopped, from what the files say. */
export function agentState(s: StateInput): AgentState {
  if (s.journal === 'failed') return 'failed'
  if (s.journal === 'done' || s.finished) return 'done'
  // an Agent tool subagent has no journal: a final answer with nothing after it means it is done
  if (!s.journal && s.ended && s.quietMs > 5000) return 'done'
  return s.quietMs > STALE_MS ? 'stopped' : 'running'
}

const RANK: Record<AgentState, number> = { running: 0, failed: 1, stopped: 2, done: 3 }

/** Running first, then failed, stopped and done; inside a state in the order they started. */
export function sortAgents(list: AgentInfo[]): AgentInfo[] {
  return [...list].sort((a, b) => RANK[a.state] - RANK[b.state] || a.order - b.order)
}

export interface PhaseGroup {
  name: string
  agents: AgentInfo[]
  done: number
  total: number
  running: number
  failed: number
}

/** A run's agents grouped by phase (in the run's phase order), each group sorted running first. */
export function groupByPhase(run: AgentRun): PhaseGroup[] {
  const by = new Map<string, AgentInfo[]>()
  for (const name of run.phases) by.set(name, [])
  for (const a of run.agents) {
    const k = a.phase || ''
    if (!by.has(k)) by.set(k, [])
    by.get(k)!.push(a)
  }
  return [...by.entries()]
    .filter(([, list]) => list.length)
    .map(([name, list]) => ({
      name,
      agents: sortAgents(list),
      total: list.length,
      done: list.filter((a) => a.state === 'done').length,
      running: list.filter((a) => a.state === 'running').length,
      failed: list.filter((a) => a.state === 'failed').length
    }))
}

export function runCounts(run: AgentRun): { done: number; total: number; running: number; failed: number } {
  return {
    total: run.agents.length,
    done: run.agents.filter((a) => a.state === 'done').length,
    running: run.agents.filter((a) => a.state === 'running').length,
    failed: run.agents.filter((a) => a.state === 'failed').length
  }
}

/** Runs with something running first, then the newest. */
export function sortRuns(runs: AgentRun[]): AgentRun[] {
  const live = (r: AgentRun): number => (r.agents.some((a) => a.state === 'running') ? 1 : 0)
  return [...runs].sort((a, b) => live(b) - live(a) || (b.startedAt ?? 0) - (a.startedAt ?? 0))
}

/** One short line, no newlines, cut at `max` characters. */
export function oneLine(text: string, max = 160): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t
}

/** Same content, so the panel need not render again. */
export function sameSnapshot(a: AgentsSnapshot | undefined, b: AgentsSnapshot | undefined): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

const FAMILIES = ['opus', 'sonnet', 'haiku', 'fable']

/** A short model name for a badge: "claude-opus-5-5" -> "Opus 5.5", "haiku" -> "Haiku", others shortened. */
export function modelBadge(model: string | undefined): string | undefined {
  if (!model) return undefined
  const m = model.toLowerCase().replace(/\[.*?\]$/, '').replace(/^claude-/, '')
  const fam = FAMILIES.find((f) => m === f || m.startsWith(f + '-'))
  if (fam) {
    const v = m.slice(fam.length + 1).split('-').filter((x) => /^\d{1,2}$/.test(x)).slice(0, 2)
    return fam.charAt(0).toUpperCase() + fam.slice(1) + (v.length ? ' ' + v.join('.') : '')
  }
  const tail = model.split('/').pop() || model
  return tail.length > 18 ? tail.slice(0, 17) + '…' : tail
}
