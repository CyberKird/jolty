import assert from 'node:assert/strict'
import test from 'node:test'
import { autoCompactControl, autoCompactSizes, claudeAutoCompact, cleanAutoCompactWindow, codexAutoCompact } from '../src/shared/autocompact'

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
