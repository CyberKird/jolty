// A full disk: no save throws into the timer or event that asked for it, the good files stay whole, reads see what waits in
// memory, everything is written once there is room, and the user is told once.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { ChatItem, TurnUsage } from '../src/shared/types'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-disk-'))
process.env.JOLTY_DATA_DIR = data
const store = await import('../src/main/store')
const disk = await import('../src/main/disk')
const { saveTranscriptAsync } = await import('../src/main/transcript-save')
const trash = await import('../src/main/trash')

const enospc = (): NodeJS.ErrnoException => Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })
const real = { write: fs.writeFileSync, append: fs.appendFileSync, copy: fs.copyFileSync, open: fs.promises.open }
/** Like the real thing: the file is opened (and emptied) first, a few bytes fit, then the write fails. */
function fill(): void {
  fs.writeFileSync = ((f: string, text: string) => {
    real.write(f, String(text).slice(0, 3))
    throw enospc()
  }) as typeof fs.writeFileSync
  fs.appendFileSync = ((f: string, text: string) => {
    // not appendFileSync: Node runs that one through fs.writeFileSync, replaced above
    const fd = fs.openSync(f, 'a')
    fs.writeSync(fd, String(text).slice(0, 3))
    fs.closeSync(fd)
    throw enospc()
  }) as typeof fs.appendFileSync
  fs.copyFileSync = ((_a: string, b: string) => {
    real.write(b, '')
    throw enospc()
  }) as typeof fs.copyFileSync
  fs.promises.open = (async (f: string, m: string) => {
    const fh = await real.open(f, m)
    fh.write = (async () => { throw enospc() }) as unknown as typeof fh.write
    return fh
  }) as typeof fs.promises.open
}
function free(): void {
  fs.writeFileSync = real.write
  fs.appendFileSync = real.append
  fs.copyFileSync = real.copy
  fs.promises.open = real.open
}
const read = (name: string): unknown => JSON.parse(fs.readFileSync(path.join(data, name), 'utf8'))
const leftovers = (dir = data): string[] => fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'))
const limit = (used: number) => ({ profileId: 'codex', windows: [{ label: '5 ore', usedPercent: used, resetsAt: Date.now() + 3600_000 }], updatedAt: Date.now() }) as never
const session = (id: string, title: string) => ({ id, title, profileId: 'p', engine: 'claude', cwd: data, permissionMode: 'ask', createdAt: 1, updatedAt: 1 }) as never
const said = (text: string): ChatItem[] => [{ kind: 'user', id: 'u', text }]

const told: boolean[] = []
disk.onDiskProblem((p) => told.push(p.full))

test.after(() => {
  free()
  fs.rmSync(data, { recursive: true, force: true })
})

test('a full disk: saves do not throw, files stay whole, reads are current, one notice, all written when there is room', async () => {
  store.saveLimit(limit(10))
  store.saveSessions([session('a', 'one')])
  store.saveSessions([session('a', 'two')])
  store.saveTranscript('a', said('before'))
  store.appendUsage({ ts: 1, engine: 'claude' } as TurnUsage)
  const usageBefore = fs.readFileSync(path.join(data, 'usage.jsonl'), 'utf8')

  fill()
  assert.doesNotThrow(() => store.saveLimit(limit(42)), 'the crash of 2026-12-19')
  store.saveSessions([session('a', 'three')])
  store.appendUsage({ ts: 2, engine: 'claude' } as TurnUsage)
  store.appendUsage({ ts: 3, engine: 'claude' } as TurnUsage)
  await assert.rejects(saveTranscriptAsync('a', said('during')), /ENOSPC/)
  store.saveTranscript('a', said('during'))

  assert.equal((read('sessions.json') as { title: string }[])[0].title, 'two', 'the good file is whole')
  assert.equal((read('sessions.json.bak') as { title: string }[])[0].title, 'one', 'and so is its copy')
  assert.equal(fs.readFileSync(path.join(data, 'usage.jsonl'), 'utf8'), usageBefore, 'no line cut short')
  assert.deepEqual([...leftovers(), ...leftovers(path.join(data, 'transcripts'))], [], 'nothing left behind takes the little room there is')

  assert.equal(store.loadLimits().codex.windows[0].usedPercent, 42)
  assert.equal(store.loadSessions()[0].title, 'three')
  assert.deepEqual(store.loadTranscript('a'), said('during'))
  assert.deepEqual(store.loadUsage(0).map((u) => u.ts), [1, 2, 3])
  assert.deepEqual(told, [true], 'told once')
  assert.deepEqual(disk.diskProblem(), { full: true })
  disk.retryUnsaved()
  assert.deepEqual(told, [true], 'a try that fails again does not repeat it')

  free()
  disk.retryUnsaved()
  assert.equal((read('sessions.json') as { title: string }[])[0].title, 'three')
  assert.equal((read('sessions.json.bak') as { title: string }[])[0].title, 'two')
  assert.deepEqual(read('transcripts/a.json'), said('during'))
  assert.equal((read('limits.json') as Record<string, { windows: { usedPercent: number }[] }>).codex.windows[0].usedPercent, 42)
  assert.equal(fs.readFileSync(path.join(data, 'usage.jsonl'), 'utf8').trim().split('\n').length, 3)
  assert.equal(disk.diskProblem(), undefined)
})

test('what waited never replaces something newer, or brings back a removed conversation', async () => {
  fill()
  store.saveTranscript('b', said('old'))
  store.saveTranscript('c', said('removed'))
  free()
  await saveTranscriptAsync('b', said('new'))
  store.removeTranscript('c')
  disk.retryUnsaved()
  assert.deepEqual(store.loadTranscript('b'), said('new'))
  assert.ok(!fs.existsSync(store.transcriptFile('c')))
})

test('closing Jolty on a full disk goes on, and a conversation that cannot reach the trash stays', () => {
  const owned = { ...(session('w', 'tree') as object), worktree: { path: 'x', branch: 'b', base: 'm', root: 'r' } } as never
  trash.stash(owned, said('kept'))
  fill()
  assert.throws(() => trash.stash(session('z', 'zed'), said('z')), /ENOSPC/)
  assert.doesNotThrow(() => trash.purge(true))
  free()
  assert.deepEqual(trash.closed().map((c) => c.id), ['w'])
})

test('a file another program holds is written in place; when nothing works the content waits', () => {
  const rename = fs.renameSync
  fs.renameSync = (() => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }) }) as typeof fs.renameSync
  try {
    store.saveModelWatch({} as never)
    assert.deepEqual(read('model-watch.json'), {})
  } finally {
    fs.renameSync = rename
  }
})

test('the net: only a full disk is absorbed', () => {
  assert.equal(disk.absorbDiskFull(enospc()), true)
  assert.equal(disk.absorbDiskFull(new Error('a bug')), false)
  store.saveModelWatch({} as never)
})
