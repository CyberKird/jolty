import assert from 'node:assert/strict'
import test from 'node:test'
import { autoCompactControl, autoCompactFor, autoCompactFrom, autoCompactSizes, claudeAutoCompact, cleanAutoCompactWindow, cleanOwnWindow, codexAutoCompact } from '../src/shared/autocompact'

test('nothing chosen: nothing is passed on, so the recommended value and the user\'s own files count', () => {
  assert.deepEqual(claudeAutoCompact({}), {})
  assert.deepEqual(codexAutoCompact({}), {})
})

test('what was chosen reaches the engine under its own key', () => {
  assert.deepEqual(claudeAutoCompact({ autoCompact: false, autoCompactWindow: 200_000 }), { autoCompactEnabled: false, autoCompactWindow: 200_000 })
  assert.deepEqual(codexAutoCompact({ autoCompact: false, autoCompactWindow: 200_000 }), { model_auto_compact_token_limit: 200_000 })
})

test('a size the engines would refuse is no size', () => {
  for (const v of [99_999, 0, -1, NaN, Infinity, '200000', null, undefined]) assert.equal(cleanAutoCompactWindow(v), undefined)
  assert.equal(cleanAutoCompactWindow(5e6), 1_000_000)
})

test('sizes past the model\'s window are not offered, the chosen one always is', () => {
  assert.deepEqual(autoCompactSizes(1_000_000), [100_000, 200_000, 500_000, 1_000_000])
  assert.deepEqual(autoCompactSizes(200_000), [100_000, 200_000])
  assert.deepEqual(autoCompactSizes(200_000, 500_000), [100_000, 200_000, 500_000])
  assert.equal(autoCompactSizes(undefined).length, 4)
})

test('which engine lets itself be told', () => {
  assert.deepEqual((['claude', 'codex', 'opencode', 'hermes', 'gemini'] as const).map(autoCompactControl), ['all', 'size', 'none', 'none', 'none'])
})

test('a threshold of its own: the chat goes first, then the one of started sessions, then the general one', () => {
  const s = { autoCompact: true, autoCompactWindow: 500_000, childAutoCompactWindow: 200_000 }
  const at = (chat: Parameters<typeof autoCompactFor>[1], set: Parameters<typeof autoCompactFor>[0] = s): unknown => [autoCompactFrom(set, chat), autoCompactFor(set, chat).autoCompactWindow]
  assert.deepEqual(at({}), ['general', 500_000])
  assert.deepEqual(at({ parentId: 'lead' }), ['started', 200_000])
  assert.deepEqual(at({ parentId: 'lead', autoCompactWindow: 100_000 }), ['chat', 100_000])
  assert.deepEqual(at({ autoCompactWindow: 'auto' }), ['chat', undefined], 'recommended for this chat, whatever the general one is')
  assert.deepEqual(at({ parentId: 'lead' }, { autoCompactWindow: 500_000, childAutoCompactWindow: 'auto' }), ['started', undefined])
  assert.deepEqual(at({ parentId: 'lead' }, { autoCompactWindow: 500_000 }), ['general', 500_000], 'nothing chosen for started sessions: as before')
  assert.equal(autoCompactFor({ autoCompact: false }, { autoCompactWindow: 100_000 }).autoCompact, false, 'off stays off: only the threshold is per chat')
  assert.deepEqual([5, 'big', null, 'auto', 150_000].map(cleanOwnWindow), [undefined, undefined, undefined, 'auto', 150_000])
})
