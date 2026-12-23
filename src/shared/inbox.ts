// "Waiting for you": how the turns that ended while nobody looked ended, and what of it needs the user. Everything comes from what
// Jolty already has (events, transcripts); no model is asked.
import type { ChatItem, PermissionRequest, SessionMeta } from './types'
import { changesOf } from './changes'
import { isLimitError } from './limit-stop'
import { liveRows, type LiveState } from './live'

/** What is kept of a conversation from the moment a turn ends until somebody looks at it. */
export interface TurnOutcome {
  at: number
  /** the message the part nobody has seen starts with: several turns in a row (a lead woken by its sessions) add up */
  from?: string
  /** it did not simply finish: it failed, the account reached its limit, or Jolty closed while it worked */
  end?: 'error' | 'limit' | 'cut'
  why?: string
  /** what the last answer asks the user */
  asks?: string
  files?: number
  add?: number
  del?: number
  /** the first few of those files */
  names?: string[]
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)

/** the polite last line of an answer, which waits for nothing */
const OFFER = /\b(anything else|something else|need more help|does (that|this) help|make sense)\b|altceva\b|te (mai )?pot ajuta|mai ai nevoie/i
/** a decision asked for without a question mark (English and Romanian; a question mark tells it in every language) */
const ASKS = /\b(waiting (for|on) your|(need|awaiting) your (ok|okay|approval|decision|answer|input|go-ahead|confirmation)|(tell|let) me know (which|what|when|whether you want me)|your call\b|up to you\b)|a[șs]tept (ok|decizia|acordul|r[ăa]spunsul|confirmarea|aprobarea)|am nevoie de (ok|acordul|decizia|r[ăa]spunsul|confirmarea|aprobarea)|spune-mi (care|ce|c[âa]nd|cum|pe care)|decizi tu\b|r[ăa]m[âa]ne la tine/i

/** The question or decision an answer ends with, as one plain line ('' when it asks nothing). Only its last lines count: a question in the middle was answered on the way. */
export function questionIn(markdown: string): string {
  const lines = markdown
    .replace(/(```|~~~)[\s\S]*?(\1|$)/g, '\n')
    .split(/\r?\n/)
    .filter((l) => l.trim() && !/^\s*(>|\|)/.test(l))
    .map((l) =>
      l
        .replace(/^\s*(#{1,6}|[-*+]|\d+[.)])\s+/, '')
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/`[^`]*\?[^`]*`/g, (c) => c.replace(/\?/g, ''))
        .replace(/https?:\/\/\S+/g, '')
        .replace(/\*\*|__|~~|`/g, '')
        .trim()
    )
    .filter(Boolean)
  // the options of a choice may follow the question, so it can stand a few lines above the end
  for (const line of lines.slice(-6).reverse()) {
    const said = line.match(/[^.!?？؟…。！]+(?:\.(?=\S)[^.!?？؟…。！]*)*[.!?？؟…。！]*/g) ?? []
    for (const raw of said.reverse()) {
      const s = raw.trim()
      if (s.length < 6 || OFFER.test(s)) continue
      if (/[?？؟]["”»)\]]*$/.test(s) || ASKS.test(s)) return clip(s, 240)
    }
  }
  return ''
}

/** Why the last turn did not do its job, from the notices the engines leave (some of them say "idle" after an error). */
function trouble(turn: ChatItem[]): string {
  let said = 0
  for (let i = turn.length - 1; i >= 0; i--) {
    const it = turn[i]
    if (it.kind === 'tool') return ''
    if (it.kind === 'assistant' && it.text.trim()) said += it.text.length
    if (it.kind !== 'notice') continue
    // an answer after the error: it got over it. Claude says that the limit was reached in a short answer too
    if (it.level === 'error') return !said || (said < 200 && isLimitError(it.text)) ? it.text : ''
    if (it.level === 'warn' && i === turn.length - 1) return it.text
  }
  return ''
}

const lastUser = (items: ChatItem[], written: boolean): number => {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]
    if (it.kind === 'user' && !(written && it.auto)) return i
  }
  return -1
}

/** How a turn that just ended is kept. `prev`: what nobody has looked at yet from before. */
export function outcomeOf(items: ChatItem[], cwd: string, now: number, prev?: TurnOutcome, how: { error?: string; limit?: boolean } = {}): TurnOutcome {
  const { error, limit } = how
  const start = Math.max(0, lastUser(items, false))
  const unseen = prev?.from ? items.findIndex((i) => i.id === prev.from) : -1
  // a message the user wrote means they were here: nothing before it is news
  const from = unseen < 0 ? start : Math.max(unseen, lastUser(items, true))
  const turn = items.slice(start)
  const why = (error || trouble(turn)).trim()
  const answer = [...turn].reverse().find((i) => i.kind === 'assistant' && i.text.trim())
  const asks = !why && !limit && answer?.kind === 'assistant' ? questionIn(answer.text) : ''
  const changes = changesOf(items.slice(from), cwd)
  return {
    at: now,
    ...(items[from] ? { from: items[from].id } : {}),
    ...(why || limit || error !== undefined ? { end: limit || isLimitError(why) ? ('limit' as const) : ('error' as const), ...(why ? { why: clip(why.replace(/\s+/g, ' '), 300) } : {}) } : {}),
    ...(asks ? { asks } : {}),
    ...(changes.length
      ? {
          files: changes.length,
          add: changes.reduce((n, c) => n + c.add, 0),
          del: changes.reduce((n, c) => n + c.del, 0),
          names: changes.slice(0, 6).map((c) => c.path)
        }
      : {})
  }
}

