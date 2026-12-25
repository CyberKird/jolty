import { randomUUID } from 'crypto'
import type { ChatEvent, ChatItem, FileDiff } from '@shared/types'
import { tr } from '@shared/i18n'
import { agentCall, type AgentNote } from '@shared/agent-cards'
import { oneLine } from '@shared/agents'

export type AcpObject = Record<string, any>
export const object = (value: unknown): AcpObject => value && typeof value === 'object' && !Array.isArray(value) ? value as AcpObject : {}
export const list = (value: unknown): AcpObject[] => Array.isArray(value) ? value.map(object) : []
export const str = (value: unknown): string => typeof value === 'string' ? value : ''
export const count = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0

export function toolDiffs(content: unknown): FileDiff[] {
  return list(content).filter((c) => c.type === 'diff' && typeof c.path === 'string' && typeof c.newText === 'string').map((c) => ({
    path: c.path,
    kind: c.oldText == null ? 'add' : 'update',
    diff: `--- ${c.path}\n+++ ${c.path}\n` + (typeof c.oldText === 'string' ? c.oldText.split('\n').map((s: string) => `-${s}`).join('\n') + '\n' : '') + c.newText.split('\n').map((s: string) => `+${s}`).join('\n')
  }))
}

function contentText(value: unknown): string {
  return list(value).map((c) => c.type === 'content' ? str(object(c.content).text) : '').filter(Boolean).join('\n')
}

/** OpenCode sends what its agents do inside the chat that started them, marked with this; it is not the chat's own words or tools. */
const CHILD = 'opencode/child-session'
const EVERY_MS = 1000

interface Child {
  /** the call of the chat that started it (or the agent it belongs to) */
  toolId: string
  events: AcpEvents
  items: ChatItem[]
}

/** Folds partial ACP tool updates and adjacent streamed chunks into Jolty's transcript. */
export class AcpEvents {
  private tools = new Map<string, AcpObject>()
  private chunk?: { id: string; kind: string; text: string }
  /** the agent's own slash commands, without the slash */
  commands = new Set<string>()
  constructor(private sessionId: string, private emit: (event: ChatEvent) => void, private agent = 'Hermes') {}

  private children = new Map<string, Child>()
  private timers = new Map<string, ReturnType<typeof setTimeout>>()

  reset(): void {
    this.chunk = undefined
    for (const t of this.timers.values()) clearTimeout(t)
    this.timers.clear()
    this.children.clear()
    this.tools.clear()
  }

  /** What an agent of the turn under way has done so far; undefined once it is over (its own conversation says it then). */
  agentItems(key: string): ChatItem[] | undefined {
    return this.children.get(key)?.items
  }

  /** The agent a tool call belongs to, by the id OpenCode puts before the call's own. */
  agentOf(toolCallId: string): string | undefined {
    const id = toolCallId.split(':')[0]
    return this.children.has(id) ? this.keyOf(this.children.get(id)!.toolId) : undefined
  }

  private keyOf(toolId: string): string | undefined {
    return (this.tools.get(toolId)?.agentNote as AgentNote | undefined)?.key
  }

  private child(who: AcpObject, u: AcpObject): void {
    const id = str(who.id)
    if (!id) return
    let c = this.children.get(id)
    if (!c) {
      // an agent of an agent counts for the one the chat started; else the call still without its agent, by its name when there are several
      const free = [...this.tools].filter(([, t]) => t.savedItem && agentCall(t.savedItem)?.kind === 'agent' && t.status !== 'completed' && t.status !== 'failed' && !t.agentNote?.key)
      const title = str(who.title)
      const own = free.find(([, t]) => { const l = agentCall(t.savedItem)?.label; return Boolean(l && title.startsWith(l)) }) ?? free[0]
      const toolId = this.children.get(str(who.parentID))?.toolId ?? own?.[0]
      if (!toolId) return
      const items: ChatItem[] = []
      c = { toolId, items, events: new AcpEvents(id, (e) => collectHistory(items, e), this.agent) }
      this.children.set(id, c)
      if (!this.keyOf(toolId)) this.note(toolId, { key: id }, true)
    }
    const { _meta: _, ...plain } = u
    if (typeof plain.toolCallId === 'string') plain.toolCallId = plain.toolCallId.replace(`${id}:`, '')
    const title = str(who.title)
    if (title && typeof plain.title === 'string') plain.title = plain.title.replace(`${title}: `, '')
    c.events.update(plain)
    const last = c.items.at(-1)
    const now = last?.kind === 'tool' ? last.title : last && 'text' in last ? last.text : ''
    const was = this.tools.get(c.toolId)?.agentNote as AgentNote | undefined
    this.note(c.toolId, { ...(now.trim() ? { now: oneLine(now) } : {}), ...(u.sessionUpdate === 'tool_call' ? { tools: (was?.tools ?? 0) + 1 } : {}) })
  }

