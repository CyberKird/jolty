// What a new worktree starts from: how the folder stands, another commit, the uncommitted work, and that the folder never changes.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'

const top = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-cut-'))
process.env.JOLTY_DATA_DIR = path.join(top, 'data')
process.env.GIT_CONFIG_GLOBAL = path.join(top, 'gitconfig')
process.env.GIT_CONFIG_NOSYSTEM = '1'
fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, '[user]\n\tname = test\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = true\n')
after(() => fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 }))
// imported after the env vars are set
const { addWorktree, removeWorktree } = await import('../src/main/workers')
const { cutNote, folderState } = await import('../src/main/cut-from')

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const put = (dir: string, file: string, text: string | Buffer): void => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
  fs.writeFileSync(path.join(dir, file), text)
}
let n = 0
function repo(): string {
  const dir = path.join(top, `repo${++n}`)
  fs.mkdirSync(dir)
  git(dir, 'init', '-q')
  put(dir, 'src/a.txt', 'one\r\ntwo\r\n')
  put(dir, 'src/gone.txt', 'gone')
  put(dir, '.gitignore', 'build/\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-q', '-m', 'first')
  return dir
}
const id = (): string => Math.random().toString(16).slice(2, 10).padEnd(8, '0')
/** everything about the folder that must stay: its index byte by byte, its branch, what git says about it */
const stand = (dir: string): string => JSON.stringify([fs.readFileSync(path.join(dir, '.git/index'), 'base64'), git(dir, 'rev-parse', 'HEAD'), git(dir, 'status', '--porcelain'), git(dir, 'stash', 'list')])

test('a clean folder with no remote adds nothing to the answer', async () => {
  const dir = repo()
  const state = await folderState(dir)
  assert.deepEqual(state, { files: [], remote: undefined })
  assert.equal(cutNote(state, { isolated: true }), '')
})

test('uncommitted work is named, and stays out unless it is asked for', async () => {
  const dir = repo()
  put(dir, 'src/a.txt', 'changed')
  put(dir, 'new file.txt', 'new')
  put(dir, 'build/out.js', 'ignored')
  const state = await folderState(dir)
  assert.deepEqual(state.files, ['new file.txt', 'src/a.txt'])
  assert.match(cutNote(state, { isolated: true }), /2 uncommitted files \(new file\.txt, src\/a\.txt\) that are NOT in its worktree.*uncommitted: true/)
  // in the folder itself the session sees them
  assert.equal(cutNote(state, { isolated: false }), '')
  const made = await addWorktree(dir, id(), 'job')
  assert.equal(made!.snap, undefined)
  assert.equal(made!.info.base, git(dir, 'rev-parse', 'HEAD'))
  assert.ok(!fs.existsSync(path.join(made!.cwd, 'new file.txt')))
})

test('uncommitted: true takes changed, new, staged and deleted files, and the folder is not touched', async () => {
  const dir = repo()
  put(dir, 'src/a.txt', 'one\r\nTWO\r\n')
  put(dir, 'app/[id]/page.tsx', 'page')
  put(dir, 'staged.txt', 'staged')
  git(dir, 'add', 'staged.txt')
  fs.rmSync(path.join(dir, 'src/gone.txt'))
  put(dir, 'build/out.js', 'ignored')
  put(dir, '.env', 'A=1')
  put(dir, 'config.ts', `export const k = "sk-${'a1'.repeat(20)}"`)
  put(dir, 'movie.bin', Buffer.alloc(6 * 1024 * 1024))
  const before = stand(dir)
  const made = await addWorktree(path.join(dir, 'src'), id(), 'job', { uncommitted: true })
  assert.equal(stand(dir), before)
  const at = made!.info.path
  assert.equal(made!.cwd, path.join(at, 'src'))
  assert.equal(fs.readFileSync(path.join(at, 'src/a.txt'), 'utf8'), 'one\r\nTWO\r\n')
  assert.equal(fs.readFileSync(path.join(at, 'app/[id]/page.tsx'), 'utf8'), 'page')
  assert.ok(fs.existsSync(path.join(at, 'staged.txt')))
  for (const f of ['src/gone.txt', 'build', '.env', 'config.ts', 'movie.bin']) assert.ok(!fs.existsSync(path.join(at, f)), f)
  // clean, with the snapshot as its start: what the session does itself stays apart
  assert.equal(git(at, 'status', '--porcelain'), '')
  assert.equal(git(at, 'rev-parse', 'HEAD'), made!.info.base)
  assert.equal(git(at, 'rev-parse', 'HEAD^'), git(dir, 'rev-parse', 'HEAD'))
  const note = cutNote(await folderState(dir), { snap: made!.snap, asked: true, isolated: true })
  assert.match(note, /4 files: app\/\[id\]\/page\.tsx, src\/a\.txt, src\/gone\.txt, staged\.txt/)
  assert.match(note, /Left out: \.env \(may hold secrets\), config\.ts \(has a key in it\), movie\.bin \(6 MB\)/)
  assert.doesNotMatch(note, /NOT in its worktree/)
  // nothing of its own: it goes away as any other
  assert.equal(await removeWorktree(made!.info), 'removed')
  assert.equal(stand(dir), before)
  assert.deepEqual(fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('jolty-index-') && Date.now() - fs.statSync(path.join(os.tmpdir(), f)).mtimeMs < 5000), [])
})

