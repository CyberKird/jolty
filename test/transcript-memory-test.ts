// Conversations leave memory when nobody needs them, and never when something would be lost.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { ChatItem } from '../src/shared/types'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-tm-'))
process.env.JOLTY_DATA_DIR = dir
fs.mkdirSync(path.join(dir, 'transcripts'))
import { sameOnDisk, TranscriptCache } from '../src/main/transcript-cache'
import { loadTranscript, saveTranscript } from '../src/main/store'
import { isWhole, keepTranscripts, markWhole, noteOpened } from '../src/renderer/src/transcript-keep'

const tool = (more: object = {}): ChatItem => ({ kind: 'tool', id: 't', name: 'Bash', title: 'ls', status: 'done', command: 'ls', input: { a: 1 }, output: 'x', ...more }) as ChatItem
const later = Date.now() + 1e9

test('a saved idle conversation is dropped and reads the same again', () => {
  const c = new TranscriptCache(() => false)
  const items: ChatItem[] = [{ kind: 'user', id: 'u', text: 'hi' }, tool({ diffs: [{ path: 'a', kind: 'add', diff: '+x' }] })]
  saveTranscript('a', items)
  c.set('a', items)
  assert.equal(c.sweep(Date.now()), 0, 'just used: stays')
  assert.equal(c.sweep(later), 1)
  assert.equal(c.get('a'), undefined)
  assert.deepEqual(JSON.parse(JSON.stringify(loadTranscript('a'))), JSON.parse(JSON.stringify(items)))
})

test('it stays while something works on it, while it has no file, and while the file holds less than the memory', () => {
  const held = new TranscriptCache(() => true)
  saveTranscript('b', [tool()])
  held.set('b', [tool()])
  assert.equal(held.sweep(later), 0)
  const c = new TranscriptCache(() => false)
  c.set('no-file', [tool()])
  saveTranscript('pictures', [tool({ images: ['data:image/png;base64,AA'] })])
  c.set('pictures', [tool({ images: ['data:image/png;base64,AA'] })])
  saveTranscript('long', [tool({ output: 'y'.repeat(3e5) })])
  c.set('long', [tool({ output: 'y'.repeat(3e5) })])
  assert.equal(c.sweep(later), 0)
  assert.equal(c.size, 3)
  // read back from the file, the long one is what the file holds: it can go
  c.set('long', loadTranscript('long'))
  assert.equal(c.sweep(later), 1)
  assert.equal(sameOnDisk([tool()]), true)
})

test('the window keeps the open one, the last ones opened and the running ones', () => {
  const all: Record<string, number> = {}
  for (let i = 0; i < 12; i++) {
    all[`s${i}`] = i
    markWhole(`s${i}`)
    noteOpened(`s${i}`)
  }
  const next = keepTranscripts(all, (id) => id === 's0')
  assert.deepEqual(Object.keys(next), ['s0', 's6', 's7', 's8', 's9', 's10', 's11'])
  assert.equal(isWhole('s1'), false, 'read in full again when opened')
  assert.equal(isWhole('s0'), true)
  assert.equal(keepTranscripts(next, (id) => id === 's0'), next, 'nothing to drop: the same object')
})
