// Things only one session can use at a time: taking, standing in line, giving back, and what must never happen (two holders, two that
// wait for each other, a place lost by asking twice).
// Run with: npm run test:locks
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatLocks, parseLockArgs, ResourceLocks, type Lock } from '../src/main/locks'
import { readResume } from '../src/main/resume'

const make = (accept: (id: string) => boolean = () => true): { l: ResourceLocks; told: string[] } => {
  const told: string[] = []
  const l = new ResourceLocks((id: string, lock: Lock) => {
    told.push(`${id}:${lock.name}`)
    return accept(id)
  }, () => 1000)
  return { l, told }
}

test('one holder, the others in line, first come first served', async () => {
  const { l, told } = make()
  assert.equal(l.take('a', 'Unity', { reason: 'build' }).got, true)
  assert.deepEqual([l.take('b', ' unity '), l.take('c', 'UNITY')].map((r) => !r.got && 'place' in r && r.place), [1, 2])
  assert.deepEqual((({ got, ...r }) => 'place' in r && r.place)(l.take('b', 'Unity')), 1, 'asking twice keeps the place')
  assert.equal(l.release('b', 'nothing'), undefined)
  assert.equal(l.release('a', 'unity'), 'freed')
  assert.deepEqual(told, ['b:unity'])
  assert.equal(l.at('Unity')?.by, 'b')
  assert.equal(l.untold('b').length, 1)
  // it has not heard yet, so the end of its turn does not take it away again
  l.turnEnded('b')
  assert.equal(l.at('Unity')?.by, 'b')
  l.heard('b')
  l.turnEnded('b')
  assert.equal(l.at('Unity')?.by, 'c')
})

test('a call that waits gets it at once and nobody is written to; a wait that ends keeps the place', async () => {
  const { l, told } = make()
  l.take('a', 'x')
  l.take('b', 'x')
  const short = l.wait('b', 'x', 5)
  assert.equal(await short.got, false)
  assert.deepEqual(l.inLine('x'), ['b'])
  const stopped = l.wait('b', 'x', 60_000)
  stopped.stop()
  assert.equal(await stopped.got, false)
  const w = l.wait('b', 'x', 60_000)
  l.release('a', 'x')
  assert.equal(await w.got, true)
  assert.deepEqual(told, [])
  assert.equal(l.untold('b').length, 0)
})

test('keep outlives the turn, a stop does not leave anything behind', async () => {
  const { l } = make()
  l.take('a', 'x', { keep: true })
  l.take('a', 'y')
  l.turnEnded('a')
  assert.deepEqual(l.holds('a').map((h) => h.name), ['x'])
  l.take('b', 'x')
  l.take('c', 'x')
  const w = l.wait('b', 'x', 60_000)
  l.drop('b')
  assert.equal(await w.got, false)
  l.drop('a')
  assert.equal(l.at('x')?.by, 'c')
  l.drop('c')
  assert.deepEqual([l.list(), l.waiting()], [[], []])
})

test('one that cannot be told is passed over', () => {
  const { l, told } = make((id) => id !== 'gone')
  l.take('a', 'x')
  l.take('gone', 'x')
  l.take('c', 'x')
  l.release('a', 'x')
  assert.deepEqual(told, ['gone:x', 'c:x'])
  assert.equal(l.at('x')?.by, 'c')
  l.take('gone', 'x')
  l.heard('c')
  l.release('c', 'x')
  assert.equal(l.at('x'), undefined)
})

test('waiting for each other is refused, also over a third one', () => {
  const { l } = make()
  l.take('a', 'x')
  l.take('b', 'y')
  l.take('c', 'z')
  l.take('a', 'y')
  l.take('b', 'z')
  const r = l.take('c', 'x')
  assert.equal(!r.got && 'loop' in r && r.loop, 'z')
  assert.deepEqual(l.inLine('x'), [])
})

test('only asking does not stand in line; arguments are checked; the list names holder and line', () => {
  const { l } = make()
  l.take('a', 'x', { reason: 'long  build' })
  l.take('b', 'x', { join: false })
  assert.deepEqual(l.waiting(), [])
  l.take('b', 'x')
  assert.equal(formatLocks(l, (id) => id.toUpperCase(), 1000 + 5 * 60_000), '- "x" is held by A for 5 min ("long build"). In line: B')
  assert.throws(() => parseLockArgs({ action: 'grab', name: 'x' }))
  assert.throws(() => parseLockArgs({ action: 'take', name: '  ' }))
  assert.throws(() => parseLockArgs({ action: 'take', name: 'x', keep: 'yes' }))
  assert.deepEqual(parseLockArgs({ action: 'take', name: ' Unity  Editor ' }), { action: 'take', name: 'Unity Editor', reason: '', keep: undefined, wait: true })
})

test('a resume file of an older version has no lines', () => {
  assert.deepEqual(readResume({ v: 1, at: 1 })?.lines, [])
  assert.deepEqual(readResume({ v: 1, at: 1, lines: ['a', 2] })?.lines, ['a'])
})
