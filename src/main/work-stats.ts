// The work done through Jolty, for the Usage page. Counting happens on a thread (work-stats/worker.ts): the main process only hands over
// the list of conversations and passes the answer on.
import fs from 'fs'
import os from 'os'
import path from 'path'
import { Worker } from 'worker_threads'
import type { SessionMeta } from '@shared/types'
import { WORK_RANGES, type WorkRange, type WorkStats } from '@shared/work-stats'
import * as diag from './diag'
import * as store from './store'
import type { ChatIn, Roots } from './work-stats/run'

/** after the start of the app, so it never competes with it */
const FIRST = 60_000
/** Claude Code deletes conversations older than a month: they have to be read before that, page open or not */
const EVERY = 3 * 3600_000
/** an open page asks again and again: the files are looked at this often at most */
const FRESH = 20_000
const IDLE = 10 * 60_000

let worker: Worker | undefined
let n = 0
let idle: NodeJS.Timeout | undefined
let looked = 0
let refreshing: Promise<unknown> | undefined
const open = new Map<number, { done: (v: unknown) => void; fail: (e: Error) => void }>()

/** The folders of the engines; a test run never reads the person's. */
function roots(): Roots {
  const home = process.env.JOLTY_TEST ? process.env.JOLTY_STATS_HOME || path.join(store.dataDir(), 'no-home') : os.homedir()
  const dirs = (engine: string, own: string): { dir: string; profile: string }[] => {
    const all = store.loadProfiles().filter((p) => p.engine === engine)
    // several profiles (API keys, local models) share the default folder: the conversation's own profile tells them apart
    const main = all.find((p) => p.isDefaultDir && p.auth !== 'endpoint') ?? all.find((p) => p.isDefaultDir)
    return [{ dir: path.join(home, own), profile: main?.id ?? '' }, ...all.flatMap((p) => { const d = store.profileDir(p); return d ? [{ dir: d, profile: p.id }] : [] })]
  }
  return {
    data: store.dataDir(),
    home,
    claude: dirs('claude', '.claude').map((d) => ({ ...d, dir: path.join(d.dir, 'projects') })),
    codex: dirs('codex', '.codex'),
    opencode: path.join(home, '.local', 'share', 'opencode', 'opencode.db')
  }
}

export const chatIn = (s: SessionMeta): ChatIn => ({
  id: s.id,
  engineIds: [s.engineSessionId, ...(s.pastEngineIds ?? [])].filter((x): x is string => Boolean(x)),
  project: s.worktree?.root || s.cwd || '',
  engine: s.engine,
  profile: s.profileId,
  model: s.model,
  created: s.createdAt,
  updated: s.updatedAt,
  child: Boolean(s.parentId)
})

function thread(): Worker {
  if (worker) return worker
  const w = new Worker(path.join(__dirname, 'work-stats-worker.js'), { workerData: roots(), resourceLimits: { maxOldGenerationSizeMb: 1024 } })
  const lost = (why: unknown): void => {
    if (worker !== w) return
    worker = undefined
    diag.log('work-stats', why)
    for (const q of open.values()) q.fail(new Error('The counting thread stopped'))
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
  w.unref()
  worker = w
  return w
}

function ask<T>(msg: Record<string, unknown>): Promise<T> {
  clearTimeout(idle)
  idle = setTimeout(rest, IDLE)
  idle.unref()
  return new Promise<T>((done, fail) => {
    const w = thread()
    open.set(++n, { done: done as (v: unknown) => void, fail })
    w.postMessage({ n, ...msg })
  })
}

/** Nobody asked for a while: the thread ends and gives its memory back. */
function rest(): void {
  if (open.size) {
    idle = setTimeout(rest, IDLE)
    idle.unref()
    return
  }
  const w = worker
  worker = undefined
  void w?.terminate()
}

function refresh(): Promise<unknown> {
  looked = Date.now()
  return (refreshing ??= ask<string[]>({ op: 'refresh', chats: store.loadSessions().filter((s) => !s.temporary).map(chatIn) })
    .then((troubles) => {
      if (troubles.length) diag.log('work-stats', `${troubles.length} files could not be read, first: ${troubles[0]}`)
    })
    .catch((err) => diag.log('work-stats', err))
    .finally(() => (refreshing = undefined)))
}

/** What is known now, at once; the files are looked at meanwhile and the next question has the news. */
export function stats(range: unknown, outside: unknown): Promise<WorkStats> {
  if (!WORK_RANGES.includes(range as WorkRange)) return Promise.reject(new Error('Bad range'))
  const first = !fs.existsSync(path.join(store.dataDir(), 'work-stats', 'work.db'))
  if (Date.now() - looked > FRESH) void refresh()
  // the very first question: let the recorded numbers come in before answering with an empty page
  if (first) return new Promise((r) => setTimeout(r, 300)).then(() => ask<WorkStats>({ op: 'stats', range, outside: outside === true }))
  return ask<WorkStats>({ op: 'stats', range, outside: outside === true })
}

export function start(): void {
  setTimeout(() => void refresh(), FIRST).unref()
  setInterval(() => void refresh(), EVERY).unref()
}
