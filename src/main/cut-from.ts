// What a new worktree starts from: how the folder of the lead stands (uncommitted work, commits the remote has and the
// folder does not), another commit than the current one when it is named, and the uncommitted work itself when it is asked for.
// Nothing here writes in that folder: not its files, not its index, not its branches.
import { execFile } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { holdsKey, secretName } from './engines/secret-files'

/** a file bigger than this, or more than this together, is not work in progress but data: it stays out */
const FILE_BYTES = 5 * 1024 * 1024
const ALL_BYTES = 50 * 1024 * 1024
const MAX_FILES = 2000
/** the remote is only asked where its branch stands; a slow one must not hold up the start */
const REMOTE_MS = 6000

interface GitOptions {
  env?: NodeJS.ProcessEnv
  input?: string
  timeout?: number
}

/** `raw`: the output as it is, for lists that end lines with NUL. No optional locks: a look must not touch the user's index. */
function git(cwd: string, args: string[], o: GitOptions = {}, raw = false): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = execFile('git', ['--no-optional-locks', ...args], { cwd, timeout: o.timeout ?? 60000, windowsHide: true, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ...o.env } }, (err, out, errOut) => {
      if (err) reject(new Error(String(errOut || err.message).trim()))
      else resolve(raw ? String(out) : String(out).trim())
    })
    p.stdin?.on('error', () => undefined)
    p.stdin?.end(o.input ?? '')
  })
}

const list = (out: string): string[] => out.split('\0').filter(Boolean)

/** Every file that is not as in the last commit, and the untracked ones that no ignore rule covers. Deleted ones too. */
async function changed(root: string): Promise<string[]> {
  const [tracked, untracked] = await Promise.all([
    git(root, ['diff', '--name-only', '--no-renames', '--ignore-submodules=all', '-z', 'HEAD', '--'], {}, true),
    git(root, ['ls-files', '--others', '--exclude-standard', '-z'], {}, true)
  ])
  return [...new Set([...list(tracked), ...list(untracked)])].sort()
}

export interface FolderState {
  files: string[]
  /** the branch it is compared with, how many commits it has that the folder lacks, and whether it holds more that were never fetched */
  remote?: { name: string; behind: number; unfetched: boolean }
}

export async function folderState(root: string): Promise<FolderState> {
  const [files, remote] = await Promise.all([changed(root).catch(() => []), remoteState(root).catch(() => undefined)])
  return { files, remote }
}

