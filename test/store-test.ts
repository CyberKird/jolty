import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { ChatItem } from '../src/shared/types'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-store-'))
process.env.JOLTY_DATA_DIR = data
// imported after the env var is set
const store = await import('../src/main/store')

const big = 'x'.repeat(500_000)
const tool = (id: string): ChatItem => ({
  kind: 'tool', id, name: 'Read', title: 'Read', status: 'done',
  output: big, command: big, input: { content: big, n: 1 }, images: ['data:image/png;base64,' + big],
  diffs: [{ path: 'a', kind: 'update', diff: big }]
})
const user: ChatItem = { kind: 'user', id: 'u', text: 'hi', images: [{ name: 'p.png', dataUrl: 'data:image/png;base64,AAAA' }] }

test('tool results are clipped, tool images dropped, user images kept', () => {
  const [u, t] = store.slimTranscript([user, tool('t')])
  assert.deepEqual(u, user)
  assert.equal(t.kind, 'tool')
  if (t.kind !== 'tool') return
  assert.ok(t.output!.length < 21000 && t.output!.includes('characters omitted'))
  assert.ok(t.command!.length < 21000)
  assert.ok(JSON.stringify(t.input).length < 21000 && (t.input as { n: number }).n === 1)
  assert.ok(t.diffs![0].diff.length < 21000)
  assert.equal(t.images, undefined)
  assert.match(t.output!, /\[480000 characters omitted\]/)
  assert.deepEqual(store.slimTranscript(store.slimTranscript([user, tool('t')])), store.slimTranscript([user, tool('t')]), 'clipping twice is clipping once')
})

test('saved transcripts are compact and small texts untouched', () => {
  store.saveTranscript('a', [user, tool('t'), { kind: 'assistant', id: 'x', text: 'short' }])
  const raw = fs.readFileSync(path.join(data, 'transcripts', 'a.json'), 'utf8')
  assert.ok(raw.length < 100_000)
  assert.ok(!raw.includes('\n'))
  assert.equal(store.loadTranscript('a')[2].kind, 'assistant')
})

test('old oversized transcripts shrink, small ones are left alone', async () => {
  const dir = path.join(data, 'transcripts')
  fs.writeFileSync(path.join(dir, 'old.json'), JSON.stringify([tool('1'), tool('2'), tool('3')], null, 2))
  fs.writeFileSync(path.join(dir, 'tiny.json'), '[ ]')
  store.saveTranscript('fine', Array.from({ length: 80 }, (_, i) => tool(String(i))))
  assert.ok(fs.statSync(path.join(dir, 'fine.json')).size > 1024 * 1024)
  const before = fs.statSync(path.join(dir, 'fine.json')).mtimeMs
  fs.writeFileSync(path.join(dir, 'cut.json'), 'x'.repeat(2 * 1024 * 1024))
  const { fat, readFrom } = await import('../src/main/transcript-read')
  readFrom(dir)
  const isFat = async (id: string): Promise<boolean> => fat(id)
  await store.shrinkTranscripts(isFat)
  assert.equal(fs.statSync(path.join(dir, 'fine.json')).mtimeMs, before, 'a file saved by this version is not written again')
  assert.equal(store.loadSettings().transcriptsSlim, undefined, 'one file could not be read: the next start looks again')
  assert.equal(fs.statSync(path.join(dir, 'cut.json')).size, 2 * 1024 * 1024)
  fs.rmSync(path.join(dir, 'cut.json'))
  await store.shrinkTranscripts(isFat)
  assert.equal(store.loadSettings().transcriptsSlim, true)
  await store.shrinkTranscripts(() => assert.fail('done once'))
  assert.ok(fs.statSync(path.join(dir, 'old.json')).size < 300_000)
  assert.equal(fs.readFileSync(path.join(dir, 'tiny.json'), 'utf8'), '[ ]')
})

test.after(() => fs.rmSync(data, { recursive: true, force: true }))

