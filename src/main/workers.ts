// What a lead session needs to run several sessions at once: a git worktree per session, so two of
// them never write the same file. The notes they share are in ledger.ts.
import { execFile } from 'child_process'
import fs from 'fs'
import path from 'path'
import type { SessionMeta } from '@shared/types'
import { dataDir } from './store'
import { slug } from './ledger'
import { commitOf, snapshot, type Snapshot } from './cut-from'

type Worktree = NonNullable<SessionMeta['worktree']>

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, timeout: 60000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, out, errOut) => {
      if (err) reject(new Error(String(errOut || err.message).trim()))
      else resolve(String(out).trim())
    })
  })
}

/** The repository folder `cwd` belongs to, or undefined when it is not inside one. */
export async function gitRoot(cwd: string): Promise<string | undefined> {
  try {
    return path.resolve(await git(cwd, ['rev-parse', '--show-toplevel']))
  } catch {
    return undefined
  }
}

/**
 * A new worktree on its own branch, cut from the current commit of `cwd`. It lives in Jolty's data
 * folder, so nothing is left in the user's project folders besides the branch itself.
 * `cwd` of the new session keeps the same place inside the repository as the lead's.
 * `start.from` cuts it from another commit; `start.uncommitted` takes the uncommitted work of the folder along, as a commit
 * the branch starts from, so what the session itself did stays apart from it.
 */
export async function addWorktree(cwd: string, id: string, title: string, start: { from?: string; uncommitted?: boolean } = {}): Promise<{ cwd: string; info: Worktree; snap?: Snapshot } | undefined> {
  const root = await gitRoot(cwd)
  if (!root) return undefined
  let base = await git(root, ['rev-parse', 'HEAD']).catch(() => '')
  // a repository without a commit has nothing to branch from
  if (!base) return undefined
  if (start.from) base = await commitOf(root, start.from)
  const snap = start.uncommitted ? await snapshot(root, base) : undefined
  if (snap) base = snap.commit
  const branch = `jolty/${slug(title)}-${id.slice(0, 4)}`
  const dir = path.join(dataDir(), 'worktrees', `${slug(path.basename(root))}-${id}`)
  fs.mkdirSync(path.dirname(dir), { recursive: true })
  await git(root, ['worktree', 'add', '-b', branch, dir, base])
  const inside = path.relative(root, cwd)
  return { cwd: inside ? path.join(dir, inside) : dir, info: { path: dir, branch, base, root }, snap }
}

/**
 * Removes a worktree nobody needs: only when it has no changes and no commits of its own.
 * Work that exists nowhere else is kept, on its branch, and `kept` says so.
 */
export async function removeWorktree(w: Worktree): Promise<'removed' | 'kept'> {
  try {
    if (fs.existsSync(w.path)) {
      const dirty = await git(w.path, ['status', '--porcelain'])
      const head = await git(w.path, ['rev-parse', 'HEAD'])
      if (dirty || head !== w.base) return 'kept'
      await git(w.root, ['worktree', 'remove', '--force', w.path])
    } else await git(w.root, ['worktree', 'prune'])
    await git(w.root, ['branch', '-D', w.branch]).catch(() => undefined)
    return 'removed'
  } catch {
    return 'kept'
  }
}
