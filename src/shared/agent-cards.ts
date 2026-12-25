// The agents a chat starts, as the cards of the conversation show them (AgentCards.tsx): which tool calls start one, what is known about
// it, and the state the card is in. Only agents that work inside the chat's own turn: a subagent (Claude Code's Agent, Codex's spawn,
// OpenCode's task, Hermes' delegation) or a Workflow with agents of its own. The sessions a chat starts (start_session) are conversations
// of their own, listed in the sidebar, and a question to another model (ask_model) is a tool: neither is an agent here.
// The note on the call (AgentNote) is written while the agent works and saved with the conversation, so an old chat says the same.
import type { AgentInfo, AgentState } from './agents'
import type { ChatItem } from './types'

type Tool = Extract<ChatItem, { kind: 'tool' }>

/** What Jolty has seen of the agent a call started. */
export interface AgentNote {
  /** the engine's own id of it: Claude Code's agent id, Codex's thread id, OpenCode's session id */
  key?: string
  state?: AgentState
  /** it goes on after its call has answered: the end of the call is not the end of the agent */
  background?: boolean
  name?: string
  model?: string
  startedAt?: number
  endedAt?: number
  /** what it is doing, one line */
  now?: string
  /** when it began doing that: a step that takes long shows its own time */
  nowAt?: number
  /** tool calls so far */
  tools?: number
  tokens?: number
  /** its last words, when the call itself does not bring them (a background agent) */
  answer?: string
}

export type AgentCallKind = 'agent' | 'workflow'

export interface AgentCall {
  kind: AgentCallKind
  /** what it was asked to do, short; '' when the call does not say */
  label: string
  prompt?: string
  /** the kind of agent: Explore, general-purpose, a custom one */
  type?: string
  model?: string
  /** the Workflow run, for its agents */
  runId?: string
  /** the engine's id of the agent, when the answer of the call names it */
  key?: string
}

