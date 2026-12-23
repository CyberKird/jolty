// "Ask another model": the same question to one or two other models of the user's own accounts, their answers under the original
// one. What is kept with the answer (ChatItem.council) and the rules both sides share: who receives the text, which answer the
// chat goes on from, how the comparison is read. Pure, so the window, the phone and the main process agree.
import { CONNECT_PROVIDERS } from './setup'
import type { ChatItem, Profile } from './types'

/** at most this many answers of other models stay under one message */
export const COUNCIL_MAX = 4
/** asked at once */
export const COUNCIL_PICKS = 2

export interface CouncilPick {
  profileId: string
  /** empty only for Gemini while its list was never read: the page answers with the model it is on */
  model?: string
}

export interface CouncilUsage {
  /** what was sent, without the part read from the cache */
  in: number
  out: number
  cached: number
  /** at API prices, as the engine or the profile's own price says; absent when nobody says */
  costUsd?: number
  /** counted from the length of the texts (Gemini's page reports nothing) */
  rough?: true
}

export interface CouncilAnswer {
  id: string
  profileId: string
  model?: string
  /** the names as they were when it answered: the account may be gone later */
  profile: string
  label: string
  color: string
  /** who received the text; empty: it stayed on this PC */
  company: string
  status: 'running' | 'done' | 'error' | 'stopped'
  text?: string
  error?: string
  ms?: number
  usage?: CouncilUsage
  /** pictures of the question this model could not be given */
  blind?: number
  /** project files left out because its message box could not take them */
  left?: string[]
}

export type CouncilVerdict = 'same' | 'partly' | 'different'

/** Where the answers disagree, written by one of the models that answered (and the interface says which). */
export interface CouncilNote {
  status: 'running' | 'done' | 'error'
  /** the answer whose model wrote it */
  by: string
  /** the answers behind the letters B, C, ... of the text; A is the original */
  of: string[]
  verdict?: CouncilVerdict
  text?: string
  error?: string
  usage?: CouncilUsage
}

export interface Council {
  answers: CouncilAnswer[]
  note?: CouncilNote
  /** the answer the chat goes on from; none: the original */
  pick?: string
  /** the user message that told the chat's own model about the pick, and what it said */
  carried?: { by: string; pick?: string }
}

export interface CouncilFile {
  /** relative to the project, as shown and as sent */
  name: string
  tokens: number
  /** the first answer changed it: the others get it as it is now */
  changed: boolean
}

/** What would go out, shown before anything does. */
export interface CouncilDraft {
  question: string
  /** earlier messages in the brief */
  messages: number
  /** the question with the brief, without the files */
  tokens: number
  files: CouncilFile[]
  /** files left out and why */
  skipped: { name: string; why: 'secret' | 'outside' | 'big' | 'other' }[]
  images: number
  /** files the user attached: only their names are known now */
  attached: string[]
  /** keys and passwords taken out of the text */
  hidden: number
  /** the choice of the last time */
  picks: CouncilPick[]
  /** companies the user already agreed to */
  told: string[]
}

const HOSTS: [RegExp, string][] = [
  ...CONNECT_PROVIDERS.map((p): [RegExp, string] => [new RegExp(`(^|\\.)${baseDomain(p.baseUrl).replace(/\./g, '\\.')}$`), p.name]),
  [/(^|\.)moonshot\.(ai|cn)$/, 'Moonshot'],
  [/(^|\.)(z\.ai|bigmodel\.cn)$/, 'Z.ai'],
  [/(^|\.)xiaomimimo\.com$/, 'Xiaomi'],
  [/(^|\.)anthropic\.com$/, 'Anthropic']
]

function baseDomain(url: string): string {
  return new URL(url).hostname.split('.').slice(-2).join('.')
}

const LOCAL_HOST = /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?)$/

/** The company that receives the text when this model is asked; '' when it does not leave the PC. */
export function companyOf(p: Pick<Profile, 'engine' | 'auth' | 'baseUrl' | 'local'>, model?: string): string {
  if (p.engine === 'codex') return 'OpenAI'
  if (p.engine === 'gemini') return 'Google'
  if (p.engine === 'opencode') {
    // OpenCode's own free models go through opencode.ai; any other is a provider the user connected there
    const via = (model || '').split('/')[0]
    return !via || via === 'opencode' ? 'OpenCode' : `${via} (OpenCode)`
  }
  if (p.engine === 'hermes') return 'Hermes'
  if (p.auth !== 'endpoint') return 'Anthropic'
  let host = ''
  try {
    host = new URL(p.baseUrl || '').hostname.toLowerCase()
  } catch {
    // an address that cannot be read names nobody: said as it is
    return p.baseUrl || '?'
  }
  if (LOCAL_HOST.test(host)) return ''
  return HOSTS.find(([re]) => re.test(host))?.[1] ?? host
}

export const samePick = (a: CouncilPick, b: CouncilPick): boolean => a.profileId === b.profileId && (a.model || '') === (b.model || '')

/** What the chat's own model still has to be told with the next message: undefined when it knows. */
export function pendingPick(c: Council | undefined, items: readonly ChatItem[]): { pick?: CouncilAnswer } | undefined {
  if (!c) return undefined
  // the message that told it may be gone (an undo, a branch from before it): then the model was never told
  const told = c.carried && items.some((i) => i.id === c.carried!.by) ? c.carried.pick : undefined
  if (told === c.pick) return undefined
  return { pick: c.answers.find((a) => a.id === c.pick) }
}

/** SAME / PARTLY / DIFFERENT on the first line, then the points. A model that ignores the format still shows what it wrote. */
export function readNote(raw: string): { verdict?: CouncilVerdict; text: string } {
  const text = raw.trim()
  const m = /^[\s*_#`"]*(SAME|PARTLY|DIFFERENT)\b[\s*_`".:]*/i.exec(text)
  if (!m) return { text }
  return { verdict: m[1].toLowerCase() as CouncilVerdict, text: text.slice(m[0].length).trim() }
}

export const LETTERS = 'ABCDEFGH'

/** The text of the comparison with the letters turned into names: [A], [B]... */
export function nameNote(text: string, original: string, names: string[]): string {
  return text.replace(/\[([A-H])\](?!\()/g, (whole, l: string) => {
    const i = LETTERS.indexOf(l)
    const name = i === 0 ? original : names[i - 1]
    return name ? `**${name.replace(/[*_`[\]]/g, '')}**` : whole
  })
}

export function sumUsage(list: (CouncilUsage | undefined)[]): CouncilUsage | undefined {
  const all = list.filter((u): u is CouncilUsage => Boolean(u))
  if (!all.length) return undefined
  const priced = all.filter((u) => u.costUsd !== undefined)
  return {
    in: all.reduce((n, u) => n + u.in, 0),
    out: all.reduce((n, u) => n + u.out, 0),
    cached: all.reduce((n, u) => n + u.cached, 0),
    ...(priced.length ? { costUsd: priced.reduce((n, u) => n + u.costUsd!, 0) } : {}),
    ...(all.some((u) => u.rough) ? { rough: true as const } : {})
  }
}
