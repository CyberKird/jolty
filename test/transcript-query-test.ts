// The reader thread answers exactly what the main process used to: same search hits, same Library, same pictures, in pieces or whole.
// Runs the built worker (npm run test:transcript-query builds both), so the thread itself is what is tested.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import type { ChatItem, SessionMeta } from '../src/shared/types'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-tq-'))
process.env.JOLTY_DATA_DIR = dir
fs.mkdirSync(path.join(dir, 'transcripts'))
import { buildLibrary } from '../src/main/library'
import { loadSessions, loadTranscript, saveSessions, saveTranscript } from '../src/main/store'
import { library } from '../src/main/transcript-index'
import { forgetTranscript, libraryImage, listLibrary, savedTurns, searchConversations } from '../src/main/transcript-query'
import { readFrom } from '../src/main/transcript-read'

const px = (c: string): string => `data:image/png;base64,${c.repeat(400)}`
const metas: SessionMeta[] = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, title: `Chat ${i}`, cwd: 'C:\\w', profileId: 'p', engine: 'claude', permissionMode: 'ask', createdAt: i, updatedAt: 1000 - i }))
for (const [i, m] of metas.entries()) {
  if (i === 7) continue // imported, never opened: no file
  const items = [
    { kind: 'user', id: 'u', text: `Întrebare ${i} despre pădure, see https://ex.com/${i % 9}.`, images: i % 3 ? undefined : [{ name: `a${i}.png`, dataUrl: px('A') }, { name: `b${i}.png`, dataUrl: px('B') }], files: i % 4 ? undefined : [{ name: `f${i}.pdf`, mime: 'application/pdf' }] },
    { kind: 'tool', id: 't', name: 'Bash', title: 'ls', status: 'done', output: 'secret-tool-word https://tool.example/x' },
    { kind: 'assistant', id: 'a', text: `Răspuns ${i}, (https://docs.example.org/x?y=${i}) and https://ex.com/${i % 9} ${i === 12 ? 'needle' : ''}` }
  ] as ChatItem[]
  saveTranscript(m.id, items)
}
const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v))

test('the thread is what answers here', () => assert.ok(fs.existsSync(path.join(__dirname, 'transcript-worker.js'))))

test('search: words, diacritics, tool output left out, a chat without a file found by its title', async () => {
  const hits = await searchConversations(metas, 'needle', 8)
  assert.deepEqual(hits.map((h) => h.meta.id), ['s12'])
  assert.equal(hits[0].meta, metas[12], 'the caller gets its own record back, whole')
  assert.match(hits[0].snippets[0], /needle/)
  assert.equal((await searchConversations(metas, 'padure', 20)).length, 20)
  assert.equal((await searchConversations(metas, 'secret-tool-word', 8)).length, 0)
  const byTitle = await searchConversations([metas[7]], 'Chat', 8)
  assert.equal(byTitle[0].indexed, false)
  assert.equal((await savedTurns('s3'))!.length, 2)
  assert.equal(await savedTurns('s7'), undefined)
})

test('Library: the same lists as reading every conversation whole, also when it comes in pieces', async () => {
  const want = plain(buildLibrary(metas, (id) => loadTranscript(id)))
  let got = await listLibrary(metas, 0)
  let asks = 1
  assert.equal(got.more, true)
  while (got.more) {
    const next = await listLibrary(metas, 0)
    assert.deepEqual(next.images.slice(0, got.images.length), got.images, 'older ones are added at the end, nothing moves')
    got = next
    asks++
  }
  assert.ok(asks > 1 && asks <= metas.length + 1)
  assert.deepEqual(plain(got), want)
  readFrom(path.join(dir, 'transcripts'))
  assert.deepEqual(plain(library(metas)), want)
})

test('pictures one at a time; a changed, removed or unknown one', async () => {
  assert.equal(await libraryImage('s3', 'u', 1), px('B'))
  assert.equal(await libraryImage('s3', 'u', 5), undefined)
  assert.equal(await libraryImage('../profiles', 'u', 0), undefined)
  saveTranscript('s3', [{ kind: 'user', id: 'u', text: 'now a needle', images: [{ name: 'c.png', dataUrl: px('CC') }] }] as ChatItem[])
  assert.equal(await libraryImage('s3', 'u', 0), px('CC'))
  assert.deepEqual((await searchConversations(metas, 'needle', 8)).map((h) => h.meta.id).sort(), ['s12', 's3'])
  fs.rmSync(path.join(dir, 'transcripts', 's12.json'))
  forgetTranscript('s12')
  assert.deepEqual((await searchConversations(metas, 'needle', 8)).map((h) => h.meta.id), ['s3'])
})

test('sessions.json: what a caller changes in its copy stays its own; a save and an outside write are both seen', () => {
  saveSessions([{ ...metas[0], mcpOff: ['a'], worktree: { path: 'p', branch: 'b', base: 'c', root: 'r' } }, metas[1]])
  const mine = loadSessions()
  mine[0].title = 'changed'
  mine[0].mcpOff!.push('b')
  mine[0].worktree!.branch = 'x'
  mine.pop()
  assert.deepEqual([loadSessions()[0].title, loadSessions()[0].mcpOff, loadSessions()[0].worktree!.branch, loadSessions().length], ['Chat 0', ['a'], 'b', 2])
  saveSessions(mine)
  assert.deepEqual([loadSessions()[0].title, loadSessions().length], ['changed', 1])
  fs.writeFileSync(path.join(dir, 'sessions.json'), JSON.stringify([metas[4], metas[5], metas[6]]))
  assert.equal(loadSessions().length, 3)
  fs.rmSync(path.join(dir, 'sessions.json'))
  assert.deepEqual(loadSessions(), [])
})

after(() => fs.rmSync(dir, { recursive: true, force: true }))