test('profile colors never repeat, order follows the saved ids', () => {
  const colors = Array.from({ length: 30 }).reduce<{ color: string }[]>((acc) => [...acc, { color: store.freeColor(acc) }], [])
  assert.equal(new Set(colors.map((c) => c.color)).size, 30)
  const p = (id: string, color?: string) => ({ id, name: id, engine: 'claude' as const, auth: 'apiKey' as const, color })
  store.saveProfiles([p('a', '#d97757'), p('b', '#10a37f'), p('c', '#D97757'), p('d')])
  store.fixProfileColors()
  const fixed = store.loadProfiles()
  assert.equal(fixed[0].color, '#d97757')
  assert.equal(new Set(fixed.map((x) => x.color?.toLowerCase())).size, 4)
  assert.deepEqual(store.reorderProfiles(['c', 'zzz', 'a']).map((x) => x.id), ['c', 'a', 'b', 'd'])
  assert.deepEqual(store.loadProfiles().map((x) => x.id), ['c', 'a', 'b', 'd'])
  assert.throws(() => store.reorderProfiles('a'))
})

test('Codex usage: cached tokens are counted once, old lines corrected, Claude untouched', () => {
  const base = { profileId: 'p', model: 'm', outputTokens: 1, cacheWriteTokens: 0, ts: Date.now() }
  store.appendUsage({ ...base, engine: 'codex', inputTokens: 1000, cacheReadTokens: 900 })
  store.appendUsage({ ...base, engine: 'codex', inputTokens: 100, cacheReadTokens: 900, netInput: true })
  store.appendUsage({ ...base, engine: 'claude', inputTokens: 100, cacheReadTokens: 900 })
  const [oldCodex, newCodex, claude] = store.loadUsage(0).slice(-3)
  assert.equal(oldCodex.inputTokens, 100)
  assert.equal(newCodex.inputTokens, 100)
  assert.equal(claude.inputTokens, 100)
})

test('a limit window that has reset stays as 0% under a live event, so the 5 h row never gives way to a bucket', () => {
  const now = Date.now()
  const hour = 3600_000
  store.saveLimit({ profileId: 'lim', updatedAt: now, complete: true, windows: [
    { label: '5 ore', usedPercent: 99, resetsAt: now - hour },
    { label: '7 zile', usedPercent: 65, resetsAt: now + 24 * hour },
    { label: 'Fable', extra: true, scope: 'Fable', usedPercent: 0, resetsAt: now - hour }
  ] })
  // the 5 h window has passed: a live event brings only the 7 day window
  const live = store.saveLimit({ profileId: 'lim', updatedAt: now, windows: [{ label: '7 zile', usedPercent: 66, resetsAt: now + 24 * hour }] })
  assert.deepEqual(live.windows.map((w) => [w.label, w.usedPercent]), [['5 ore', 0], ['7 zile', 66]])
  assert.equal(live.windows[0].resetsAt, undefined)
  // a new reading of the 5 h window replaces the idle 0%
  const next = store.saveLimit({ profileId: 'lim', updatedAt: now, windows: [{ label: '5 ore', usedPercent: 3, resetsAt: now + 5 * hour }] })
  assert.deepEqual(next.windows.map((w) => [w.label, w.usedPercent]), [['5 ore', 3], ['7 zile', 66]])
})

test('a damaged chat list is moved aside and the last good copy comes back, never an empty list', () => {
  const meta = (id: string) => ({ id, title: id, profileId: 'p', cwd: data, createdAt: 1, updatedAt: 1 }) as never
  store.saveSessions([meta('one')])
  store.saveSessions([meta('one'), meta('two')])
  // a crash cut the file short
  fs.writeFileSync(path.join(data, 'sessions.json'), '[{"id":"one","tit')
  const back = store.loadSessions()
  assert.deepEqual(back.map((s) => s.id), ['one'])
  assert.ok(fs.readdirSync(data).some((f) => f.startsWith('sessions.json.damaged-')), 'the damaged file is kept')
  assert.deepEqual(store.damagedFiles(), [{ name: 'sessions.json', restored: true }])
  assert.deepEqual(store.damagedFiles(), [], 'told once')
})

test('a damaged file without a good copy is kept aside and reported as lost', () => {
  fs.writeFileSync(path.join(data, 'schedules.json'), '{not json')
  assert.deepEqual(store.loadSchedules(), [])
  assert.ok(fs.readdirSync(data).some((f) => f.startsWith('schedules.json.damaged-')))
  assert.deepEqual(store.damagedFiles(), [{ name: 'schedules.json', restored: false }])
})
