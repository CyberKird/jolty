// Is the next message to this chat an expensive one? An engine keeps a conversation in its provider's prompt cache for a limited
// time. After that the next message makes the model read the whole context again at full price (writing it back to the cache costs
// 1.25 to 2 times the plain input price, a cached read a tenth of it). Pure, so the rules are testable; the numbers come from the
// engine (ChatContext in types.ts), never from a guess.
import type { AppSettings, ChatContext, SessionMeta } from './types'

const HOUR = 3600e3

/**
 * From how many tokens the chat is worth a question. A new chat is not free either: Claude Code sends 40 to 60 thousand tokens of its
 * own (instructions, tools, the user's CLAUDE.md and memory) plus a brief of a few thousand. At 150k the new chat costs under half of
 * going on, and the gap only grows; much below it the saving is small next to losing the details the model still has in front of it.
 */
export const COSTLY_TOKENS = 150_000
export const COSTLY_CHOICES = [100_000, 150_000, 200_000, 300_000, 500_000]

export type CostlySettings = Pick<AppSettings, 'costlyChats' | 'costlyChatTokens'>

export const costlyFrom = (s: CostlySettings | undefined): number => {
  const n = s?.costlyChatTokens
  return typeof n === 'number' && Number.isFinite(n) && n >= 20_000 ? n : COSTLY_TOKENS
}

export interface ResumeCost {
  /** tokens the model reads again */
  used: number
  /** since the last call (ms) */
  idle: number
}

/** When the cache of this chat ends (ms since the epoch); undefined when the engine never said how long it keeps it. */
export const cacheEnds = (ctx: ChatContext | undefined): number | undefined => (ctx?.ttl && ctx.at ? ctx.at + ctx.ttl : undefined)

/** A big chat whose cache is gone: what the quiet mark in the header shows. Silent wherever it cannot be known. */
export function resumeCost(m: Pick<SessionMeta, 'ctx'> | undefined, s: CostlySettings | undefined, now = Date.now()): ResumeCost | undefined {
  const ends = cacheEnds(m?.ctx)
  if (!s || s.costlyChats === false || !m?.ctx || ends === undefined || now <= ends || m.ctx.used < costlyFrom(s)) return undefined
  return { used: m.ctx.used, idle: now - m.ctx.at }
}

/**
 * The same, when the person should be asked before the message goes. Not in a chat they muted, not twice in one pause, and not in one
 * that cannot be left for another: a temporary or side chat, a session a lead started and waits for.
 */
export function resumeAsk(m: Pick<SessionMeta, 'ctx' | 'temporary' | 'sideOf' | 'parentId' | 'resumeAsk'> | undefined, s: CostlySettings | undefined, now = Date.now()): ResumeCost | undefined {
  if (!m || m.temporary || m.sideOf || m.parentId || m.resumeAsk?.muted) return undefined
  const cost = resumeCost(m, s, now)
  const chose = m.resumeAsk?.continuedAt
  if (!cost || !chose) return cost
  // they chose to go on here: that holds for this pause, and with a 5 minute cache a short break does not ask again
  return chose < m.ctx!.at && cost.idle > HOUR ? cost : undefined
}

/** "3 hours", "2 days", in the words of the language. */
export function pauseText(ms: number, locale: string): string {
  const [n, unit] = ms < HOUR ? [ms / 60e3, 'minute'] : ms < 48 * HOUR ? [ms / HOUR, 'hour'] : [ms / (24 * HOUR), 'day']
  return new Intl.NumberFormat(locale, { style: 'unit', unit: unit as string, unitDisplay: 'long', maximumFractionDigits: 0 }).format(Math.max(1, Math.floor(n as number)))
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** How long the provider keeps what this call wrote to its cache; undefined when the call wrote nothing or the provider does not say. */
export function cacheTtl(usage: any): number | undefined {
  const w = usage?.cache_creation
  if (Number(w?.ephemeral_1h_input_tokens) > 0) return HOUR
  if (Number(w?.ephemeral_5m_input_tokens) > 0) return 5 * 60e3
  return undefined
}

/** The size of the conversation after a call: everything it read, and what it answered. */
export const contextOf = (u: any): number => (u?.input_tokens ?? 0) + (u?.cache_read_input_tokens ?? 0) + (u?.cache_creation_input_tokens ?? 0) + (u?.output_tokens ?? 0)

/**
 * The last call of a Claude Code conversation, from the end of its own file: for chats from before Jolty kept this, and for those that
 * went on in a terminal. `whole`: the text starts at the beginning of the file, so its first line is not a cut one.
 */
export function lastClaudeCall(tail: string, whole = false): ChatContext | undefined {
  const lines = tail.split('\n')
  if (!whole) lines.shift()
  let last: ChatContext | undefined
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]
    if (!l.includes('"usage"') && !l.includes('"compact_boundary"')) continue
    let d: any
    try {
      d = JSON.parse(l)
    } catch {
      continue
    }
    if (d.isSidechain) continue
    const at = Date.parse(d.timestamp)
    if (!Number.isFinite(at)) continue
    if (d.type === 'system' && d.subtype === 'compact_boundary') {
      if (last) return last
      // compacted and nothing said since: only the summary is left
      const used = Number(d.compactMetadata?.postTokens)
      return used > 0 ? { used, at } : undefined
    }
    if (d.type !== 'assistant' || !d.message?.usage) continue
    const used = contextOf(d.message.usage)
    if (!used) continue
    last ??= { used, at }
    // a call that only read the cache does not say its lifetime: the one before it does
    const ttl = cacheTtl(d.message.usage)
    if (ttl) return { ...last, ttl }
  }
  return last
}
