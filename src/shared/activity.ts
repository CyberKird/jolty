import { agentCall } from './agent-cards'
import { tr, trn } from './i18n'
import { toolKind, toolLabel } from './steps'
import type { ChatItem } from './types'

type Tool = Extract<ChatItem, { kind: 'tool' }>

export type ActivityKind = 'think' | 'answer' | 'run' | 'read' | 'edit' | 'write' | 'search' | 'web' | 'agent' | 'plan' | 'tool' | 'background' | 'sessions' | 'approval' | 'question' | 'compact'

/**
 * What a running turn is doing, in plain words: the one source for the Live panel's big phrase and the working line above the
 * composer, so the two never disagree.
 */
export interface Activity {
  kind: ActivityKind
  /** the words alone: "Rulează comanda" (the phone falls back to this when the full one does not fit) */
  head: string
  /** what it works on: a command, a file, a query (one line, may be long: the line ends it with an ellipsis) */
  detail?: string
  /** the item the activity is about, so a step that runs long can show its own time */
  step?: string
  /** what the agent it runs does right now: shown after the words, not part of them (it changes every second or two) */
  live?: string
}

export interface ActivityInput {
  items: readonly ChatItem[]
  /** the first request the chat waits on: an approval card or a question card */
  ask?: { question: boolean; title?: string }
  /** the conversation is being compacted: nothing else happens until it is done */
  compacting?: boolean
  /** a file the model is writing right now (streamed tool input) */
  draft?: { name: string; path?: string }
  /** sessions this chat started that are still running */
  children?: number
  /** nothing new arrived in the transcript for a few seconds: a last message is said, not being written */
  quiet?: boolean
}

/** The full line: "Rulează comanda: npm test". */
export function activityText(a: Activity): string {
  return a.detail ? `${a.head}: ${a.detail}` : a.head
}

const oneLine = (s: string, max = 240): string => {
  const line = s.replace(/\s+/g, ' ').trim()
  return line.length > max ? line.slice(0, max - 1) + '…' : line
}
const base = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() || p
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** "jolty-browser" -> "Browser", "claude_ai_Gmail" -> "Gmail": the server an MCP tool belongs to, as a person would name it. */
function serverName(name: string): string | undefined {
  const m = /^mcp__(.+?)__/.exec(name)
  if (!m) return undefined
  const words = m[1].replace(/^(jolty|claude_ai|claude-ai)[-_]/i, '').split(/[-_]+/).filter(Boolean)
  const last = words.length ? words[words.length - 1] : m[1]
  return last.charAt(0).toUpperCase() + last.slice(1)
}

/** A tool started in the background (Claude's Bash or Agent with run_in_background), or a call that waits on one. */
function backgroundOf(t: Tool): string | undefined {
  const i = (t.input || {}) as Record<string, unknown>
  if (i.run_in_background === true) return oneLine(str(i.description) || str(i.command) || toolLabel(t.name), 80)
  return undefined
}

function waitsOnSessions(t: Tool): boolean {
  return /(^|__)wait_for_sessions$/.test(t.name)
}

// The background command of a turn, found once per newest tool call (items are immutable: a call that changes is a new object),
// so the selector that runs on every streamed token walks back over the tail only, never the whole turn again.
const bgOf = new WeakMap<object, string | null>()
function turnBackground(items: readonly ChatItem[], lastTool: number): string | undefined {
  const key = items[lastTool]
  const hit = bgOf.get(key)
  if (hit !== undefined) return hit ?? undefined
  let found: string | null = null
  for (let i = lastTool; i >= 0 && i > lastTool - 2000; i--) {
    const it = items[i]
    if (it.kind === 'user') break
    if (it.kind === 'tool') {
      const bg = backgroundOf(it)
      if (bg) {
        found = bg
        break
      }
    }
  }
  bgOf.set(key, found)
  return found ?? undefined
}

/** The words for one tool call that runs now. */
export function toolActivity(t: Tool): Activity {
  const i = (t.input || {}) as Record<string, unknown>
  const step = t.id
  const kind = toolKind(t.name)
  const title = t.title.replace(/^\$ /, '')
  switch (kind) {
    case 'run': {
      const cmd = str(i.command) || title
      return { kind: 'run', head: tr("Rulează comanda"), detail: cmd ? oneLine(cmd) : undefined, step }
    }
    case 'read':
      return { kind: 'read', head: tr("Citește fișiere"), detail: str(i.file_path) || str(i.notebook_path) ? base(str(i.file_path) || str(i.notebook_path)) : undefined, step }
    case 'edit':
    case 'write': {
      const p = str(i.file_path) || str(i.notebook_path) || t.diffs?.[0]?.path || ''
      return { kind, head: kind === 'edit' ? tr("Editează") : tr("Scrie"), detail: p ? base(p) : undefined, step }
    }
    case 'search':
      return { kind: 'search', head: tr("Caută"), detail: oneLine(str(i.pattern) || str(i.query) || title) || undefined, step }
    case 'web':
      return t.name === 'WebFetch'
        ? { kind: 'web', head: tr("Deschide o pagină"), detail: oneLine(str(i.url)) || undefined, step }
        : { kind: 'web', head: tr("Caută pe web"), detail: oneLine(str(i.query) || title) || undefined, step }
    case 'agent':
      return { kind: 'agent', head: tr("Rulează un subagent"), detail: oneLine(str(i.description)) || undefined, step, live: t.agent?.now }
    case 'plan':
      return { kind: 'plan', head: tr("Planifică"), step }
    default: {
      const server = serverName(t.name)
      return { kind: 'tool', head: tr("Folosește {tool}", { tool: server || toolLabel(t.name) }), detail: server ? oneLine(toolLabel(t.name)) : undefined, step }
    }
  }
}