/** Against the branch it follows, or the main branch of the remote when it follows none. */
async function remoteState(root: string): Promise<FolderState['remote']> {
  const name =
    (await git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']).catch(() => '')) ||
    (await git(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']).catch(() => ''))
  if (!name.includes('/')) return undefined
  const behind = Number(await git(root, ['rev-list', '--count', `HEAD..refs/remotes/${name}`]))
  const known = await git(root, ['rev-parse', `refs/remotes/${name}`])
  const remote = (await git(root, ['remote'])).split(/\s+/).find((r) => name.startsWith(`${r}/`))
  if (!remote) return { name, behind, unfetched: false }
  // never a sign-in window: a remote that wants one is taken as last fetched
  const quiet = { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: '', SSH_ASKPASS: '' }
  const there = await git(root, ['ls-remote', '--exit-code', remote, `refs/heads/${name.slice(remote.length + 1)}`], { env: quiet, timeout: REMOTE_MS }).catch(() => '')
  const tip = /^[0-9a-f]{40,64}(?=\s)/.exec(there)?.[0]
  // a tip the folder already has (it pushed from another worktree, say) is nothing new
  const unfetched = Boolean(tip && tip !== known && !(await git(root, ['merge-base', '--is-ancestor', tip, 'HEAD']).then(() => true, () => false)))
  return { name, behind, unfetched }
}

/** The commit a name stands for (branch, tag, origin/main, a hash). Throws in words the model can act on. */
export async function commitOf(root: string, from: string): Promise<string> {
  const sha = await git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${from}^{commit}`]).catch(() => '')
  if (!/^[0-9a-f]{40,64}$/.test(sha)) throw new Error(`No session was started: "${from.slice(0, 200)}" is not a branch, tag or commit of ${root}. A branch that is only on the remote needs a git fetch first, then its name is like origin/main.`)
  return sha
}

export interface Snapshot {
  commit: string
  taken: string[]
  left: { file: string; why: string }[]
}

async function whyNot(root: string, file: string, room: number): Promise<{ why?: string; size: number }> {
  if (file.endsWith('/')) return { why: 'a repository of its own', size: 0 }
  if (secretName(`/${file}`)) return { why: 'may hold secrets', size: 0 }
  const full = path.join(root, file)
  const st = await fs.promises.lstat(full).catch(() => undefined)
  // deleted: the worktree must not have it either
  if (!st) return { size: 0 }
  if (st.isDirectory()) return { why: 'a repository of its own', size: 0 }
  if (!st.isFile()) return { size: 0 }
  if (st.size > FILE_BYTES) return { why: `${Math.round(st.size / 1024 / 1024)} MB`, size: 0 }
  if (st.size > room) return { why: 'too much together', size: 0 }
  if (holdsKey(await fs.promises.readFile(full, 'latin1'))) return { why: 'has a key in it', size: 0 }
  return { size: st.size }
}

/**
 * The uncommitted work of the folder as a commit on top of its current one, for a new branch to start from. It is made
 * through an index of its own, so the folder, its index and its branches stay as they are. Undefined: nothing to take.
 */
export async function snapshot(root: string, base: string): Promise<Snapshot | undefined> {
  if (await git(root, ['ls-files', '--unmerged'])) throw new Error('No session was started: the folder is in the middle of a merge with conflicts, so its uncommitted changes cannot be taken. Finish the merge, or start without uncommitted: true.')
  const files = await changed(root)
  const left: Snapshot['left'] = []
  const taken: string[] = []
  let room = ALL_BYTES
  for (const file of files) {
    const { why, size } = taken.length >= MAX_FILES ? { why: `more than ${MAX_FILES} files`, size: 0 } : await whyNot(root, file, room).catch(() => ({ why: 'cannot be read', size: 0 }))
    if (why) left.push({ file, why })
    else {
      room -= size
      taken.push(file)
    }
  }
  if (!taken.length) return left.length ? { commit: base, taken, left } : undefined
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'jolty-index-'))
  try {
    const env = { GIT_INDEX_FILE: path.join(dir, 'index') }
    await git(root, ['read-tree', base], { env })
    // names as they are, not patterns: a file may be called [id].tsx; force: one the user added although a rule ignores it
    await git(root, ['--literal-pathspecs', 'add', '--all', '--force', '--pathspec-from-file=-', '--pathspec-file-nul'], { env, input: taken.join('\0') })
    const tree = await git(root, ['write-tree'], { env })
    const who = (await git(root, ['var', 'GIT_COMMITTER_IDENT']).catch(() => '')) ? [] : ['-c', 'user.name=Jolty', '-c', 'user.email=jolty@localhost']
    const commit = await git(root, [...who, 'commit-tree', tree, '-p', base, '-m', 'Uncommitted changes of the main folder, as the session found them'])
    return { commit, taken, left }
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

const some = (names: string[], n = 6): string => `${names.slice(0, n).join(', ')}${names.length > n ? ` and ${names.length - n} more` : ''}`
const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`

/** What the lead reads about the start: only what it may not expect, so a clean and current folder adds nothing. */
export function cutNote(state: FolderState, o: { from?: string; snap?: Snapshot; asked?: boolean; isolated: boolean }): string {
  const out: string[] = []
  if (o.snap?.taken.length) {
    out.push(
      `Your uncommitted changes went with it (${count(o.snap.taken.length, 'file')}: ${some(o.snap.taken)}), as the first commit of its branch. Your folder still has them uncommitted: commit them there before you merge the branch, or git refuses the merge.`
    )
  } else if (o.asked && !o.snap) out.push('There were no uncommitted changes to take.')
  if (o.snap?.left.length) out.push(`Left out: ${some(o.snap.left.map((l) => `${l.file} (${l.why})`))}.`)
  if (o.isolated && !o.asked && state.files.length)
    out.push(
      `NOTE: your folder has ${count(state.files.length, 'uncommitted file')} (${some(state.files)}) that ${state.files.length === 1 ? 'is' : 'are'} NOT in its worktree. If the job needs them, close it, then commit them first or start it again with uncommitted: true.`
    )
  const r = state.remote
  if (r && !o.from && (r.behind || r.unfetched))
    out.push(
      `NOTE: the folder is behind ${r.name}${r.behind ? ` by ${count(r.behind, 'commit')}` : ''}${r.unfetched ? `${r.behind ? ', and' : ':'} the remote has newer commits that were not fetched yet` : ''}, so the session does not have them.${o.isolated ? ` To start from there: ${r.unfetched ? 'git fetch, then ' : ''}from: "${r.name}".` : ''}`
    )
  return out.join(' ')
}
