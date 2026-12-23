// File undo for the engines that keep no copies of their own (Codex, OpenCode, Hermes): before each message the folder is
// committed to a shadow git repo that lives in Jolty's data folder, never inside the project. Undo puts the folder back to
// that commit. Claude Code has its own checkpoints (claude.ts rewind), so it does not come through here.
//
// One store per folder, shared by all its chats: a file that did not change is kept once, however many chats and messages
// point at it, and git packs the store (zlib + deltas) once loose copies pile up. Each snapshot is a commit without a parent,
// so removing a chat or an old snapshot really lets its files go.
// shortcut: nested git repos and files over BIG are not followed, media/archives are skipped; upgrade if undo is wanted there.
import { execFile } from 'child_process'
import { createHash } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { tr } from '@shared/i18n'

const SKIP = [
  'node_modules/', '.git/', '.venv/', 'venv/', '__pycache__/', 'dist/', 'build/', 'out/', '.next/', 'target/', '.gradle/', '.cache/',
  '*.mp4', '*.mov', '*.mkv', '*.avi', '*.wav', '*.mp3', '*.zip', '*.7z', '*.rar', '*.iso', '*.exe', '*.dll', '*.blend', '*.psd', '*.prproj', '*.safetensors', '*.ckpt', '*.gguf', '*.glb', '*.fbx'
]
const BIG = 10 * 1024 * 1024
/** how long a message waits for its copy; the first copy of a big folder goes on after that, so the next message finds it ready */
const WAIT_MS = 15000
const WORK_MS = 15 * 60000
const KEEP_MS = 30 * 86400000
const WARM_MS = 7 * 86400000
const MIN_FREE = 2 * 1024 ** 3
const PACK_AT = 1500

const safe = (id: string): string => id.replace(/[^\w-]/g, '_')
const ref = (sessionId: string, itemId: string): string => `refs/jolty/${safe(sessionId)}/${safe(itemId)}`
const root = (dataDir: string): string => path.join(dataDir, 'checkpoints')
const folders = (dataDir: string): string => path.join(root(dataDir), 'folders')

/** The store of a folder: the same one for every chat that works there. */
export function storeOf(dataDir: string, cwd: string): string {
  const full = path.resolve(cwd)
  const key = process.platform === 'win32' ? full.toLowerCase() : full
  return path.join(folders(dataDir), `${createHash('sha1').update(key).digest('hex').slice(0, 20)}.git`)
}

function git(gitDir: string, cwd: string | null, args: string[]): Promise<string> {
  const base = ['--git-dir', gitDir, ...(cwd ? ['--work-tree', cwd] : []), '-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', '-c', 'core.quotepath=off', '-c', 'core.longpaths=true', '-c', 'gc.auto=0', '-c', 'pack.threads=2', '-c', 'user.name=Jolty', '-c', 'user.email=jolty@localhost']
  return new Promise((resolve, reject) => {
    execFile('git', [...base, ...args], { cwd: cwd ?? gitDir, timeout: WORK_MS, windowsHide: true, maxBuffer: 256 * 1024 * 1024 }, (err, out, errOut) => {
      if (!err) return resolve(String(out))
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return reject(new Error(tr("Git nu e instalat sau nu e în PATH.")))
      reject(new Error(String(errOut || err.message).trim()))
    })
  })
}

// Chats of the same folder share its index, so what touches a store runs one at a time.
const queues = new Map<string, Promise<unknown>>()
function inTurn<T>(dir: string, job: () => Promise<T>): Promise<T> {
  const run = (queues.get(dir) ?? Promise.resolve()).then(job, job)
  const tail = run.then(() => {}, () => {})
  queues.set(dir, tail)
  void tail.then(() => {
    if (queues.get(dir) === tail) queues.delete(dir)
  })
  return run
}

/** a folder that is too big or too personal to copy on every message */
function tooWide(cwd: string): boolean {
  const here = path.resolve(cwd)
  return here === path.parse(here).root || here === path.resolve(os.homedir())
}

async function freeSpace(dir: string): Promise<number> {
  try {
    const s = await fs.promises.statfs(dir)
    return s.bavail * s.bsize
  } catch {
    return Infinity
  }
}

