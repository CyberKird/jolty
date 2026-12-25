// The agents a Codex chat starts. Each is a thread of its own on the same app-server: its events come with its own thread id, so it is
// listened to here and told on the call that started it (AgentNote). What it asks the user goes to the chat, marked with its id;
// before, nobody listened to these threads and an agent that needed an approval was refused without a word.
import { ANSWER_MAX, type AgentNote } from '@shared/agent-cards'
import { oneLine, type AgentState } from '@shared/agents'
import type { ChatItem } from '@shared/types'
import type { ThreadListener } from './codex-session'
import { codexItem } from './codex-items'
import { truncate } from './format'
import type { RpcRequest } from './jsonrpc'

type Any = any
type Tool = Extract<ChatItem, { kind: 'tool' }>

const EVERY_MS = 1000
const ENDS: Record<string, AgentState> = { completed: 'done', failed: 'failed', interrupted: 'stopped' }

export interface CodexAgentsHost {
  sessions: Map<string, ThreadListener>
  emit(item: ChatItem): void
  /** a request of an agent, answered like one of the chat's own; `agent` says which agent asks */
  request(r: RpcRequest, agent: string): boolean
  /** a request of an agent that was answered elsewhere or is no longer open */
  resolved(p: Any): void
}

class Agent implements ThreadListener {
  turnId?: string
  private at = 0
  private timer?: NodeJS.Timeout
  private said = ''

  constructor(readonly key: string, private item: Tool, private host: CodexAgentsHost, private nested: (item: Any, agent: string) => void, readonly top: string) {}

  get running(): boolean {
    return this.item.agent?.state === 'running'
  }

  /** The call itself changed (it has ended, it knows the model): the note stays. */
  call(item: Tool): Tool {
    this.item = { ...item, agent: { ...item.agent, ...this.item.agent } }
    return this.item
  }

  onNotification(method: string, p: Any): void {
    if (method === 'turn/started') {
      this.turnId = p.turn?.id
      // one that is given more to do works again
      this.note({ state: 'running', startedAt: this.item.agent?.startedAt ?? Date.now(), endedAt: undefined }, true)
    } else if (method === 'item/started') {
      this.nested(p.item, this.top)
      const it = codexItem(p.item)
      if (it?.kind === 'tool') this.note({ now: oneLine(it.title), tools: (this.item.agent?.tools ?? 0) + 1 })
    } else if (method === 'item/completed') {
      if (p.item?.type === 'agentMessage' && p.item.text?.trim()) {
        this.said = String(p.item.text)
        this.note({ now: oneLine(this.said) })
      }
    } else if (method === 'thread/tokenUsage/updated') {
      const tokens = p.tokenUsage?.total?.totalTokens
      if (typeof tokens === 'number') this.note({ tokens })
    } else if (method === 'turn/completed') {
      this.turnId = undefined
      const failed = p.turn?.status === 'failed' ? String(p.turn.error?.message ?? '') : ''
      this.end(ENDS[p.turn?.status] ?? 'done', this.said || failed)
    } else if (method === 'serverRequest/resolved') this.host.resolved(p)
  }

  onRequest(r: RpcRequest): boolean {
    return this.host.request(r, this.top)
  }

  onServerExit(): void {
    this.end('stopped')
  }

  end(state: AgentState, answer?: string): void {
    if (this.running) this.note({ state, endedAt: Date.now(), now: undefined, ...(answer ? { answer: truncate(answer, ANSWER_MAX) } : {}) }, true)
  }

  private note(patch: AgentNote, now = false): void {
    this.item = { ...this.item, agent: { ...this.item.agent, ...patch } }
    // an agent of an agent has no card in the chat: it is only listened to
    if (this.key !== this.top) return
    if (!now) return void (this.timer ??= setTimeout(() => this.send(), Math.max(0, this.at + EVERY_MS - Date.now())))
    this.send()
  }

  private send(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    this.at = Date.now()
    this.host.emit(this.item)
  }

  forget(): void {
    clearTimeout(this.timer)
  }
}

export class CodexAgents {
  private agents = new Map<string, Agent>()

  constructor(private host: CodexAgentsHost) {}

  /** An item of the chat as it goes out: a call that started an agent is followed from here on, with what is known of the agent on it. */
  item(item: ChatItem): ChatItem {
    const key = item.kind === 'tool' && item.name === 'Agent' ? item.agent?.key : undefined
    if (!key || item.kind !== 'tool') return item
    const known = this.agents.get(key)
    if (known) return known.call(item)
    this.follow(key, { ...item, agent: { ...item.agent, state: 'running', startedAt: Date.now() } }, key)
    return this.agents.get(key)!.call(item)
  }

  private follow(key: string, item: Tool, top: string): void {
    const a = new Agent(key, item, this.host, (raw, t) => this.child(raw, t), top)
    this.agents.set(key, a)
    this.host.sessions.set(key, a)
  }

  /** An agent started an agent: what it asks must reach the user too. */
  private child(raw: Any, top: string): void {
    const item = codexItem(raw)
    if (item?.kind === 'tool' && item.agent?.key && !this.agents.has(item.agent.key)) this.follow(item.agent.key, item, top)
  }

  /** The turns under way, to be interrupted with the chat's own. */
  turns(): { threadId: string; turnId: string }[] {
    return [...this.agents.values()].flatMap((a) => (a.turnId ? [{ threadId: a.key, turnId: a.turnId }] : []))
  }

  /** The chat lets go of its thread: the agents' threads are not listened to any more. */
  close(): void {
    for (const [key, a] of this.agents) {
      a.end('stopped')
      a.forget()
      if (this.host.sessions.get(key) === a) this.host.sessions.delete(key)
    }
    this.agents.clear()
  }
}