/** The last words an agent leaves in the saved chat are cut here. */
export const ANSWER_MAX = 20_000

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
/** The first line of a prompt that says something, without Markdown marks: the name of an agent that has none. */
export function firstLine(prompt: string, max = 80): string {
  const line = prompt.split('\n').map((l) => l.replace(/^[\s#>*-]+/, '').trim()).find(Boolean) ?? ''
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line
}

const DELEGATE = /^delegate(?::\s*(.*)| batch \((.*)\)| task)$/i

function read(item: Tool): AgentCall | undefined {
  const i = (item.input && typeof item.input === 'object' ? item.input : {}) as Record<string, unknown>
  const prompt = text(i.prompt) || undefined
  if (item.name === 'Workflow') {
    const script = text(i.script)
    const named = /\bname:\s*(['"`])(.+?)\1/.exec(script)?.[2]
    return { kind: 'workflow', label: text(i.description) || text(i.name) || named || text(i.scriptPath).split(/[\\/]/).pop() || '', runId: /\bwf_[A-Za-z0-9-]{1,64}/.exec(item.output || '')?.[0] }
  }
  // Claude Code, Codex (codex-items.ts names it so) and, by the shape of its input, OpenCode (task, or subagent since version 2)
  const type = text(i.subagent_type) || (prompt && text(i.description) ? text(i.agent) : '')
  if (item.name === 'Task' || item.name === 'Agent' || (type && (prompt || text(i.description))))
    return {
      kind: 'agent',
      label: text(i.description) || firstLine(prompt ?? '') || type,
      prompt,
      type: type || undefined,
      model: text(i.model) || undefined,
      // the id the engine puts into its answer, for a chat saved before Jolty kept it
      key: /\nagentId: ([A-Za-z0-9]{1,64})\b/.exec(item.output || '')?.[1] ?? /<(?:task|subagent) id="([A-Za-z0-9_-]{1,64})"/.exec(item.output || '')?.[1]
    }
  // Hermes sends no input, only a title made of it
  const d = DELEGATE.exec(item.title)
  return d ? { kind: 'agent', label: text(d[1]) || text(d[2]) } : undefined
}

// asked for every tool call of a chat at every streamed token: an item is a new object when it changes, so the answer is kept with it
const known = new WeakMap<object, AgentCall | null>()

/** What a tool call starts, or undefined when it starts no agent. */
export function agentCall(item: ChatItem): AgentCall | undefined {
  if (item.kind !== 'tool') return undefined
  let c = known.get(item)
  if (c === undefined) {
    c = read(item) ?? null
    known.set(item, c)
  }
  return c ?? undefined
}

/** The agent's own words out of the result of its call: what the engine wraps round them for the model goes. */
export function agentAnswer(item: Tool): { text: string; tokens?: number; tools?: number; ms?: number } {
  let t = (item.output ?? '').trim()
  // a background agent answers its call at once with how to follow it, which is for the model
  if (/^Async agent launched/i.test(t)) return { text: item.agent?.answer ?? '' }
  const num = (name: string): number | undefined => {
    const m = new RegExp(`\\b${name}:\\s*(\\d+)`).exec(usage)
    return m ? Number(m[1]) : undefined
  }
  const usage = /<usage>([\s\S]*?)<\/usage>\s*$/.exec(t)?.[1] ?? ''
  t = t.replace(/\s*<usage>[\s\S]*?<\/usage>\s*$/, '').replace(/\s*\nagentId: \S+[^\n]*$/, '')
  if (/^\[Subagent hand-back\]/.test(t)) {
    const [head, ...rest] = t.split('\n')
    // the report is indented under the note about it
    t = rest.join('\n').replace(/^ {2}/gm, '').trim() || head
  }
  t = t.replace(/^<task\b[^>]*>\s*<task_result>\s*/, '').replace(/\s*<\/task_result>(?:\s*<\/task>)?\s*$/, '')
  return { text: t.trim() || item.agent?.answer || '', tokens: num('(?:subagent_|total_)tokens'), tools: num('tool_uses'), ms: num('duration_ms') }
}

export type CardState = AgentState | 'waiting'

/**
 * The state of a card. The note says it; a chat saved before Jolty kept notes goes by its call and by the engine's own files (`file`),
 * and there nothing runs unless the chat itself does (`live`).
 */
export function cardState(item: Tool, o: { live: boolean; waiting?: boolean; file?: Pick<AgentInfo, 'state'> }): CardState {
  let s = item.agent?.state
  if (!s) {
    s = item.status === 'running' ? 'running' : item.status === 'error' ? 'failed' : (o.file?.state ?? 'done')
    if (s === 'running' && !o.live) s = o.file && o.file.state !== 'running' ? o.file.state : 'stopped'
  }
  return s === 'running' && o.waiting ? 'waiting' : s
}

/**
 * The times and the end of an agent whose engine says only that its call started and ended: kept as the call goes by.
 * `old` is the same call as it was before this event.
 */
export function stampAgent(old: ChatItem | undefined, item: ChatItem, now: number): ChatItem {
  if (item.kind !== 'tool' || agentCall(item) === undefined) return item
  const was = old?.kind === 'tool' ? old.agent : undefined
  const n: AgentNote = { ...was, ...item.agent }
  if (n.now && n.now !== was?.now) n.nowAt = now
  // a call first heard of when it was over (imported, replayed) has no times to keep
  if (item.status === 'running' && n.startedAt === undefined) n.startedAt = now
  if (item.status === 'running') n.state ??= 'running'
  else if (item.status === 'error' && was?.state === 'stopped') n.state = 'stopped'
  else if (!n.background && (n.state === undefined || n.state === 'running')) {
    n.state = item.status === 'error' ? 'failed' : 'done'
    if (n.startedAt !== undefined) n.endedAt ??= now
  }
  return { ...item, agent: n }
}

/** The call with its agent stopped, if it still ran: the user pressed Stop, or the engine that ran it is gone. */
export function stopAgent<T extends ChatItem>(item: T, now?: number): T {
  if (item.kind !== 'tool' || item.agent?.state !== 'running') return item
  return { ...item, agent: { ...item.agent, state: 'stopped', now: undefined, ...(now ? { endedAt: now } : {}) } }
}

export interface GroupCounts {
  total: number
  running: number
  waiting: number
  failed: number
  stopped: number
  done: number
}

export function countStates(states: readonly CardState[]): GroupCounts {
  const n: GroupCounts = { total: states.length, running: 0, waiting: 0, failed: 0, stopped: 0, done: 0 }
  for (const s of states) n[s]++
  return n
}
