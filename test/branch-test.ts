import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChatItem } from '../src/shared/types'
import { cutBefore, cutPoint, dropSummary, msgTime, needsConfirm } from '../src/shared/branch'

const chat: ChatItem[] = [
  { kind: 'user', id: 'u1', text: 'first' },
  { kind: 'assistant', id: 'a1', text: 'answer one' },
  { kind: 'user', id: 'u2', text: 'second' },
  { kind: 'tool', id: 't1', name: 'Edit', title: 'Edit a.ts', status: 'done', diffs: [{ path: 'src/a.ts', diff: '' } as never] },
  { kind: 'tool', id: 't2', name: 'Edit', title: 'Edit a.ts', status: 'done', diffs: [{ path: 'src\\A.ts', diff: '' } as never] },
  { kind: 'tool', id: 't3', name: 'Edit', title: 'Edit b.ts', status: 'error', diffs: [{ path: 'src/b.ts', diff: '' } as never] },
  { kind: 'assistant', id: 'a2', text: 'answer two' },
  { kind: 'user', id: 'u3', text: 'third' },
  { kind: 'assistant', id: 'a3', text: '' }
]

test('cutBefore keeps what came before the message and counts the prompts', () => {
  const c = cutBefore(chat, 'u2')
  assert.deepEqual(c.keep.map((i) => i.id), ['u1', 'a1'])
  assert.equal(c.dropped[0].id, 'u2')
  assert.equal(c.text, 'second')
  assert.equal(c.keepPrompts, 1)
  assert.equal(c.totalPrompts, 3)
  assert.equal(cutBefore(chat, 'u1').keep.length, 0)
})

test('cutBefore refuses a missing item or one that is not a user message', () => {
  assert.throws(() => cutBefore(chat, 'nope'))
  assert.throws(() => cutBefore(chat, 'a1'))
})

test('dropSummary counts messages with text and edited files once, failed edits left out', () => {
  const s = dropSummary(cutBefore(chat, 'u2').dropped)
  assert.equal(s.messages, 3)
  assert.deepEqual(s.files, ['src\\A.ts'])
  assert.equal(needsConfirm(s), true)
  const tail = dropSummary(cutBefore(chat, 'u3').dropped)
  assert.deepEqual(tail, { messages: 1, files: [] })
  assert.equal(needsConfirm(tail), false)
  assert.equal(needsConfirm(tail, 2), true)
  assert.equal(needsConfirm({ messages: 20, files: [] }), true)
})

// Claude Code: one entry per message, a prompt is 0 or 1
const claude = [
  { id: 'm1', prompts: 1 },
  { id: 'm2', prompts: 0 },
  { id: 'm3', prompts: 0 },
  { id: 'm4', prompts: 1 },
  { id: 'm5', prompts: 0 },
  { id: 'm6', prompts: 1 },
  { id: 'm7', prompts: 0 }
]

test('cutPoint ends the engine history right before the prompt', () => {
  assert.equal(cutPoint(claude, 0, 3), '')
  assert.equal(cutPoint(claude, 1, 3), 'm3')
  assert.equal(cutPoint(claude, 2, 3), 'm5')
})

test('cutPoint skips older engine prompts a chat imported without showing them', () => {
  // the engine holds 3 prompts, Jolty shows the last 2: Jolty's first is the engine's second
  assert.equal(cutPoint(claude, 0, 2), 'm3')
  assert.equal(cutPoint(claude, 1, 2), 'm5')
})

test('cutPoint gives up when the counts do not line up or the index is out of range', () => {
  assert.equal(cutPoint(claude, 0, 4), undefined)
  assert.equal(cutPoint(claude, 3, 3), undefined)
  assert.equal(cutPoint(claude, -1, 3), undefined)
  assert.equal(cutPoint([], 0, 1), undefined)
})

test('cutPoint on Codex turns: a prompt sharing a turn with an earlier one cannot be cut apart', () => {
  const turns = [
    { id: 'T1', prompts: 1 },
    { id: 'T2', prompts: 2 },
    { id: 'T3', prompts: 1 }
  ]
  assert.equal(cutPoint(turns, 0, 4), '')
  assert.equal(cutPoint(turns, 1, 4), 'T1')
  assert.equal(cutPoint(turns, 2, 4), undefined)
  assert.equal(cutPoint(turns, 3, 4), 'T2')
})

test('msgTime: just now, minutes, then the clock time, with the day when it is not today', () => {
  const now = new Date(2026, 11, 14, 15, 30).getTime()
  assert.equal(msgTime(now - 20_000, now, 'en'), 'Acum')
  assert.equal(msgTime(now - 5 * 60_000, now, 'en'), '5 min')
  const today = msgTime(now - 2 * 3600_000, now, 'en')
  assert.match(today, /^\d{1,2}:\d{2}/)
  assert.doesNotMatch(today, /,/)
  assert.match(msgTime(now - 3 * 86400_000, now, 'en'), /Dec.*, /)
})
