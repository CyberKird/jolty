// Questions about all the saved conversations (search, Library), answered on a reader thread: 1600 conversations are over 1 GB of
// JSON, and reading them here held the whole app for up to 20 seconds. The thread starts with the first question and ends after a
// quiet while, which gives its memory back.
import fs from 'fs'
import path from 'path'
import { Worker } from 'worker_threads'
import type { Library } from '@shared/library'
import type { SessionMeta } from '@shared/types'
import * as diag from './diag'
import type { Hit, Turn } from './recall'
import * as store from './store'
import * as index from './transcript-index'

const IDLE_MS = 30 * 60_000
type Call = 'fat' | 'search' | 'turns' | 'library' | 'image' | 'forget'

let worker: Worker | undefined
/** its file is missing (unit tests): answers come from this process */
let broken = false
let n = 0
let idle: NodeJS.Timeout | undefined
const open = new Map<number, { done: (v: unknown) => void; fail: (e: Error) => void }>()

function start(): Worker | undefined {
  if (worker || broken) return worker
  // (a test bundled as an ES module has no __dirname)
  const file = typeof __dirname === 'string' ? path.join(__dirname, 'transcript-worker.js') : ''
  if (!fs.existsSync(file)) {
    broken = true
    return undefined
  }
  const w = new Worker(file)
  const lost = (why: unknown): void => {
    if (worker !== w) return
    worker = undefined
    diag.log('reader', why)
    for (const q of open.values()) q.fail(new Error('The reader thread stopped'))
    open.clear()
  }
  w.on('message', (m: { n: number; value?: unknown; error?: string }) => {
    const q = open.get(m.n)
    open.delete(m.n)
    if (m.error) q?.fail(new Error(m.error))
    else q?.done(m.value)
  })
  w.on('error', lost)
  w.on('exit', (code) => lost(`exit ${code}`))
  // it never keeps Jolty from closing
  w.unref()
  worker = w
  return w
}

function rest(): void {
  clearTimeout(idle)
  idle = setTimeout(() => {
    if (open.size) return rest()
    const w = worker
    worker = undefined
    void w?.terminate()
  }, IDLE_MS)
  idle.unref()
}

function ask<T>(call: Call, ids: string[], ...args: unknown[]): Promise<T> {
  const dir = path.join(store.dataDir(), 'transcripts')
  const unsaved = store.unsavedTranscripts(ids)
  const w = start()
  if (!w)
    // (a throw in here rejects, as an error from the thread does)
    return new Promise((resolve) => {
      index.readFrom(dir, unsaved)
      resolve((index[call] as (...a: unknown[]) => unknown)(...args) as T)
    })
  rest()
  return new Promise<T>((done, fail) => {
    open.set(++n, { done: done as (v: unknown) => void, fail })
    w.postMessage({ n, dir, unsaved, call, args })
  })
}

const light = (s: SessionMeta): Partial<SessionMeta> => ({ id: s.id, title: s.title, cwd: s.cwd, updatedAt: s.updatedAt, handoffFrom: s.handoffFrom })

export async function searchConversations(metas: SessionMeta[], query: string, limit: number): Promise<Hit[]> {
  const hits = await ask<Hit[]>('search', metas.map((m) => m.id), metas.map(light), query, limit)
  const byId = new Map(metas.map((m) => [m.id, m]))
  return hits.map((h) => ({ ...h, meta: byId.get(h.meta.id)! }))
}

/** The saved conversation's turns, or undefined when Jolty has no transcript for it. */
export const savedTurns = (id: string): Promise<Turn[] | undefined> => ask('turns', [id], id)

/** What is known after about `budget` ms; `more` says to ask again for the older conversations. */
export const listLibrary = (sessions: SessionMeta[], budget: number): Promise<Library> => ask('library', sessions.map((s) => s.id), sessions.map(light), budget)

export const libraryImage = (id: string, itemId: string, i: number): Promise<string | undefined> => ask('image', [id], id, itemId, i)

/** For store.shrinkTranscripts. */
export const isFat = (id: string): Promise<boolean> => ask('fat', [], id)

/** A removed conversation leaves the index too. */
export function forgetTranscript(id: string): void {
  if (worker) void ask('forget', [], id).catch(() => undefined)
  else index.forget(id)
}
