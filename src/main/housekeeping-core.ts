// What may leave the disk by itself, and nothing else. This is an allow list: a file is removed only when a rule here names it, Jolty made
// it, and it is finished or can be made again. Conversations, memory, skills, settings, profiles, backups, downloaded models, worktrees
// and the folders of other tools have no rule, so no code path reaches them. Links and junctions are never followed.
// Runs on a thread of its own (housekeeping-worker.ts), without Electron.
import { execFileSync, spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { CareItem, DiskReport, SpaceId, SpaceRow } from '@shared/disk-care'
import { installedInstaller } from './update-cache'

export interface CareRoots {
  /** Jolty's data folder */
  data: string
  /** the system's folder for temporary files */
  temp: string
  home: string
  /** electron-updater's download folder */
  updates?: string
  /** the version that runs */
  version: string
}

const DAY = 24 * 3600_000
/** a folder is claimed by this name before it goes: Windows refuses the rename while anything inside is open */
const GOING = '.jolty-removing'

/** Folders the app makes with mkdtemp (six random characters) and removes when the job ends; one that is left is from a crash. */
const TEMP_DIR = /^jolty-(?:gemini|skill|opencode)-[A-Za-z0-9]{6}(?:\.jolty-removing)?$/
/** The recording handed to the speech engine, and installers of other programs fetched from their own site (system.ts). */
const TEMP_FILE = /^jolty-(?:voice-\d+-\d+\.wav|Git\.Git\.exe|Ollama\.Ollama\.exe|Microsoft\.VCRedist\.2015\+\.x64\.exe)(?:\.jolty-removing)?$/
/** `<file>.<process>.tmp`: a save cut short (disk.ts, transcript-save.ts). */
const TMP_SAVE = /^(.+?\.jsonl?(?:\.bak)?)\.(\d+)(?:\.async)?\.tmp$/

const lstat = (p: string): fs.Stats | undefined => {
  try {
    return fs.lstatSync(p)
  } catch {
    return undefined
  }
}
const names = (dir: string): string[] => {
  try {
    return fs.readdirSync(dir)
  } catch {
    return []
  }
}
/** a copied file keeps its old date, so the date it appeared here counts as well */
const touched = (st: fs.Stats): number => Math.max(st.mtimeMs, st.ctimeMs, st.birthtimeMs)

interface Look {
  bytes: number
  newest: number
  /** folders inside that are git repositories */
  repos: string[]
}

function look(p: string, st: fs.Stats, into: Look = { bytes: 0, newest: 0, repos: [] }): Look {
  into.newest = Math.max(into.newest, touched(st))
  if (st.isSymbolicLink()) return into
  if (!st.isDirectory()) {
    into.bytes += st.size
    return into
  }
  for (const n of names(p)) {
    if (n === '.git') into.repos.push(p)
    const at = path.join(p, n)
    const s = lstat(at)
    if (s) look(at, s, into)
  }
  return into
}

/** Changes not committed, stashed or on no remote; anything git cannot answer counts as work too. */
function hasWork(repo: string): boolean {
  const git = (...args: string[]): string =>
    execFileSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'safe.directory=*', ...args], { cwd: repo, timeout: 15_000, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }).trim()
  try {
    return Boolean(git('status', '--porcelain', '--ignored') || git('stash', 'list') || git('log', '-1', '--format=%H', 'HEAD', '--branches', '--not', '--remotes'))
  } catch {
    return true
  }
}