const literal = (rel: string): string => '/' + rel.replace(/[\\*?[\]]/g, '\\$&').replace(/ (?=\/?$)/, '\\ ')

/** Leaves out what a copy cannot or should not hold: nested repos (one without commits makes `git add` fail) and big files.
 *  The list only grows: a path that came back later would look new next to an older copy, and undo would delete it. */
async function leaveOut(dir: string, cwd: string): Promise<void> {
  const add: string[] = []
  for (const rel of (await git(dir, cwd, ['ls-files', '--others', '--exclude-standard', '-z'])).split('\0')) {
    if (!rel) continue
    if (rel.endsWith('/')) add.push(literal(rel))
    else {
      const st = await fs.promises.lstat(path.join(cwd, rel)).catch(() => null)
      if (st && st.size > BIG) add.push(literal(rel))
    }
  }
  if (add.length) await fs.promises.appendFile(path.join(dir, 'info', 'exclude'), add.join('\n') + '\n')
}

/** Brings the store's index to the folder as it is now. Only inside inTurn. */
async function refresh(dir: string, cwd: string): Promise<void> {
  if (!fs.existsSync(path.join(dir, 'HEAD'))) {
    fs.mkdirSync(dir, { recursive: true })
    await git(dir, cwd, ['init', '-q'])
    fs.mkdirSync(path.join(dir, 'info'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'info', 'exclude'), SKIP.join('\n') + '\n')
  }
  // a copy cut short by Jolty closing leaves its lock behind
  fs.rmSync(path.join(dir, 'index.lock'), { force: true })
  await leaveOut(dir, cwd)
  await git(dir, cwd, ['add', '-A'])
}

/** Saves the folder as it is now, under the id of the message about to be sent. Never throws: a message must go out even when this cannot. */
export async function snapshot(dataDir: string, sessionId: string, cwd: string, itemId: string, waitMs = WAIT_MS): Promise<void> {
  try {
    if (!fs.existsSync(cwd) || tooWide(cwd)) return
    fs.mkdirSync(folders(dataDir), { recursive: true })
    if ((await freeSpace(folders(dataDir))) < MIN_FREE) return console.warn('[checkpoints] the disk is almost full, no copy for this message')
    const dir = storeOf(dataDir, cwd)
    let late = false
    const job = inTurn(dir, async () => {
      // the message left while this waited its turn: the model may already be editing, and an earlier job warms the store
      if (late) return
      await refresh(dir, cwd)
      const tree = (await git(dir, cwd, ['write-tree'])).trim()
      const commit = (await git(dir, cwd, ['commit-tree', tree, '-m', itemId])).trim()
      // too late to be the state before the message: the files stay stored, but nothing offers them for undo
      if (!late) await git(dir, cwd, ['update-ref', ref(sessionId, itemId), commit])
    })
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        late = true
        console.warn('[checkpoints] the copy takes too long, the message goes out without it')
        resolve()
      }, waitMs)
    })
    void job.then(() => pack(dir)).catch(() => {})
    await Promise.race([job, timeout]).finally(() => clearTimeout(timer))
  } catch (err) {
    console.warn('[checkpoints] snapshot failed:', err instanceof Error ? err.message : err)
  }
}

const packing = new Map<string, Promise<void>>()
/** Compresses the store once enough loose files pile up. Git lets this run next to a snapshot: what is younger than an hour stays. */
export async function pack(dir: string, force = false): Promise<void> {
  const running = packing.get(dir)
  if (running && !force) return
  await running
  const run = compress(dir, force)
    .catch((err) => console.warn('[checkpoints] pack failed:', err instanceof Error ? err.message : err))
    .finally(() => {
      if (packing.get(dir) === run) packing.delete(dir)
    })
  packing.set(dir, run)
  await run
}
async function compress(dir: string, force: boolean): Promise<void> {
  const loose = Number(/count: (\d+)/.exec(await git(dir, null, ['count-objects', '-v']))?.[1] ?? 0)
  if (!force && loose < PACK_AT) return
  if ((await freeSpace(dir)) < MIN_FREE / 2) return
  await git(dir, null, ['gc', '-q', '--prune=1.hour.ago'])
}

export interface Change {
  files: string[]
  insertions: number
  deletions: number
}