test('uncommitted: true with nothing to take, and in the middle of a conflict', async () => {
  const dir = repo()
  const made = await addWorktree(dir, id(), 'job', { uncommitted: true })
  assert.equal(made!.info.base, git(dir, 'rev-parse', 'HEAD'))
  assert.match(cutNote(await folderState(dir), { snap: made!.snap, asked: true, isolated: true }), /no uncommitted changes to take/)
  git(dir, 'checkout', '-q', '-b', 'other')
  put(dir, 'src/a.txt', 'other')
  git(dir, 'commit', '-qam', 'other')
  git(dir, 'checkout', '-q', 'main')
  put(dir, 'src/a.txt', 'mine')
  git(dir, 'commit', '-qam', 'mine')
  assert.throws(() => git(dir, 'merge', 'other'))
  const trees = git(dir, 'worktree', 'list')
  await assert.rejects(addWorktree(dir, id(), 'job', { uncommitted: true }), /middle of a merge/)
  assert.equal(git(dir, 'worktree', 'list'), trees)
})

test('from: a branch, a tag or a hash; a wrong name or an option in its place starts nothing', async () => {
  const dir = repo()
  const first = git(dir, 'rev-parse', 'HEAD')
  git(dir, 'tag', 'v1')
  put(dir, 'b.txt', 'b')
  git(dir, 'add', '.')
  git(dir, 'commit', '-q', '-m', 'second')
  for (const from of ['v1', first, 'main~1']) assert.equal((await addWorktree(dir, id(), 'job', { from }))!.info.base, first)
  const branches = git(dir, 'branch')
  for (const from of ['nope', '--all', '-q', 'HEAD:b.txt']) await assert.rejects(addWorktree(dir, id(), 'job', { from }), /is not a branch, tag or commit/)
  assert.equal(git(dir, 'branch'), branches)
})

test('behind the remote: what was fetched is counted, what was not is found without fetching it', async () => {
  const far = repo()
  const dir = path.join(top, `clone${++n}`)
  git(top, 'clone', '-q', far, dir)
  assert.deepEqual((await folderState(dir)).remote, { name: 'origin/main', behind: 0, unfetched: false })
  put(far, 'c.txt', 'c')
  git(far, 'add', '.')
  git(far, 'commit', '-q', '-m', 'later')
  const known = git(dir, 'rev-parse', 'origin/main')
  let state = await folderState(dir)
  assert.deepEqual(state.remote, { name: 'origin/main', behind: 0, unfetched: true })
  assert.equal(git(dir, 'rev-parse', 'origin/main'), known)
  assert.match(cutNote(state, { isolated: true }), /behind origin\/main: the remote has newer commits that were not fetched yet.*git fetch, then from: "origin\/main"/)
  git(dir, 'fetch', '-q')
  state = await folderState(dir)
  assert.deepEqual(state.remote, { name: 'origin/main', behind: 1, unfetched: false })
  assert.match(cutNote(state, { isolated: true }), /behind origin\/main by 1 commit, so/)
  assert.equal(cutNote(state, { isolated: true, from: 'origin/main' }), '')
  // a branch of its own that follows nothing is compared with the main branch of the remote
  git(dir, 'checkout', '-q', '-b', 'mine')
  assert.equal((await folderState(dir)).remote!.behind, 1)
  // a remote that is gone: as last fetched, no error
  fs.renameSync(far, `${far}-moved`)
  assert.deepEqual((await folderState(dir)).remote, { name: 'origin/main', behind: 1, unfetched: false })
})
