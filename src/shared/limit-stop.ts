// A turn that stopped because its account ran out of usage: what is remembered about it, where the work can go on, and what the model
// that goes on with it is told. Pure functions only; main/limit-continue.ts does the moving.
import { bucketFor } from './limits'
import { sameProvider } from './provider'
import type { ChatItem, EngineKind, LimitWindow, ModelOption, Profile, RateLimitSnapshot } from './types'

/** A message the stopped turn was working on. */
export interface LimitAsk {
  /** its item in the chat */
  id: string
  /** what the model got, when the chat shows something shorter (a job of a lead session, a scheduled task) */
  text?: string
  files?: { name: string; mime: string; path: string }[]
}

/** Kept with the chat (SessionMeta.limit) until its next message. */
export interface LimitStop {
  at: number
  /** the account that ran out */
  profileId: string
  /** when it can work again, as the engine reports it */
  resetsAt?: number
  /** the full window ("5 ore") */
  window?: string
  /** only this model family is out ("Fable"): the other models of the account still work */
  scope?: string
  /** the chat goes on by itself then (a one-time task of the scheduler) */
  resumeAt?: number
  /** how often it was put off because the limit was still there */
  tries?: number
  asks?: LimitAsk[]
}

/** What an engine knows when it stops. */
export type LimitHint = Pick<LimitStop, 'resetsAt' | 'window' | 'scope'>

/** A place where the chat can go on now. */
export interface LimitTarget {
  profileId: string
  profileName: string
  engine: EngineKind
  model?: string
  modelLabel?: string
  effort?: string
  /** full: the same engine conversation; brief: a compact brief of it, the chat itself stays whole */
  keeps: 'full' | 'brief'
  /** another company than now gets the conversation */
  otherProvider: boolean
  /** pay per use: every token costs */
  paid: boolean
  /** Jolty may go on here by itself */
  auto: boolean
  usedPercent?: number
}

/** the wait after the reset time: the server's clock and this PC's differ a little */
export const RESET_MARGIN_MS = 45_000
/** how often a resume is put off before it is left to the user */
export const MAX_TRIES = 6
/** a window this full stopped the work */
const FULL = 99

const LIMIT_ERROR =
  /usage[ _-]?limit|session limit|rate[ _-]?limit|limit (?:was |has been )?reached|(?:hit|reached) your [^.\n]{0,40}limit|ai atins limita|\bquota\b|too many requests|\b429\b|out of (?:usage|credits)|insufficient[ _](?:balance|credits?|funds|quota)|credit balance/i

/** An engine's error text that means "out of usage" (not a full context, not a server that is only busy). */
export function isLimitError(text: string | undefined): boolean {
  return Boolean(text) && LIMIT_ERROR.test(text!) && !/not your usage limit/i.test(text!)
}

/** The short sentence an engine leaves as its answer when it is out of usage: no part of the conversation. */
export const isLimitAnswer = (it: ChatItem): boolean => it.kind === 'assistant' && it.text.trim().length < 300 && isLimitError(it.text)

const running = (w: LimitWindow, now: number): boolean => w.resetsAt === undefined || w.resetsAt > now

/** Whether the account has nothing left now. The bucket of one model family leaves the others usable; an old reading whose window ended says nothing. */
export function isFull(s: RateLimitSnapshot | undefined, now: number, at = 95): boolean {
  return Boolean(s?.windows.some((w) => !w.scope && !w.extra && w.usedPercent >= at && running(w, now)))
}

/** What the account's own reading adds to what the engine said: the work can go on once every full window is over. */
export function limitDetails(hint: LimitHint, snap: RateLimitSnapshot | undefined, modelLabel: string, now: number): LimitHint {
  const main = (snap?.windows ?? []).filter((w) => !w.scope && !w.extra && w.usedPercent >= FULL && running(w, now))
  // a model id reads like its name: claude-fable-5-2 -> fable 5 2
  const own = bucketFor(snap?.windows, modelLabel.replace(/^claude-/, '').replace(/-/g, ' '))
  // the engine named one of the plan's own windows: that is what is full, whatever the bucket says
  const named = !hint.scope && /^\d+ (ore|zile)$/.test(hint.window ?? '')
  const bucket = !named && own && own.usedPercent >= FULL && running(own, now) ? own : undefined
  const full = main.length ? main : bucket ? [bucket] : []
  const times = [hint.resetsAt, ...full.map((w) => w.resetsAt)].filter((t): t is number => t !== undefined && t > now)
  const last = full.reduce<LimitWindow | undefined>((a, w) => ((w.resetsAt ?? 0) >= (a?.resetsAt ?? 0) ? w : a), undefined)
  const scope = main.length ? undefined : (hint.scope ?? bucket?.scope)
  return {
    ...(times.length ? { resetsAt: Math.max(...times) } : {}),
    ...(last?.label ?? hint.window ? { window: last?.label ?? hint.window } : {}),
    ...(scope ? { scope } : {})
  }
}

export const isPaid = (p: Pick<Profile, 'auth' | 'local'>): boolean => !p.local && (p.auth === 'apiKey' || p.auth === 'endpoint')

/** Whether a move from `a` to `b` stays with the company that already has the conversation. */
export const staysWithProvider = (a: Profile, b: Profile): boolean => a.id === b.id || sameProvider(a, b) || (a.engine === 'codex' && b.engine === 'codex')

/**
 * Where Jolty may go on without asking: never on something paid per use, never at another company unless the user ticked that account.
 * Agents with a provider of their own (Hermes, OpenCode) and Gemini (it cannot touch files) are only ever offered.
 */
