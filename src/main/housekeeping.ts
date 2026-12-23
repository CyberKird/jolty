// Automatic cleanup of what has no reason to stay on the disk: when it runs, its log, and what Settings asks. What may go is decided in
// housekeeping-core.ts, a list of allowed things; nothing here adds to it.
import fs from 'fs'
import path from 'path'
import { Worker } from 'worker_threads'
import type { CareItem, CareLog, CareRun, DiskReport } from '@shared/disk-care'
import * as diag from './diag'
import { saveFile } from './disk'
import * as core from './housekeeping-core'
import * as store from './store'

const FIRST = 90_000
const EVERY = 24 * 3600_000
const RUNS_KEPT = 30
const ITEMS_KEPT = 200

interface State extends CareLog {
  /** conversations already stored smaller (or not worth it), with what the file looked like */
  pressed: Record<string, string>
}

const file = (): string => path.join(store.dataDir(), 'housekeeping.json')

function state(): State {
  const empty: State = { runs: [], freedTotal: 0, pressed: {} }
  try {
    return { ...empty, ...(JSON.parse(fs.readFileSync(file(), 'utf8')) as Partial<State>) }
  } catch {
    return empty
  }
}

function job<T>(name: 'plan' | 'clean' | 'report' | 'press', ...args: unknown[]): Promise<T> {
  const at = path.join(__dirname, 'housekeeping-worker.js')
  if (!fs.existsSync(at)) return new Promise((resolve) => resolve((core[name] as (...a: unknown[]) => unknown)(...args) as T))
  return new Promise((resolve, reject) => {
    const w = new Worker(at, { workerData: { job: name, args } })
    w.unref()
    w.once('message', resolve)
    w.once('error', reject)
    w.once('exit', () => reject(new Error('The cleanup thread stopped')))
  })
}

let roots: core.CareRoots | undefined
const here = (): core.CareRoots => {
  if (!roots) throw new Error('The cleanup has not started')
  return roots
}
/** an update is being downloaded or waits for its restart: its folder is left alone until that is over */
let updating: () => boolean = () => false
const now = (): core.CareRoots => (updating() ? { ...here(), updates: undefined } : here())

export const report = (): Promise<DiskReport> => job('report', here())
/** The dry run: exactly what a cleanup now would remove. */
export const plan = (): Promise<CareItem[]> => job('plan', now())
export const log = (): CareLog => {
  const { runs, freedTotal } = state()
  return { runs, freedTotal }
}

/** Puts the smaller copies in place. All of Jolty's writes to conversations happen in this process, so nothing can change one between the look and the swap. */
export function swap(done: core.Pressed[]): { files: number; saved: number; pressed: Record<string, string> } {
  const out = { files: 0, saved: 0, pressed: {} as Record<string, string> }
  for (const d of done) {
    const target = path.join(store.dataDir(), 'transcripts', d.name)
    try {
      if (core.keyOf(fs.statSync(target)) !== d.key || Object.keys(store.unsavedTranscripts([d.name.slice(0, -5)])).length) continue
      if (d.file) {
        fs.renameSync(d.file, target)
        out.files++
        out.saved += d.saved
      }
      out.pressed[d.name] = core.keyOf(fs.statSync(target))
    } catch {
      // open, or gone meanwhile: the original stays as it is
    }
  }
  return out
}

let running: Promise<CareRun> | undefined

async function once(asked: boolean, only?: string[]): Promise<CareRun> {
  const items = await job<CareItem[]>('clean', now(), only)
  const s = state()
  const run: CareRun = { at: Date.now(), asked, items, freed: items.reduce((n, i) => n + i.bytes, 0) }
  if (!only) {
    const got = swap(await job<core.Pressed[]>('press', here(), s.pressed))
    fs.rmSync(core.pressDir(here().data), { recursive: true, force: true })
    if (got.files) run.squeezed = { files: got.files, saved: got.saved }
    // entries of conversations that are gone are dropped with them
    s.pressed = Object.fromEntries(Object.entries({ ...s.pressed, ...got.pressed }).filter(([n]) => fs.existsSync(path.join(store.dataDir(), 'transcripts', n))))
  }
  if (items.length || run.squeezed) {
    for (const i of items) diag.log('cleanup', `removed ${i.kind} ${i.path} (${Math.round(i.bytes / 1e6)} MB)`)
    if (run.squeezed) diag.log('cleanup', `${run.squeezed.files} old conversations stored smaller, ${Math.round(run.squeezed.saved / 1e6)} MB`)
    s.freedTotal += run.freed + (run.squeezed?.saved ?? 0)
    s.runs = [{ ...run, items: items.slice(0, ITEMS_KEPT) }, ...s.runs].slice(0, RUNS_KEPT)
  }
  saveFile(file(), JSON.stringify(s))
  return run
}

/** One at a time. `only`: just those of the plan (what the user saw in the list). */
export function clean(asked: boolean, only?: string[]): Promise<CareRun> {
  running ??= once(asked, only).finally(() => (running = undefined))
  return running
}

export function start(version: string, busyUpdating: () => boolean, auto: boolean): void {
  roots = core.careRoots(store.dataDir(), version)
  updating = busyUpdating
  if (!auto) return
  const run = (): void => {
    if (store.loadSettings().diskCare !== false) void clean(false).catch((err) => diag.log('cleanup', err))
  }
  setTimeout(run, FIRST).unref()
  setInterval(run, EVERY).unref()
}
