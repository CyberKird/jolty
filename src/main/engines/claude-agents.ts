// What the agents of a Claude chat do while they work, told on the call that started each one (AgentNote): Claude Code reports a task
// per agent (started, progress, ended) and sends the agent's own messages with the id of that call. Nothing is read from the disk.
import type { AgentNote } from '@shared/agent-cards'
import { agentCall, ANSWER_MAX } from '@shared/agent-cards'
import { oneLine, type AgentState } from '@shared/agents'
import type { ChatItem } from '@shared/types'
import { claudeToolTitle, truncate } from './format'

type Tool = Extract<ChatItem, { kind: 'tool' }>
type Block = { type: string; [k: string]: unknown }

/** The task messages of the SDK, as far as they are read here. */
export interface TaskMessage {
  subtype: string
  task_id: string
  tool_use_id?: string
  is_backgrounded?: boolean
  status?: string
  usage?: { total_tokens?: number; tool_uses?: number }
  summary?: string
  patch?: { status?: string; is_backgrounded?: boolean }
}

/** Many agents at work tell about every step: a card changes at most this often, its end at once. */
const EVERY_MS = 1000

interface Followed {
  item: Tool
  at: number
  timer?: ReturnType<typeof setTimeout>
  /** its last words so far */
  said?: string
}

const ENDS: Record<string, AgentState> = { completed: 'done', failed: 'failed', stopped: 'stopped', killed: 'stopped' }

export class ClaudeAgents {
  private calls = new Map<string, Followed>()
  /** task id -> the call that started it */
  private tasks = new Map<string, string>()

  constructor(private emit: (item: ChatItem) => void) {}

  /** A tool call of the chat: followed when it starts an agent. */
  call(item: Tool): void {
    const c = agentCall(item)
    if (c && (c.kind === 'agent' || c.kind === 'workflow')) this.calls.set(item.id, { item, at: 0 })
  }

  /** The answer of the call has come: a background agent goes on. */
  answered(item: Tool): void {
    const f = this.calls.get(item.id)
    if (!f) return
    f.item = item
    // an agent sent to the background answers its call at once with how to follow it; a Workflow always does
    const launched = item.status === 'done' && (/^Async agent launched/i.test(item.output ?? '') || item.name === 'Workflow')
    if (launched) item.agent = { state: 'running', ...item.agent, background: true }
    else this.forget(item.id)
  }

  task(m: TaskMessage): void {
    const id = m.tool_use_id ?? this.tasks.get(m.task_id)
    const f = id ? this.calls.get(id) : undefined
    if (!id || !f) return
    this.tasks.set(m.task_id, id)
    const numbers = m.usage ? { tokens: m.usage.total_tokens, tools: m.usage.tool_uses } : {}
    const end = ENDS[(m.subtype === 'task_updated' ? m.patch?.status : m.subtype === 'task_notification' ? m.status : undefined) ?? '']
    if (m.subtype === 'task_started') return this.note(id, { key: m.task_id, state: 'running', now: undefined, ...(m.is_backgrounded ? { background: true } : {}) }, true)
    if (end) {
      const background = f.item.agent?.background
      this.note(id, { ...numbers, state: end, endedAt: Date.now(), now: undefined, ...(background && f.said ? { answer: truncate(f.said, ANSWER_MAX) } : {}) }, true)
      // the usage comes with the notification, after the update that says it ended
      if (m.subtype === 'task_notification' && f.item.status !== 'running') this.forget(id)
      return
    }
    if (m.patch?.is_backgrounded) return this.note(id, { background: true }, true)
    if (m.usage) this.note(id, numbers)
  }

  /** A message of an agent itself: `parent` is the call that started it (an agent of an agent names a call that is not of this chat). */
  message(parent: string, message: unknown): void {
    const f = this.calls.get(parent)
    if (!f) return
    const m = (message ?? {}) as { model?: unknown; content?: unknown }
    const blocks = (Array.isArray(m.content) ? m.content : []) as Block[]
    const model = typeof m.model === 'string' && m.model !== '<synthetic>' ? { model: m.model } : {}
    for (const b of blocks) {
      if (b.type === 'tool_use') {
        const input = (b.input && typeof b.input === 'object' ? b.input : {}) as Record<string, unknown>
        this.note(parent, { ...model, now: oneLine(claudeToolTitle(String(b.name ?? ''), input)) })
      } else if (b.type === 'text' && String(b.text ?? '').trim()) {
        f.said = String(b.text)
        this.note(parent, { ...model, now: oneLine(f.said) })
      } else if (model.model) this.note(parent, model)
    }
  }

  /** The process is gone: nothing it ran goes on. */
  end(): void {
    for (const [id, f] of this.calls) if (f.item.agent?.state === 'running') this.note(id, { state: 'stopped', endedAt: Date.now(), now: undefined }, true)
    for (const id of [...this.calls.keys()]) this.forget(id)
    this.tasks.clear()
  }

  private forget(id: string): void {
    clearTimeout(this.calls.get(id)?.timer)
    this.calls.delete(id)
  }

  private note(id: string, patch: AgentNote, now = false): void {
    const f = this.calls.get(id)
    if (!f) return
    const was = f.item.agent
    // what comes late from an agent that has ended does not start it again
    if (was?.state && was.state !== 'running' && (patch.state === undefined || patch.state === 'running')) patch = { ...patch, state: was.state, now: undefined }
    const next = { ...was, ...patch }
    if (was && Object.entries(next).every(([k, v]) => was[k as keyof AgentNote] === v)) return
    // the engine session keeps this same object for the answer of the call
    f.item.agent = next
    if (now) return this.send(f)
    f.timer ??= setTimeout(() => this.send(f), Math.max(0, f.at + EVERY_MS - Date.now()))
  }

  private send(f: Followed): void {
    clearTimeout(f.timer)
    f.timer = undefined
    f.at = Date.now()
    this.emit({ ...f.item })
  }
}