  private note(toolId: string, patch: AgentNote, at = false): void {
    const t = this.tools.get(toolId)
    if (!t) return
    t.agentNote = { ...t.agentNote, ...patch }
    const send = (): void => {
      clearTimeout(this.timers.get(toolId))
      this.timers.delete(toolId)
      if (t.savedItem) this.emit({ type: 'item', sessionId: this.sessionId, item: { ...t.savedItem, agent: t.agentNote } })
    }
    if (at) send()
    else if (!this.timers.has(toolId)) this.timers.set(toolId, setTimeout(send, EVERY_MS))
  }

  /** tool calls the agent has started and not finished */
  running(): number {
    return [...this.tools.values()].filter((t) => t.status !== 'completed' && t.status !== 'failed').length
  }

  update(update: unknown): void {
    const u = object(update)
    const type = str(u.sessionUpdate)
    const who = object(u._meta)[CHILD]
    if (who) return this.child(object(who), u)
    if (type === 'available_commands_update') {
      this.commands = new Set(list(u.availableCommands).map((c) => str(c.name).replace(/^\//, '')).filter(Boolean))
      return
    }
    if (['agent_message_chunk', 'agent_thought_chunk', 'user_message_chunk'].includes(type)) {
      const text = str(object(u.content).text)
      if (!text) return
      const kind = type === 'agent_message_chunk' ? 'assistant' : type === 'agent_thought_chunk' ? 'reasoning' : 'user'
      if (this.chunk?.kind !== kind) this.chunk = { id: randomUUID(), kind, text: '' }
      this.chunk.text += text
      if (kind === 'user') this.emit({ type: 'item', sessionId: this.sessionId, item: { kind, id: this.chunk.id, text: this.chunk.text } })
      else this.emit({ type: 'delta', sessionId: this.sessionId, kind, itemId: this.chunk.id, delta: text })
      return
    }
    if (type === 'tool_call' || type === 'tool_call_update') {
      this.chunk = undefined
      const id = str(u.toolCallId)
      if (!id) return
      const defined = Object.fromEntries(Object.entries(u).filter(([, v]) => v !== undefined && v !== null))
      const merged = { ...this.tools.get(id), ...defined }
      this.tools.set(id, merged)
      const latestDiffs = toolDiffs(merged.content)
      const diffs = latestDiffs.length ? latestDiffs : merged.savedDiffs || []
      merged.savedDiffs = diffs
      const latestDrafts = list(merged.content).filter((c) => c.type === 'diff' && typeof c.newText === 'string')
      if (latestDrafts.length) merged.savedDrafts = latestDrafts
      const output = contentText(merged.content) || (typeof merged.rawOutput === 'string' ? merged.rawOutput : merged.rawOutput == null ? '' : JSON.stringify(merged.rawOutput))
      const input = object(merged.rawInput)
      const item: ChatItem = {
        kind: 'tool', id, name: str(merged.kind) || this.agent, title: str(merged.title) || tr("Unealtă {agent}", { agent: this.agent }),
        status: merged.status === 'completed' ? 'done' : merged.status === 'failed' ? 'error' : 'running',
        input: merged.rawInput, output, diffs,
        command: merged.kind === 'execute' ? str(input.command) || output.match(/(?:^|\n)\$ (.+)/)?.[1] || merged.savedCommand : undefined
      }
      merged.savedCommand = item.command
      // the call of an agent carries what the agent has done; once it is over nothing is told any more
      if (merged.agentNote) {
        const over = item.status !== 'running'
        if (over) {
          clearTimeout(this.timers.get(id))
          this.timers.delete(id)
          merged.agentNote = { ...merged.agentNote, now: undefined }
        }
        item.agent = merged.agentNote
      }
      merged.savedItem = item
      this.emit({ type: 'item', sessionId: this.sessionId, item })
      for (const c of merged.savedDrafts || []) {
        if (c.type === 'diff' && typeof c.newText === 'string') this.emit({ type: 'draft', sessionId: this.sessionId, toolId: id, name: item.title, path: str(c.path), content: c.newText, done: item.status !== 'running' })
      }
    } else if (type === 'plan') {
      this.emit({ type: 'plan', sessionId: this.sessionId, steps: list(u.entries).map((e) => ({ text: str(e.content), status: e.status === 'completed' ? 'done' : e.status === 'in_progress' ? 'active' : 'pending' })) })
    } else if (type === 'usage_update') {
      this.emit({ type: 'context', sessionId: this.sessionId, used: count(u.used), window: count(u.size) || undefined })
    }
  }
}

export function collectHistory(items: ChatItem[], event: ChatEvent): void {
  if (event.type === 'item') {
    const i = items.findIndex((x) => x.id === event.item.id)
    if (i < 0) items.push(event.item)
    else items[i] = event.item
  } else if (event.type === 'delta') {
    const item = items.find((x) => x.id === event.itemId)
    if (item && (item.kind === 'assistant' || item.kind === 'reasoning')) item.text += event.delta
    else items.push({ kind: event.kind, id: event.itemId, text: event.delta })
  }
}
