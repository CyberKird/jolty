// The rules of the compaction indicator: a pill while it runs, the result for a few seconds, never a stuck pill.
import assert from 'node:assert/strict'
import test from 'node:test'
import { compactView, reduceCompaction, RESULT_MS, settleCompaction } from '../src/shared/compaction'

test('start shows the working pill, the end shows the result and keeps the size the start knew', () => {
  const started = reduceCompaction(undefined, { active: true, before: 180000 }, 1000)
  assert.equal(compactView(started, 1000), 'working')
  const ended = reduceCompaction(started, { active: false, after: 40000 }, 5000)
  assert.deepEqual([ended.before, ended.after], [180000, 40000])
  assert.equal(compactView(ended, 5000 + RESULT_MS - 1), 'done')
  assert.equal(compactView(ended, 5000 + RESULT_MS), undefined, 'the result goes away by itself')
})

test('a failed compaction says so', () => {
  const s = reduceCompaction(reduceCompaction(undefined, { active: true }, 0), { active: false, failed: true }, 10)
  assert.equal(compactView(s, 11), 'failed')
})

test('a turn that ends while the pill is up clears it; a finished result is left alone', () => {
  const running = reduceCompaction(undefined, { active: true }, 0)
  const settled = settleCompaction(running, 50)!
  assert.equal(settled.active, false)
  assert.equal(compactView(settled, 60), 'failed')
  const done = reduceCompaction(running, { active: false, before: 9, after: 3 }, 20)
  assert.equal(settleCompaction(done, 90), done)
  assert.equal(settleCompaction(undefined), undefined)
})

test('the clock runs from the first sign of it and the end says how long it took', () => {
  let s = reduceCompaction(undefined, { active: true, before: 180000 }, 1000)
  s = reduceCompaction(s, { active: true, chars: 25000 }, 31000)
  assert.deepEqual([s.since, s.before, s.chars], [1000, 180000, 25000], 'news of the same compaction keeps its start and size')
  // Claude Code tells the end in two parts: that it worked, then the sizes
  s = reduceCompaction(s, { active: false }, 61000)
  s = reduceCompaction(s, { active: false, before: 181000, after: 12000 }, 61100)
  assert.deepEqual([s.before, s.after, s.took], [181000, 12000, 60000])
})

test('the end told the other way round keeps the sizes', () => {
  let s = reduceCompaction(undefined, { active: true }, 0)
  s = reduceCompaction(s, { active: false, before: 9, after: 3 }, 10)
  s = reduceCompaction(s, { active: false }, 20)
  assert.deepEqual([s.before, s.after], [9, 3])
})

test('a second compaction starts from nothing: no size, clock or text of the one before', () => {
  let s = reduceCompaction(undefined, { active: true, before: 180000, chars: 9 }, 0)
  s = reduceCompaction(s, { active: false, after: 9000 }, 100)
  s = reduceCompaction(s, { active: true }, 900000)
  assert.deepEqual([s.since, s.before, s.after, s.chars], [900000, undefined, undefined, undefined])
})

test('a phone that connects in the middle counts from the real start', () => {
  assert.equal(reduceCompaction(undefined, { active: true, ageMs: 40000 }, 100000).since, 60000)
})

test('stopped by the user is not a failure', () => {
  const s = reduceCompaction(reduceCompaction(undefined, { active: true }, 0), { active: false, stopped: true }, 10)
  assert.equal(compactView(s, 11), 'stopped')
  assert.equal(settleCompaction(s, 12), s, 'the end of the turn does not turn it into one')
})

test('nothing is drawn for a conversation that never compacted', () => {
  assert.equal(compactView(undefined), undefined)
})