const inside = (child: string, parent: string): boolean => {
  const rel = path.relative(parent, child)
  return !rel || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** A leftover's size when it is a day old and holds no work; undefined when it must stay. Shared with test/clean-temp.ts. */
export function finished(at: string, st: fs.Stats, now = Date.now()): number | undefined {
  const l = look(at, st)
  return now - l.newest < DAY || l.repos.some(hasWork) ? undefined : l.bytes
}

/** Everything that would go now, with its size: the dry run and the cleanup are this one list. */
export function plan(r: CareRoots, now = Date.now()): CareItem[] {
  const out: CareItem[] = []
  for (const n of names(r.temp)) {
    const dir = TEMP_DIR.test(n)
    if (!dir && !TEMP_FILE.test(n)) continue
    const at = path.join(r.temp, n)
    const st = lstat(at)
    if (!st || st.isSymbolicLink() || (dir ? !st.isDirectory() : !st.isFile())) continue
    // Jolty's own data can live in a temporary folder (test runs)
    if (inside(r.data, at) || inside(at, r.data)) continue
    const bytes = finished(at, st, now)
    if (bytes !== undefined) out.push({ kind: 'temp', path: at, bytes })
  }
  for (const dir of [r.data, path.join(r.data, 'transcripts')]) {
    // the folder itself may be a link to another disk the user chose: what is there is still Jolty's, but it is left alone
    if (!lstat(dir)?.isDirectory()) continue
    for (const n of names(dir)) {
      const m = TMP_SAVE.exec(n)
      if (!m || alive(Number(m[2]))) continue
      const st = lstat(path.join(dir, n))
      const saved = lstat(path.join(dir, m[1]))
      // only when the real file was written after it: until then the piece could be the newest there is
      if (!st?.isFile() || !saved?.isFile() || saved.mtimeMs <= st.mtimeMs || now - touched(st) < DAY) continue
      out.push({ kind: 'unfinished', path: path.join(dir, n), bytes: st.size })
    }
  }
  const old = r.updates && installedInstaller(r.updates, r.version)
  if (old) out.push({ kind: 'installer', path: old.file, bytes: old.bytes })
  return out
}

/** Like rm -r, but a link or junction met on the way is unlinked, not entered. */
export function removeTree(dir: string): void {
  for (const n of fs.readdirSync(dir)) {
    const at = path.join(dir, n)
    const st = fs.lstatSync(at)
    if (st.isSymbolicLink()) fs.unlinkSync(at)
    else if (st.isDirectory()) removeTree(at)
    else fs.rmSync(at, { force: true })
  }
  fs.rmdirSync(dir)
}

/** Removes a leftover; throws, with the folder whole, while something inside is open. */
export function take(at: string): void {
  const going = at.endsWith(GOING) ? at : at + GOING
  if (going !== at) fs.renameSync(at, going)
  if (fs.lstatSync(going).isDirectory()) removeTree(going)
  else fs.unlinkSync(going)
}

/**
 * Removes what a plan made now still lists; with `only`, just those of it (what the user saw). Something in use stays, for the next run.
 */
export function clean(r: CareRoots, only?: string[], now = Date.now()): CareItem[] {
  const gone: CareItem[] = []
  for (const it of plan(r, now)) {
    if (only && !only.includes(it.path)) continue
    try {
      if (it.kind === 'temp') take(it.path)
      else fs.unlinkSync(it.path)
      if (it.kind === 'installer') fs.rmSync(path.join(path.dirname(it.path), 'update-info.json'), { force: true })
      gone.push(it)
    } catch {
      // open somewhere
    }
  }
  return gone
}

function size(p: string): number {
  const st = lstat(p)
  return st ? look(p, st).bytes : 0
}

/** Read only: how much each part takes. */
export function report(r: CareRoots): DiskReport {
  const row = (id: SpaceId, p: string, bytes = size(p)): SpaceRow => ({ id, path: p, bytes })
  const at = (n: string): string => path.join(r.data, n)
  const own: SpaceRow[] = [
    row('chats', at('transcripts')),
    row('undo', at('checkpoints')),
    row('models', at('models')),
    row('profiles', at('profiles')),
    row('skillBackups', at('skill-backups')),
    row('worktrees', at('worktrees'))
  ]
  const known = new Set(own.map((x) => path.basename(x.path)))
  own.push(row('rest', r.data, names(r.data).reduce((n, x) => (known.has(x) ? n : n + size(at(x))), 0)))
  if (r.updates) own.push(row('updates', r.updates))
  own.push(row('temp', r.temp, names(r.temp).reduce((n, x) => (/^jolty-/i.test(x) && !inside(r.data, path.join(r.temp, x)) ? n + size(path.join(r.temp, x)) : n), 0)))
  const fsInfo = fs.statfsSync(r.data)
  return {
    own: own.filter((x) => x.bytes > 0).sort((a, b) => b.bytes - a.bytes),
    others: [row('claude', path.join(r.home, '.claude')), row('codex', path.join(r.home, '.codex')), row('opencode', path.join(r.home, '.local', 'share', 'opencode'))].filter((x) => x.bytes > 0),
    free: fsInfo.bavail * fsInfo.bsize
  }
}

// ------------------------------------------------------------------ old conversations, stored smaller
const OLD = 30 * DAY
const PRESS_MAX = 400e6
const BATCH = 40

export interface Pressed {
  name: string
  /** the original when it was copied: it is replaced only if it still is this one */
  key: string
  /** the copy to put in its place; none when it would not get smaller */
  file?: string
  saved: number
}

export const keyOf = (st: fs.Stats): string => `${Math.round(st.mtimeMs)}:${st.size}`
export const pressDir = (data: string): string => path.join(data, 'compress-tmp')

/**
 * Windows' own compression (what "Compact OS" uses) for conversations not written in a month: every program still reads the same bytes, at
 * the same speed (measured: 115 MB in 164 ms before, 136 ms after). It works on a copy beside, compared byte by byte, so nobody ever
 * meets the original locked or half done; the main process then swaps them (housekeeping.ts). `skip`: files done before, by name.
 */
export function press(r: CareRoots, skip: Record<string, string>, now = Date.now()): Pressed[] {
  const from = path.join(r.data, 'transcripts')
  const tmp = pressDir(r.data)
  const left = lstat(tmp)
  if (left?.isSymbolicLink()) return []
  if (left) removeTree(tmp)
  if (process.platform !== 'win32' || !lstat(from)?.isDirectory()) return []
  const compact = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'compact.exe')
  if (!fs.existsSync(compact)) return []
  const todo: { name: string; st: fs.Stats }[] = []
  let sum = 0
  for (const name of names(from)) {
    if (!name.endsWith('.json')) continue
    const st = lstat(path.join(from, name))
    if (!st?.isFile() || st.nlink > 1 || st.size < 65536 || now - st.mtimeMs < OLD || skip[name] === keyOf(st)) continue
    if (sum + st.size > PRESS_MAX) continue
    sum += st.size
    todo.push({ name, st })
  }
  const out: Pressed[] = []
  if (!todo.length) return out
  fs.mkdirSync(tmp)
  for (let i = 0; i < todo.length; i += BATCH) {
    const batch = todo.slice(i, i + BATCH)
    // copies need room first: a disk almost full is not the place for this
    const room = fs.statfsSync(tmp)
    if (room.bavail * room.bsize < batch.reduce((n, b) => n + b.st.size, 0) + 1e9) break
    for (const b of batch) fs.copyFileSync(path.join(from, b.name), path.join(tmp, b.name))
    const p = spawnSync(compact, ['/c', '/i', '/q', '/exe:xpress16k', ...batch.map((b) => b.name)], { cwd: tmp, windowsHide: true, timeout: 10 * 60_000, stdio: 'ignore' })
    if (p.error) break
    for (const b of batch) {
      const file = path.join(tmp, b.name)
      const same = fs.readFileSync(file).equals(fs.readFileSync(path.join(from, b.name)))
      const saved = same ? b.st.size - fs.statSync(file).blocks * 512 : 0
      const worth = saved > b.st.size / 10
      if (worth) fs.utimesSync(file, b.st.atimeMs / 1000, b.st.mtimeMs / 1000)
      else fs.rmSync(file)
      out.push({ name: b.name, key: keyOf(b.st), saved: worth ? saved : 0, ...(worth && { file }) })
    }
  }
  return out
}

/** The roots of this PC; a test run gets folders of its own and never the person's. */
export function careRoots(data: string, version: string): CareRoots {
  const pc = process.env.JOLTY_TEST && (process.env.JOLTY_CARE_PC || path.join(data, 'no-pc'))
  if (pc) return { data, version, temp: path.join(pc, 'temp'), home: path.join(pc, 'home'), updates: path.join(pc, 'updates') }
  return { data, version, temp: os.tmpdir(), home: os.homedir(), ...(process.platform === 'win32' && process.env.LOCALAPPDATA && { updates: path.join(process.env.LOCALAPPDATA, 'jolty-updater') }) }
}
