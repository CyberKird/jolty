// Saved transcripts read straight from their files, for the search and the Library. No Electron here: this runs on the reader thread
// (transcript-worker.ts), so going through hundreds of conversations never holds the main process.
import fs from 'fs'
import path from 'path'
import type { ChatItem } from '@shared/types'
import { slimTranscript } from './transcript-slim'

let dir = ''
/** conversations whose last save still waits for room on the disk (disk.ts): their text is newer than the file */
let waiting: Record<string, string> = {}

export function readFrom(transcriptsDir: string, unsaved: Record<string, string> = {}): void {
  dir = transcriptsDir
  waiting = unsaved
}

const fileOf = (id: string): string => path.join(dir, `${id}.json`)

/** Changes when the saved conversation does; undefined when there is none. */
export function stamp(id: string): string | undefined {
  if (!/^[\w-]+$/.test(id)) return undefined
  if (waiting[id] !== undefined) return `unsaved:${waiting[id].length}`
  try {
    const st = fs.statSync(fileOf(id))
    return `${st.mtimeMs}:${st.size}`
  } catch {
    return undefined
  }
}

/** Whether the saved file holds more than Jolty keeps of a conversation (transcript-slim.ts). Throws when it cannot be read. */
export function fat(id: string): boolean {
  const text = fs.readFileSync(fileOf(id), 'utf8')
  return JSON.stringify(slimTranscript(JSON.parse(text) as ChatItem[])).length < text.length
}

/** Empty for a file that cannot be read: a damaged one is repaired by the store when the conversation is opened, never here. */
export function readItems(id: string): ChatItem[] {
  try {
    const v: unknown = JSON.parse(waiting[id] ?? fs.readFileSync(fileOf(id), 'utf8'))
    return Array.isArray(v) ? (v as ChatItem[]) : []
  } catch {
    return []
  }
}
