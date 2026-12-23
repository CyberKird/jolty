// Claude Code lists only what follows the last compaction of a conversation, although its file keeps everything: going back to a message from
// before it then had nothing to cut at, and the chat went on from a short brief instead of its real history. Jolty notes the ids of the
// messages just before each compaction (ids only, no content); a fork at a noted id still brings the whole history back.
import fs from 'fs'
import path from 'path'
import { saveFile } from '../disk'
import { dataDir } from '../store'

/** One message of the engine's history: its id, and whether a prompt of the user begins in it (0 or 1). */
export interface Mark {
  id: string
  prompts: number
}

const SUMMARY = /^This session is being continued from a previous conversation/

/** The text a summary message begins with: Claude Code writes it as a message of the user, but it is not one. */
export function isSummary(message: unknown): boolean {
  const c = (message as { content?: unknown } | undefined)?.content
  const text = Array.isArray(c) ? (c as { text?: string }[]).map((b) => b.text || '').join('\n') : String(c ?? '')
  return SUMMARY.test(text.trim()) || /\nThis session is being continued from a previous conversation/.test(text)
}

/** The whole history: what was noted before the compactions, then what the engine lists now (messages it kept are in both). */
export function mergeMarks(noted: readonly Mark[], now: readonly Mark[]): Mark[] {
  if (!noted.length) return [...now]
  const known = new Set(noted.map((m) => m.id))
  return [...noted, ...now.filter((m) => !known.has(m.id))]
}

const fileOf = (engineSessionId: string): string => path.join(dataDir(), 'claude-marks', `${engineSessionId.replace(/[^\w-]/g, '_')}.json`)

export function loadMarks(engineSessionId: string): Mark[] {
  try {
    const list = JSON.parse(fs.readFileSync(fileOf(engineSessionId), 'utf8')) as unknown
    return Array.isArray(list) ? (list as Mark[]).filter((m) => m && typeof m.id === 'string' && typeof m.prompts === 'number') : []
  } catch {
    return []
  }
}

export function saveMarks(engineSessionId: string, marks: Mark[]): void {
  if (!marks.length) return
  const file = fileOf(engineSessionId)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  saveFile(file, JSON.stringify(marks))
}

export function dropMarks(engineSessionId: string): void {
  fs.rmSync(fileOf(engineSessionId), { force: true })
}