const hasRef = (dir: string, name: string): Promise<boolean> =>
  fs.existsSync(path.join(dir, 'HEAD')) ? git(dir, null, ['rev-parse', '--verify', '-q', name]).then(() => true, () => false) : Promise.resolve(false)

/** What undoing to the state before this message would change; with `apply` it does it. */
export async function rewind(dataDir: string, sessionId: string, cwd: string, itemId: string, apply: boolean): Promise<Change> {
  let dir = storeOf(dataDir, cwd)
  let name = ref(sessionId, itemId)
  if (!(await hasRef(dir, name))) {
    // up to 0.42 every chat had a store of its own
    dir = path.join(root(dataDir), `${safe(sessionId)}.git`)
    name = `refs/jolty/${safe(itemId)}`
    if (!(await hasRef(dir, name))) throw new Error(tr("Nu există o copie a fișierelor pentru acest mesaj (de exemplu, a fost trimis înainte de actualizarea Jolty)."))
  }
  if (!fs.existsSync(cwd)) throw new Error(tr("Folderul {path} nu mai există.", { path: cwd }))
  return inTurn(dir, async () => {
    await refresh(dir, cwd)
    const change: Change = { files: [], insertions: 0, deletions: 0 }
    // the index now holds the folder as it is, so the difference to the saved commit is what undo would touch
    for (const line of (await git(dir, cwd, ['diff', '--cached', '--no-renames', '--numstat', '-z', name])).split('\0')) {
      const m = /^(\d+|-)\t(\d+|-)\t(.+)$/s.exec(line)
      if (!m) continue
      change.files.push(m[3])
      // numstat is the folder against the saved commit; undo goes the other way, so added and removed lines swap
      change.deletions += m[1] === '-' ? 0 : Number(m[1])
      change.insertions += m[2] === '-' ? 0 : Number(m[2])
    }
    if (apply && change.files.length) await git(dir, cwd, ['read-tree', '--reset', '-u', name])
    return change
  })
}

const list = (dir: string): string[] => {
  try {
    return fs.readdirSync(dir).filter((n) => n.endsWith('.git')).map((n) => path.join(dir, n))
  } catch {
    return []
  }
}
const remove = (dir: string): Promise<void> => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 3 })

interface Saved {
  name: string
  at: number
}
async function saved(dir: string, under = 'refs/jolty'): Promise<Saved[]> {
  const out = await git(dir, null, ['for-each-ref', '--format=%(refname) %(creatordate:unix)', under])
  return out.split('\n').filter(Boolean).map((l) => ({ name: l.split(' ')[0], at: Number(l.split(' ')[1]) * 1000 }))
}
async function forgetRefs(dir: string, refs: Saved[]): Promise<void> {
  for (const r of refs) await git(dir, null, ['update-ref', '-d', r.name])
}

/** Removes the copies of a chat that is gone. The files only it used go at the next pack. */
export async function drop(dataDir: string, sessionId: string): Promise<void> {
  try {
    await remove(path.join(root(dataDir), `${safe(sessionId)}.git`))
    for (const dir of list(folders(dataDir))) await inTurn(dir, async () => forgetRefs(dir, await saved(dir, `refs/jolty/${safe(sessionId)}/`)))
  } catch (err) {
    console.warn('[checkpoints] drop failed:', err instanceof Error ? err.message : err)
  }
}

/** At start: old copies go, and so do the stores that hold none (up to 0.42 a copy that failed left all its files behind). */
export async function sweep(dataDir: string, now = Date.now()): Promise<void> {
  for (const dir of [...list(root(dataDir)), ...list(folders(dataDir))]) {
    try {
      await inTurn(dir, async () => {
        const all = await saved(dir)
        const old = all.filter((r) => now - r.at > KEEP_MS)
        if (old.length === all.length) {
          // a big folder's first copy may be done with no message saved yet: it stays a week, so the next message is quick
          const index = await fs.promises.stat(path.join(dir, 'index')).catch(() => null)
          if (all.length || !index || now - index.mtimeMs > WARM_MS) return remove(dir)
        }
        await forgetRefs(dir, old)
        if (old.length) await pack(dir, true)
      })
    } catch (err) {
      console.warn('[checkpoints] sweep failed:', err instanceof Error ? err.message : err)
    }
  }
}
