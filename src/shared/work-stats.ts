// What the Usage page shows about the work done through Jolty (main/work-stats counts it).
import type { EngineKind } from './types'

export const WORK_RANGES = ['today', '7d', '30d', 'all'] as const
export type WorkRange = (typeof WORK_RANGES)[number]

export interface WorkTokens {
  /** sent and not read from the cache */
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

export interface WorkCount {
  tokens: WorkTokens
  /** answers: one per run of an agent, however many tools it used */
  turns: number
  /** tool actions of every kind; commands and edits are part of them */
  actions: number
  /** time agents worked, added up: two agents for an hour are two hours */
  agentMs: number
}

export interface WorkDay extends WorkCount {
  /** local day, 20261225 */
  day: number
  /** time with at least one agent at work */
  wallMs: number
}

export interface WorkProject extends WorkCount {
  /** empty: work whose conversation is not known any more */
  path: string
  chats: number
  added: number
  removed: number
}

export interface WorkModel extends WorkCount {
  engine: EngineKind
  model: string
  costUsd: number
}

export const TOOL_KINDS = ['command', 'edit', 'read', 'web', 'computer', 'agent', 'connector', 'other'] as const
export type ToolKind = (typeof TOOL_KINDS)[number]

export interface WorkTotal extends WorkCount {
  wallMs: number
  /** time with two agents or more at work */
  parallelMs: number
  /** most agents at work at the same moment */
  peak: number
  /** part of agentMs known only from how close the recorded answers follow each other */
  estimatedMs: number
  chats: number
  /** conversations started by another conversation */
  children: number
  /** agents that a conversation started inside itself */
  subagents: number
  files: number
  added: number
  removed: number
  costUsd: number
  activeDays: number
  /** answers and tokens whose conversation file is gone: the numbers Jolty wrote down at the time */
  recordedTurns: number
  recordedTokens: number
  /** actions whose day is worked out from the dates of their conversation */
  datedActions: number
}

export interface WorkStats {
  range: WorkRange
  total: WorkTotal
  kinds: Partial<Record<ToolKind, number>>
  /** days of the range that have work, oldest first */
  days: WorkDay[]
  /** the last year, whatever the range: for the calendar */
  year: WorkDay[]
  projects: WorkProject[]
  models: WorkModel[]
  /** first day with work */
  since?: number
  /** what imported conversations did outside Jolty; part of the numbers above only when asked for */
  outside: { chats: number; turns: number; tokens: number }
  /** the first reading of the history goes on in the background */
  progress?: { done: number; total: number }
  updatedAt?: number
}

export const sumTokens = (t: WorkTokens): number => t.input + t.output + t.cacheRead + t.cacheWrite

/** 20261225 for a moment, in the PC's own time zone */
export function dayOf(ts: number): number {
  const d = new Date(ts)
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate()
}

/** Midnight at the start of the day, `plus` days later: right across daylight saving changes. */
export const dayStart = (day: number, plus = 0): number => new Date(Math.floor(day / 10000), (Math.floor(day / 100) % 100) - 1, (day % 100) + plus).getTime()

export const addDays = (day: number, n: number): number => dayOf(dayStart(day, n) + 3600_000)

/** First day of a range; 0 for all of it. */
export const rangeStart = (range: WorkRange, today: number): number => (range === 'all' ? 0 : addDays(today, range === 'today' ? 0 : range === '7d' ? -6 : -29))
