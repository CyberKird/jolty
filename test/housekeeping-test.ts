// The automatic cleanup on a made-up PC: what is on the never list survives whatever its age, name or place, links are never followed, and
// what is open stays. Nothing outside the test's own folder is read or written.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import type { ChatItem } from '../src/shared/types'

const pc = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-care-')))
const data = path.join(pc, 'data')
const temp = path.join(pc, 'temp')
const home = path.join(pc, 'home')
const updates = path.join(pc, 'local', 'jolty-updater')
process.env.JOLTY_DATA_DIR = data
import { clean, keyOf, plan, press, pressDir, report, type CareRoots } from '../src/main/housekeeping-core'
import { clean as cleanNow, log, squeeze, start, swap } from '../src/main/housekeeping'
import { loadTranscript } from '../src/main/store'

const roots: CareRoots = { data, temp, home, updates, version: '0.42.0' }
const DAY = 86_400_000
/** the clock runs ahead instead of making files old: a new file is new by three dates, and one of them cannot be set */
const later = Date.now() + 400 * DAY
const put = (p: string, text = 'x'): string => (fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, text), p)
const git = (cwd: string, ...a: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
const chat = (n: number): string => JSON.stringify([{ kind: 'user', id: 'u', text: `question ${n}` }, ...Array.from({ length: 60 }, (_, i) => ({ kind: 'tool', id: `t${i}`, name: 'Bash', title: 'ls', status: 'done', output: `line ${i} of the output, ăâîșț\n`.repeat(80) }))] as ChatItem[])
/** every file under `dir` with its content; links as links */
function snapshot(dir: string, out: Record<string, string> = {}): Record<string, string> {
  for (const n of fs.readdirSync(dir)) {
    const at = path.join(dir, n)
    const st = fs.lstatSync(at)
    if (st.isSymbolicLink()) out[path.relative(pc, at)] = 'link'
    else if (st.isDirectory()) snapshot(at, out)
    else out[path.relative(pc, at)] = fs.readFileSync(at, 'base64')
  }
  return out
}

// ---- the never list, with names made to look like leftovers
for (const f of [
  'data/settings.json', 'data/settings.json.bak', 'data/sessions.json', 'data/sessions.json.bak', 'data/sessions.json.bak-20261028', 'data/profiles.json', 'data/secrets.json', 'data/schedules.json',
  'data/sessions.json.damaged-2026-01-01', 'data/usage.jsonl', 'data/logs/jolty.log', 'data/ledgers/a.md', 'data/references/a.md', 'data/trash/a.json',
  'data/profiles/p1/claude/projects/x/a.jsonl', 'data/profiles/p1/claude/.credentials.json', 'data/profiles/p1/claude/projects/x/a.json.99999999.tmp', 'data/profiles/p1/codex/sessions/r.jsonl',
  'data/models/ggml.bin', 'data/skill-backups/claude-x-1/SKILL.md', 'data/checkpoints/a/objects/1', 'data/worktrees/w/file.ts', 'data/Partitions/claude-web-p1/Cookies',
  'data/worktrees/jolty-skill-AbCd12/file.ts', 'data/transcripts/notes.txt', 'data/transcripts/a.json.tmp',
  'home/.claude/projects/p/a.jsonl', 'home/.claude/memory-hub/MEMORY.md', 'home/.claude/memory-hub/.obsidian/app.json', 'home/.claude/skills/s/SKILL.md', 'home/.claude/jolty-skill-AbCd12/x', 'home/.codex/sessions/a.jsonl', 'home/.local/share/opencode/a.db',
  'local/jolty-updater/installer.exe', 'local/jolty-updater/current.blockmap',
  'temp/jolty-images/pasted.png', 'temp/jolty-attachments/plan.pdf', 'temp/jolty-project/src/a.ts', 'temp/jolty-game-AbC123/main.gd', 'temp/jolty-skillful/a', 'temp/jolty-skill-notes/a', 'temp/jolty-skill-toolong1/a', 'temp/my-jolty-skill-AbCd12/a',
  'temp/other-app/cache.bin', 'temp/jolty.txt', 'temp/jolty-voice-memo.wav', 'temp/jolty-setup.exe'
]) put(path.join(pc, f), `keep ${f}`)
for (let i = 0; i < 3; i++) put(path.join(data, 'transcripts', `c${i}.json`), chat(i))
const project = put(path.join(pc, 'project', 'src', 'work.ts'), 'the user wrote this')

// ---- leftovers
const gone = (rel: string, text?: string): string => put(path.join(temp, rel), text)
gone('jolty-gemini-aB3dE6/file-1.png', 'copy')
gone('jolty-opencode-zZ9yX8/pkg/opencode.exe', 'download')
gone('jolty-voice-4242-1700000000000.wav')
gone('jolty-Git.Git.exe')
gone('jolty-gemini-oLd111.jolty-removing/half')

test('the dry run lists the leftovers and nothing else; it changes nothing', () => {
  const before = snapshot(pc)
  const list = plan(roots, later)
  assert.deepEqual(list.map((i) => path.relative(temp, i.path)).sort(), ['jolty-Git.Git.exe', 'jolty-gemini-aB3dE6', 'jolty-gemini-oLd111.jolty-removing', 'jolty-opencode-zZ9yX8', 'jolty-voice-4242-1700000000000.wav'])
  assert.equal(list.find((i) => i.path.endsWith('aB3dE6'))!.bytes, 4)
  assert.deepEqual(plan(roots), [], 'all of it is from today')
  report(roots)
  assert.deepEqual(snapshot(pc), before)
})

test('links: a leftover that is a link, holds a link, or sits behind one never leads outside', () => {
  const kind = process.platform === 'win32' ? 'junction' : 'dir'
  fs.symlinkSync(path.join(pc, 'project'), path.join(temp, 'jolty-gemini-LiNk01'), kind)
  fs.symlinkSync(path.join(pc, 'project'), path.join(gone('jolty-gemini-LiNk02/file-1.png'), '..', 'proj'), kind)
  fs.symlinkSync(data, path.join(temp, 'jolty-gemini-LiNk02', 'data'), kind)
  const list = plan(roots, later).map((i) => path.basename(i.path))
  assert.ok(!list.includes('jolty-gemini-LiNk01'))
  assert.ok(list.includes('jolty-gemini-LiNk02'))
})

test('a repository with work in it stays; a clean clone goes', () => {
  const remote = path.join(pc, 'remote')
  put(path.join(remote, 'SKILL.md'), 'skill')
  git(remote, 'init', '-q', '-b', 'main')
  git(remote, 'add', '-A')
  git(remote, 'commit', '-qm', 'one')
  const clone = (n: string): string => {
    fs.mkdirSync(path.join(temp, n))
    git(path.join(temp, n), 'clone', '-q', remote, 'repo')
    return path.join(temp, n, 'repo')
  }
  clone('jolty-skill-Clean1')
  put(path.join(clone('jolty-skill-Dirty1'), 'new.ts'), 'not committed')
  const ahead = clone('jolty-skill-Ahead1')
  put(path.join(ahead, 'new.ts'), 'committed, not pushed')
  git(ahead, 'add', '-A')
  git(ahead, 'commit', '-qm', 'mine')
  const stash = clone('jolty-skill-Stash1')
  put(path.join(stash, 'SKILL.md'), 'changed')
  git(stash, 'stash')
  put(path.join(temp, 'jolty-skill-Brokn1', 'repo', '.git', 'HEAD'), 'not a repository git can read')
  const list = plan(roots, later).map((i) => path.basename(i.path)).filter((n) => n.startsWith('jolty-skill'))
  assert.deepEqual(list, ['jolty-skill-Clean1'])
})

test('an interrupted save goes only when the real file was written after it', () => {
  const t = path.join(data, 'transcripts')
  const at = (p: string, s: number): void => fs.utimesSync(p, s, s)
  at(put(path.join(t, 'c0.json.99999991.async.tmp'), 'half'), 1000)
  put(path.join(t, 'c1.json.99999991.tmp'), 'newer than the file')
  at(path.join(t, 'c1.json'), 1000)
  at(put(path.join(t, 'lost.json.99999991.tmp'), 'the only copy'), 1000)
  at(put(path.join(t, `c2.json.${process.pid}.tmp`), 'being written by this process'), 1000)
  assert.deepEqual(plan(roots, later).filter((i) => i.kind === 'unfinished').map((i) => path.basename(i.path)), ['c0.json.99999991.async.tmp'])
})

test('the installer of the version that runs, not the one that waits', () => {
  const exe = put(path.join(updates, 'pending', 'Jolty-Setup-0.42.0.exe'), 'setup')
  put(path.join(updates, 'pending', 'update-info.json'), JSON.stringify({ fileName: 'Jolty-Setup-0.42.0.exe' }))
  const waits = (v: string): boolean => !plan({ ...roots, version: v }).some((i) => i.path === exe)
  assert.deepEqual([waits('0.41.0'), waits('0.42.0')], [true, false])
  assert.equal(plan({ ...roots, updates: undefined }).length, 0, 'an update under way: the folder is not looked at')
})

test('cleaning: what is open or was not on the shown list stays, everything else on the never list is byte for byte the same', async () => {
  const held = gone('jolty-opencode-HeLd01/bin/tool.js', 'setInterval(() => 0, 1000)')
  const child = spawn(process.execPath, [held], { cwd: path.dirname(held), stdio: 'ignore' })
  await new Promise((r) => setTimeout(r, 500))
  const before = snapshot(pc)
  const one = path.join(temp, 'jolty-Git.Git.exe')
  assert.deepEqual(clean(roots, [one, project, path.join(data, 'settings.json')], later).map((i) => i.path), [one], 'only what a plan made now lists, whatever is asked')
  const listed = new Set(plan(roots, later).map((i) => i.path))
  const removed = clean(roots, undefined, later)
  if (process.platform === 'win32') assert.ok(fs.existsSync(held), 'a running program inside: the folder stays whole')
  child.kill()
  assert.ok(removed.every((i) => listed.has(i.path)))
  assert.ok(removed.length >= 7)
  const now = snapshot(pc)
  const allowed = (rel: string): boolean => [...listed, one].some((p) => path.join(pc, rel) === p || path.join(pc, rel).startsWith(p + path.sep)) || rel.endsWith('update-info.json')
  for (const [rel, text] of Object.entries(before)) if (!allowed(rel)) assert.equal(now[rel], text, rel)
  for (const rel of Object.keys(now)) assert.equal(now[rel], before[rel], rel)
  assert.equal(fs.readFileSync(project, 'utf8'), 'the user wrote this')
  assert.ok(fs.existsSync(path.join(temp, 'jolty-gemini-LiNk01')))
  assert.ok(!fs.existsSync(path.join(temp, 'jolty-gemini-LiNk02')))
  assert.ok(fs.existsSync(path.join(updates, 'installer.exe')))
})

test('old conversations stored smaller: the same bytes, date and size; one that changed meanwhile is left alone', { skip: process.platform !== 'win32' }, () => {
  const t = path.join(data, 'transcripts')
  const stat = (n: string): fs.Stats => fs.statSync(path.join(t, n))
  for (const n of ['c0.json', 'c1.json', 'c2.json']) fs.utimesSync(path.join(t, n), 1700000000.123, 1700000000.123)
  const was = ['c0.json', 'c1.json', 'c2.json'].map((n) => [fs.readFileSync(path.join(t, n), 'utf8'), keyOf(stat(n))])
  assert.deepEqual(press(roots, {}, 1700000000_000 + 10 * DAY), [], 'written this month')
  const done = press(roots, { 'c2.json': was[2][1] })
  assert.deepEqual(done.map((d) => d.name).sort(), ['c0.json', 'c1.json'])
  assert.ok(done.every((d) => d.saved > 0.3 * was[0][0].length), JSON.stringify(done))
  assert.equal(keyOf(stat('c0.json')), was[0][1], 'nothing changed in place yet')
  fs.writeFileSync(path.join(t, 'c1.json'), chat(99))
  const r = swap(done)
  assert.equal(r.files, 1)
  assert.equal(fs.readFileSync(path.join(t, 'c0.json'), 'utf8'), was[0][0])
  assert.equal(keyOf(stat('c0.json')), was[0][1])
  assert.ok(stat('c0.json').blocks * 512 < 0.7 * stat('c0.json').size, 'smaller on the disk')
  assert.equal(fs.readFileSync(path.join(t, 'c1.json'), 'utf8'), chat(99))
  assert.equal(loadTranscript('c0').length, 61)
  assert.deepEqual(press(roots, r.pressed).map((d) => d.name), ['c2.json'], 'not done twice')
  // the next save replaces the file like any other
  fs.writeFileSync(path.join(t, 'c0.json'), chat(5))
  assert.equal(fs.readFileSync(path.join(t, 'c0.json'), 'utf8'), chat(5))
  assert.ok(fs.existsSync(pressDir(data)))
})

test('the app: a click during the automatic run gets its own answer, and nothing is swapped before the copies are on the disk', { skip: process.platform !== 'win32' }, async () => {
  const t = path.join(data, 'transcripts')
  process.env.JOLTY_TEST = '1'
  process.env.JOLTY_CARE_PC = path.join(pc, 'app-pc')
  fs.mkdirSync(path.join(process.env.JOLTY_CARE_PC, 'temp'), { recursive: true })
  start('0.42.0', () => false, false)
  put(path.join(t, 'old.json'), chat(7))
  fs.utimesSync(path.join(t, 'old.json'), 1700000000, 1700000000)
  const blocks = (): number => fs.statSync(path.join(t, 'old.json')).blocks
  const was = blocks()
  const auto = cleanNow(false).then(() => squeeze(1500))
  const asked = await cleanNow(true, [])
  assert.equal(asked.asked, true)
  await new Promise((r) => setTimeout(r, 700))
  assert.equal(blocks(), was, 'the copy waits beside the original')
  await auto
  assert.ok(blocks() < was)
  assert.equal(fs.readFileSync(path.join(t, 'old.json'), 'utf8'), chat(7))
  assert.ok(!fs.existsSync(pressDir(data)))
  assert.ok(log().runs[0].squeezed!.files >= 1 && log().freedTotal > 0)
  const again = log().runs.length
  await squeeze(0)
  assert.equal(log().runs.length, again, 'nothing left to do')
})

after(() => fs.rmSync(pc, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