export function autoAllowed(from: Profile, to: Profile, allowed: readonly string[] = []): boolean {
  if (isPaid(to) || (to.auth !== 'subscription' && !to.local)) return false
  return staysWithProvider(from, to) || allowed.includes(to.id)
}

/** Accounts the user can tick for the automatic mode. */
export const canAllow = (p: Profile): boolean => p.auth === 'subscription' || Boolean(p.local)

/** billed apart from the plan, whatever the account */
const EXTRA_COST = /usage credits|extra usage|requires credits|per mtok|\$\d+(?:\.\d+)?\s*\/\s*\$\d/i

/** The model that carries the work on: the same one, else the nearest that is at least as good, else the best there is. */
export function pickModel(models: ModelOption[], from: { model?: string; iq?: number; scope?: string }, iq: (m: ModelOption) => number | undefined, preferred?: string): ModelOption | undefined {
  const label = (m: ModelOption): string => m.label.toLowerCase()
  const open = models.filter((m) => !(from.scope && (label(m).startsWith(from.scope.toLowerCase()) || m.id.toLowerCase().includes(from.scope.toLowerCase()))) && !EXTRA_COST.test(`${m.label} ${m.description ?? ''}`))
  const base = from.model?.replace(/\[.*\]$/, '')
  const same = from.model ? (open.find((m) => m.id === from.model || m.alias === from.model) ?? open.find((m) => m.id === base || m.alias === base)) : undefined
  if (same) return same
  const scored = open.map((m) => ({ m, iq: iq(m) })).filter((x): x is { m: ModelOption; iq: number } => x.iq !== undefined)
  if (from.iq !== undefined && scored.length) {
    const enough = scored.filter((x) => x.iq >= from.iq!).sort((a, b) => a.iq - b.iq)
    return (enough[0] ?? scored.sort((a, b) => b.iq - a.iq)[0]).m
  }
  return open.find((m) => m.id === preferred) ?? open.find((m) => m.isDefault) ?? open[0]
}

/**
 * The best place first: the same company, then the others; what is paid per use comes after everything that is not, and engines that cannot
 * work on files (Gemini) or are weak (local) after those that can, free models of OpenCode after the user's own accounts. Among equals the same model, then the account with the most left.
 */
export function rankTargets(list: LimitTarget[], sameModel: (t: LimitTarget) => boolean, local: (t: LimitTarget) => boolean): LimitTarget[] {
  const rank = (t: LimitTarget): number =>
    (t.paid ? 100 : 0) + (t.engine === 'gemini' || (local(t) && t.otherProvider) ? 40 : t.engine === 'opencode' ? 10 : 0) + (t.otherProvider ? 20 : 0) + (t.keeps === 'full' ? 0 : 4) + (sameModel(t) ? 0 : 2)
  return [...list].sort((a, b) => rank(a) - rank(b) || (a.usedPercent ?? 0) - (b.usedPercent ?? 0))
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}…` : s)
const MAX_ACTIONS = 60

/** What the stopped turn already did, one line per action, oldest first. */
export function actionsDone(items: ChatItem[], sinceId: string | undefined): string[] {
  const at = sinceId ? items.findIndex((i) => i.id === sinceId) : -1
  const from = at >= 0 ? at : items.reduce((n, i, k) => (i.kind === 'user' && !i.auto ? k : n), 0)
  const lines: string[] = []
  for (const it of items.slice(from)) {
    if (it.kind !== 'tool') continue
    const failed = it.status === 'error' || (typeof it.exitCode === 'number' && it.exitCode !== 0)
    const state = it.status === 'running' ? 'NOT CONFIRMED, check before repeating' : failed ? 'failed' : 'done'
    const what = it.command ? `${it.name}: ${it.command}` : it.title || it.name
    const files = it.diffs?.length ? ` (${it.diffs.map((d) => d.path).join(', ')})` : ''
    lines.push(`- [${state}] ${clip(what.replace(/\s+/g, ' ').trim(), 300)}${clip(files, 300)}`)
  }
  const left = lines.length - MAX_ACTIONS
  return left > 0 ? [`- (${left} earlier actions left out, all of them done or failed before these)`, ...lines.slice(-MAX_ACTIONS)] : lines
}

/** For the model, not the user: English whatever the interface language. `asks`: messages it does not have in its own history. */
export function continuePrompt(o: { why: 'moved' | 'reset'; history: 'full' | 'brief'; asks: string[]; actions: string[] }): string {
  const now = o.why === 'reset' ? 'The limit has reset, so the work goes on now.' : o.history === 'full' ? 'The same conversation goes on now with another account or model.' : 'You take the work over now.'
  return [
    `[Jolty: the last turn of this conversation stopped before it was done, because its account reached the usage limit. ${now}]`,
    ...(o.asks.length ? ['', 'What the user asked and is still open:', ...o.asks.flatMap((a) => ['<request>', a, '</request>'])] : []),
    ...(o.actions.length ? ['', 'Actions the stopped turn already took (their effects are real, on this PC and outside it):', ...o.actions] : []),
    '',
    'Go on from the exact point where it stopped and finish the job. Files already written, commands already run and messages already sent stay done: do not do them again. If you cannot tell whether the last step went through, check its result first (read the file, git status, the page). Do not start over and do not repeat what was already answered. Reply in the language the user writes in, not in the language of this note.'
  ].join('\n')
}
