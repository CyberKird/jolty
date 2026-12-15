// One agent's Claude Code transcript (agent-<id>.jsonl) turned into chat items, fed a chunk at a time as the file grows.
// Every item carries the revision it last changed in, so a reader asks only for what changed since it last looked.
// Pure: no disk, no Electron (main/agents.ts reads the bytes).
import type { ChatItem } from '@shared/types'
import { LineSplitter, oneLine, parseLine } from '@shared/agents'
import { claudeToolDiffs, claudeToolTitle, toolResultImages, toolResultText, truncate } from './engines/format'

type Block = { type: string; [k: string]: unknown }
type Tool = Extract<ChatItem, { kind: 'tool' }>

/** A tool result longer than this is cut (the chat folds long output again under "show all"). */
export const OUTPUT_MAX = 12_000
/** Images larger than this (base64 characters) stay out: a screenshot an agent looked at can be megabytes. */
const IMAGE_MAX = 700_000
const TEXT_MAX = 60_000

function blocks(message: unknown): Block[] {
  const content = (message as { content?: unknown })?.content
  if (typeof content === 'string') return [{ type: 'text', text: content }]
  return Array.isArray(content) ? (content.filter((b) => b && typeof b === 'object') as Block[]) : []
}

const ms = (t: unknown): number | undefined => {
  const n = typeof t === 'string' ? Date.parse(t) : NaN
  return Number.isFinite(n) ? n : undefined
}

export class AgentTranscript {
  readonly items: ChatItem[] = []
  /** revision each item last changed in, by index */
  readonly revs: number[] = []
  rev = 0
  startedAt?: number
  lastAt?: number
  /** the last model message ended its turn and nothing came after it */
  ended = false
  now?: string
  nowKind?: 'tool' | 'text' | 'thinking'
  /** its last words (the answer of a finished agent) */
  said?: string
  private lines = new LineSplitter()
  private tools = new Map<string, number>()
  private ids = new Set<string>()

  push(chunk: string): void {
    const lines = this.lines.push(chunk)
    if (!lines.length) return
    this.rev++
    for (const line of lines) this.line(parseLine(line))
  }

  private add(item: ChatItem): void {
    // the same message can be written twice (a retried request): keep one
    if (this.ids.has(item.id)) return
    this.ids.add(item.id)
    this.items.push(item)
    this.revs.push(this.rev)
  }

  private line(o: Record<string, unknown> | undefined): void {
    if (!o) return
    const type = o.type
    if (type !== 'user' && type !== 'assistant') return
    const at = ms(o.timestamp)
    if (at) {
      this.startedAt ??= at
      this.lastAt = at
    }
    const uuid = typeof o.uuid === 'string' ? o.uuid : `l${this.items.length}`
    const message = o.message as { stop_reason?: unknown } | undefined
    const list = blocks(message)
    if (type === 'assistant') this.ended = message?.stop_reason === 'end_turn' && !list.some((b) => b.type === 'tool_use')
    else this.ended = false
    list.forEach((b, i) => {
      const id = `${uuid}:${i}`
      if (type === 'user') {
        if (b.type === 'text') {
          const text = String(b.text ?? '')
          // the reminders Claude Code adds to every prompt are not the prompt
          if (!text.trim() || /^\s*<system-reminder>/.test(text)) return
          this.add({ kind: 'user', id, text: truncate(text, TEXT_MAX), at })
        } else if (b.type === 'tool_result') this.result(b)
      } else if (b.type === 'text' && String(b.text ?? '').trim()) {
        const text = String(b.text)
        this.add({ kind: 'assistant', id, text: truncate(text, TEXT_MAX) })
        this.now = oneLine(text)
        this.nowKind = 'text'
        this.said = this.now
      } else if (b.type === 'thinking' && String(b.thinking ?? '').trim()) {
        const text = String(b.thinking)
        this.add({ kind: 'reasoning', id, text: truncate(text, TEXT_MAX) })
        this.now = oneLine(text)
        this.nowKind = 'thinking'
      } else if (b.type === 'tool_use') {
        const name = String(b.name ?? 'tool')
        const input = (b.input && typeof b.input === 'object' ? b.input : {}) as Record<string, unknown>
        const toolId = String(b.id ?? id)
        const title = claudeToolTitle(name, input)
        this.add({ kind: 'tool', id: toolId, name, title, status: 'running', command: name === 'Bash' ? String(input.command ?? '') : undefined, input, diffs: claudeToolDiffs(name, input) })
        this.tools.set(toolId, this.items.length - 1)
        this.now = oneLine(title)
        this.nowKind = 'tool'
      }
    })
  }

  private result(b: Block): void {
    const at = this.tools.get(String(b.tool_use_id))
    if (at === undefined) return
    const t = this.items[at] as Tool
    const images = toolResultImages(b.content)?.filter((src) => src.length <= IMAGE_MAX).slice(0, 3)
    this.items[at] = { ...t, status: b.is_error ? 'error' : 'done', output: truncate(toolResultText(b.content), OUTPUT_MAX), images: images?.length ? images : undefined }
    this.revs[at] = this.rev
  }

  /** Items in [from, to) changed after `since`. */
  changed(from: number, to: number, since: number): { i: number; item: ChatItem }[] {
    const out: { i: number; item: ChatItem }[] = []
    for (let i = Math.max(0, from); i < Math.min(to, this.items.length); i++) if (this.revs[i] > since) out.push({ i, item: this.items[i] })
    return out
  }
}