/** The conversations looked at together with this one: a lead has read the results of the sessions it started; one that failed stays on its own. */
export function seenWith(id: string, sessions: Pick<SessionMeta, 'id' | 'parentId'>[], outcomes: Record<string, TurnOutcome>): string[] {
  return [id, ...sessions.filter((s) => s.parentId === id && outcomes[s.id] && !outcomes[s.id].end).map((s) => s.id)].filter((x) => outcomes[x])
}

export interface InboxEntry<S> {
  session: S
  outcome: TurnOutcome
  /** finished sessions this one started, reported to it and folded under it */
  kids: S[]
}
export interface Inbox<S> {
  /** approvals and questions, the oldest chat first */
  waiting: { session: S; requests: PermissionRequest[] }[]
  /** a finished answer that asks for a decision */
  asks: InboxEntry<S>[]
  /** failed, out of usage, or cut off */
  stopped: InboxEntry<S>[]
  finished: InboxEntry<S>[]
  running: number
}

type InboxSession = Pick<SessionMeta, 'id' | 'parentId' | 'createdAt' | 'archived' | 'limit'>

/** Sorts the conversations into the page's groups. The states are those of the Live list (live.ts). */
export function inboxOf<S extends InboxSession>(i: {
  sessions: S[]
  status: Record<string, 'idle' | 'running' | 'error'>
  permissions: Record<string, PermissionRequest[]>
  outcomes: Record<string, TurnOutcome>
}): Inbox<S> {
  const rows = liveRows({ sessions: i.sessions, status: i.status, permissions: i.permissions, unseen: i.outcomes })
  const state = new Map<string, LiveState>(rows.map((r) => [r.session.id, r.state]))
  const listed = new Set(i.sessions.map((s) => s.id))
  const box: Inbox<S> = { waiting: [], asks: [], stopped: [], finished: [], running: rows.filter((r) => r.state === 'running').length }
  const finished = new Map<string, InboxEntry<S>>()
  const kids: S[] = []
  for (const { session, state: st } of rows) {
    if (st === 'waiting') box.waiting.push({ session, requests: i.permissions[session.id] })
    const outcome = i.outcomes[session.id]
    if (!outcome || st === 'waiting' || st === 'running' || session.archived) continue
    const entry = { session, outcome, kids: [] }
    if (outcome.end) box.stopped.push(entry)
    // a started session reports to its lead: what it says or asks is for the lead
    else if (session.parentId && listed.has(session.parentId)) kids.push(session)
    else if (outcome.asks) box.asks.push(entry)
    // a lead whose sessions still work is not done
    else if (st === 'done') finished.set(session.id, entry)
  }
  for (const kid of kids) {
    const lead = kid.parentId!
    const entry = finished.get(lead)
    // the lead works, waits or asks: its own row speaks for them
    if (!entry && state.has(lead)) continue
    const at = i.outcomes[kid.id].at
    if (!entry) finished.set(lead, { session: i.sessions.find((s) => s.id === lead)!, outcome: { at }, kids: [kid] })
    else {
      entry.kids.push(kid)
      // a lead shown only for its sessions carries the time of the newest one
      if (!i.outcomes[lead]) entry.outcome = { at: Math.max(entry.outcome.at, at) }
    }
  }
  const newest = (a: InboxEntry<S>, b: InboxEntry<S>): number => b.outcome.at - a.outcome.at
  box.asks.sort(newest)
  box.stopped.sort(newest)
  box.finished = [...finished.values()].sort(newest)
  return box
}

/** The badge: how many conversations cannot go on without the user (one that goes on by itself at the reset can). Finished ones are only news. */
export const needsYou = (b: Inbox<Pick<SessionMeta, 'limit'>>): number => b.waiting.length + b.asks.length + b.stopped.filter((e) => !e.session.limit?.resumeAt).length

/** Every conversation the page shows as news: what "mark all as seen" clears (approvals and questions stay). */
export const newsIds = <S extends InboxSession>(entries: InboxEntry<S>[]): string[] => entries.flatMap((e) => [e.session.id, ...e.kids.map((k) => k.id)])
