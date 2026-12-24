// What a call of Jolty's session tools was about, for a person: which conversations, and what was said to them.
import type { ChatItem } from './types'

export type SessionTool = 'start_session' | 'send_to_session' | 'close_session' | 'wait_for_sessions' | 'read_conversation'

export interface SessionStep {
  tool: SessionTool
  /** the conversations it is about; none for a wait that covers every started session */
  ids: string[]
  /** the title the call itself gave (start_session), known before the session has an id */
  title?: string
  /** the message or brief that was sent */
  prompt?: string
}

// each engine writes the name its own way: mcp__jolty__x (Claude, Gemini), jolty/x (Codex), jolty_x in the title (OpenCode, Hermes)
const NAME = /(?:^|[^a-z])jolty(?:__|_|\s*\/\s*)(start_session|send_to_session|close_session|wait_for_sessions|read_conversation)$/i
const STARTED = /\(id: ([0-9a-f-]{8,})\)/i

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

export function sessionStep(item: Extract<ChatItem, { kind: 'tool' }>): SessionStep | undefined {
  const tool = (NAME.exec(item.name) ?? NAME.exec(item.title))?.[1]?.toLowerCase() as SessionTool | undefined
  if (!tool) return undefined
  const input = (item.input && typeof item.input === 'object' ? item.input : {}) as Record<string, unknown>
  if (tool === 'start_session') {
    const id = STARTED.exec(item.output || '')?.[1]
    return { tool, ids: id ? [id] : [], title: text(input.title) || undefined, prompt: text(input.brief) || undefined }
  }
  if (tool === 'wait_for_sessions') return { tool, ids: Array.isArray(input.ids) ? input.ids.map(text).filter(Boolean) : [] }
  const id = text(input.id)
  return { tool, ids: id ? [id] : [], prompt: tool === 'send_to_session' ? text(input.message) || undefined : undefined }
}