/** The agents at work now, in the foreground or the background: how many, and what the one that last did something is doing. */
function agentsAtWork(items: readonly ChatItem[]): Activity | undefined {
  let last: Tool | undefined
  let n = 0
  let asked: Tool | undefined
  for (let i = items.length - 1; i >= 0 && i >= items.length - 400; i--) {
    const it = items[i]
    if (it.kind !== 'tool' || it.agent?.state !== 'running') continue
    // a question to another model is not a subagent
    if (agentCall(it)?.kind === 'consult') {
      asked ??= it
      continue
    }
    n++
    if (!last || (it.agent.nowAt ?? 0) > (last.agent?.nowAt ?? 0)) last = it
  }
  if (!last) return asked && { kind: 'agent', head: tr("Întreabă alt model"), detail: agentCall(asked)?.label || undefined, step: asked.id }
  const head = n > 1 ? trn("Rulează {n} subagenți", n, undefined, { many: "Rulează {n} de subagenți" }) : tr("Rulează un subagent")
  return { kind: 'agent', head, detail: agentCall(last)?.label || undefined, live: last.agent?.now, ...(n === 1 ? { step: last.id } : {}) }
}

/**
 * What the running turn is doing now. It looks back from the newest item and stops at the first that decides it, so it is cheap
 * enough for a selector that runs on every streamed token. A question or approval card wins; a file being written comes next; then the
 * newest item: a running call, the thinking, or the answer. When the answer (or a finished call) has gone quiet and the turn still
 * runs, the turn is waiting: on a command it started in the background, on the sessions it started, or on the model.
 */
export function activityOf({ items, ask, compacting, draft, children = 0, quiet = false }: ActivityInput): Activity {
  if (ask) return ask.question ? { kind: 'question', head: tr("Așteaptă răspunsul tău") } : { kind: 'approval', head: tr("Așteaptă acordul"), detail: ask.title ? oneLine(ask.title) : undefined }
  if (compacting) return { kind: 'compact', head: tr("Compactează conversația") }
  if (draft) return { kind: draft.name === 'Write' ? 'write' : 'edit', head: draft.name === 'Write' ? tr("Scrie") : tr("Editează"), detail: draft.path ? base(draft.path) : undefined }
  const waiting = (lastTool: number): Activity | undefined => {
    const agents = agentsAtWork(items)
    if (agents) return agents
    const bg = lastTool >= 0 ? turnBackground(items, lastTool) : undefined
    if (bg) return { kind: 'background', head: tr("Așteaptă o comandă în fundal"), detail: bg }
    if (children > 0) return { kind: 'sessions', head: tr("Așteaptă sesiunile pornite ({n})", { n: children }) }
    return undefined
  }
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]
    if (it.kind === 'user') break
    if (it.kind === 'notice') continue
    if (it.kind === 'tool') {
      if (it.status === 'running') {
        if (waitsOnSessions(it)) return { kind: 'sessions', head: tr("Așteaptă sesiunile pornite ({n})", { n: children }), step: it.id }
        if (/(^|__)(BashOutput|Monitor)$/.test(it.name)) return { kind: 'background', head: tr("Așteaptă o comandă în fundal"), step: it.id }
        return (it.agent && agentsAtWork(items)) || toolActivity(it)
      }
      // a call just ended and nothing came after it yet: the model decides what to do next, or waits on what runs without it
      return (quiet && waiting(i)) || { kind: 'think', head: tr("Se gândește") }
    }
    if (it.kind === 'reasoning') return { kind: 'think', head: tr("Se gândește") }
    if (it.kind === 'assistant') {
      if (!it.text.trim()) continue
      if (!quiet) return { kind: 'answer', head: tr("Scrie răspunsul") }
      let lastTool = -1
      for (let k = i - 1; k >= 0 && items[k].kind !== 'user'; k--)
        if (items[k].kind === 'tool') {
          lastTool = k
          break
        }
      return waiting(lastTool) || { kind: 'think', head: tr("Se gândește") }
    }
  }
  return children > 0 && quiet ? { kind: 'sessions', head: tr("Așteaptă sesiunile pornite ({n})", { n: children }) } : { kind: 'think', head: tr("Se gândește") }
}

/** A step that has run this long shows its own time beside it ("Rulează comanda · 7 min"). */
export const LONG_STEP_MS = 20_000
