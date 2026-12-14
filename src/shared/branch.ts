// Going back to one of the user's own messages: Fork (a new chat from there), Undo (this chat goes back there), Edit (Undo, then the
// changed text goes out). What is cut, what the confirm step says, and where the engine's own conversation is cut.
import type { ChatItem } from './types'
import { tr } from './i18n'

export interface BranchCut {
  /** everything before the message: what stays */
  keep: ChatItem[]
  /** the message and everything after it */
  dropped: ChatItem[]
  /** the message's own text, to put back in the box or the editor */
  text: string
  /** user messages that stay: the message is the user message with this index (0-based) */
  keepPrompts: number
  /** user messages in the whole chat */
  totalPrompts: number
}

/** Splits the chat right before the user message `itemId`. */
export function cutBefore(items: ChatItem[], itemId: string): BranchCut {
  const at = items.findIndex((i) => i.id === itemId)
  const target = items[at]
  if (!target || target.kind !== 'user') throw new Error(tr("Mesajul nu mai există în conversație."))
  const prompts = (list: ChatItem[]): number => list.reduce((n, i) => n + (i.kind === 'user' ? 1 : 0), 0)
  const keep = items.slice(0, at)
  return { keep, dropped: items.slice(at), text: target.text, keepPrompts: prompts(keep), totalPrompts: prompts(items) }
}

export interface DropSummary {
  /** messages (the user's and the model's) that go away, the chosen one included */
  messages: number
  /** files the dropped part changed, as far as the transcript shows */
  files: string[]
}

export function dropSummary(dropped: ChatItem[]): DropSummary {
  const messages = dropped.filter((i) => (i.kind === 'user' || i.kind === 'assistant') && i.text.trim()).length
  const files = new Map<string, string>()
  for (const i of dropped) if (i.kind === 'tool' && i.status !== 'error') for (const d of i.diffs || []) files.set(d.path.replace(/\\/g, '/').toLowerCase(), d.path)
  return { messages, files: [...files.values()] }
}

/** Over this many messages, going back asks first. */
export const CONFIRM_MESSAGES = 6

/** A small confirm comes first when files would change or a long stretch of the chat would go. */
export const needsConfirm = (s: DropSummary, restorable = 0): boolean => s.files.length > 0 || restorable > 0 || s.messages > CONFIRM_MESSAGES

/**
 * Where to cut the engine's own conversation so it ends right before Jolty's user message number `keep` (0-based) of `total`.
 * `entries` is the engine's history in order; `prompts` says how many user prompts begin in each entry (a Claude Code message: 0 or 1,
 * a Codex turn: how many it holds). Returns the id of the last entry to keep, '' when nothing comes before the message, and undefined
 * when the history does not split there (the counts disagree, or the message shares a turn with an earlier one).
 */
export function cutPoint(entries: { id: string; prompts: number }[], keep: number, total: number): string | undefined {
  const count = entries.reduce((n, e) => n + e.prompts, 0)
  // a chat imported with older history can hold more prompts in the engine than Jolty shows; fewer means the two do not line up
  if (count < total || keep < 0 || keep >= total) return undefined
  const target = keep + (count - total)
  let seen = 0
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]
    if (!e.prompts) continue
    if (seen === target) return i === 0 ? '' : entries[i - 1].id
    if (seen + e.prompts > target) return undefined
    seen += e.prompts
  }
  return undefined
}

/** "Acum", then minutes, then the clock time (with the day once it is not today). */
export function msgTime(at: number, now: number, locale: string): string {
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 60) return tr("Acum")
  if (s < 3600) return tr("{n} min", { n: Math.floor(s / 60) })
  const d = new Date(at)
  const clock = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  if (new Date(now).toDateString() === d.toDateString()) return clock
  return `${d.toLocaleDateString(locale, { day: 'numeric', month: 'short' })}, ${clock}`
}
