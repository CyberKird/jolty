import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PTT_HOLD_MS, pttStep, type PttEvent, type PttState } from '../src/shared/ptt'
import { SHORTCUTS } from '../src/shared/shortcuts'

const down = (key: string, over: Partial<Extract<PttEvent, { type: 'down' }>> = {}): PttEvent => ({ type: 'down', key, ctrl: false, meta: false, shift: false, repeat: false, ready: true, ...over })
const up = (key = 'Alt'): PttEvent => ({ type: 'up', key })

/** runs the events one after another and returns the effects it asked for and the final state */
function run(events: PttEvent[], from: PttState = 'idle'): { state: PttState; effects: (string | undefined)[] } {
  let state = from
  const effects: (string | undefined)[] = []
  for (const e of events) {
    const r = pttStep(state, e)
    state = r.state
    if (r.effect) effects.push(r.effect)
  }
  return { state, effects }
}

test('Alt alone, held until the timer: records, and the release stops and keeps the words', () => {
  assert.deepEqual(run([down('Alt'), { type: 'timer' }, up()]), { state: 'idle', effects: ['arm', 'start', 'stop'] })
})

test('a quick Alt tap does nothing but disarm the timer', () => {
  assert.deepEqual(run([down('Alt'), up()]), { state: 'idle', effects: ['arm', 'disarm'] })
  // a late timer after the tap is ignored
  assert.deepEqual(run([down('Alt'), up(), { type: 'timer' }]), { state: 'idle', effects: ['arm', 'disarm'] })
})

test('another key with Alt held (Alt+1, Alt+arrows, Alt+Tab) never starts a recording', () => {
  for (const key of ['1', 'ArrowUp', 'Tab', 'Shift', 'Control', 'AltGraph', 'c']) {
    const r = run([down('Alt'), down(key), { type: 'timer' }, up()])
    assert.deepEqual(r, { state: 'idle', effects: ['arm', 'disarm'] }, key)
  }
})

test('another key during the recording cancels it and drops the words; the release then does nothing', () => {
  const r = run([down('Alt'), { type: 'timer' }, down('x'), up()])
  assert.deepEqual(r, { state: 'idle', effects: ['arm', 'start', 'abort'] })
})

test('Esc cancels like any other key and the held Alt stays blocked until released', () => {
  assert.equal(pttStep('rec', down('Escape')).effect, 'abort')
  assert.equal(pttStep('armed', down('Escape')).effect, 'disarm')
  const blocked = pttStep('rec', down('Escape')).state
  assert.equal(blocked, 'blocked')
  assert.equal(pttStep(blocked, down('Alt', { repeat: true })).state, 'blocked')
  assert.equal(pttStep(blocked, { type: 'timer' }).effect, undefined)
  assert.equal(pttStep(blocked, up()).state, 'idle')
})

test('Alt with Ctrl, Shift or Meta already down, a key repeat, or a composer without the focus does not arm', () => {
  for (const over of [{ ctrl: true }, { shift: true }, { meta: true }, { repeat: true }, { ready: false }]) {
    assert.deepEqual(pttStep('idle', down('Alt', over)), { state: 'idle', swallow: false }, JSON.stringify(over))
  }
})

test('key repeats of a held Alt keep the state and arm only once', () => {
  assert.deepEqual(run([down('Alt'), down('Alt', { repeat: true }), down('Alt', { repeat: true }), { type: 'timer' }, down('Alt', { repeat: true }), up()]), {
    state: 'idle',
    effects: ['arm', 'start', 'stop']
  })
})

test('losing the focus mid-hold drops the recording, as the release will never arrive', () => {
  assert.deepEqual(run([down('Alt'), { type: 'timer' }, { type: 'blur' }]), { state: 'idle', effects: ['arm', 'start', 'abort'] })
  assert.deepEqual(run([down('Alt'), { type: 'blur' }]), { state: 'idle', effects: ['arm', 'disarm'] })
  assert.deepEqual(run([{ type: 'blur' }]), { state: 'idle', effects: [] })
})

test('Alt key events that belong to push-to-talk are swallowed (no Windows menu bar); other keys are not', () => {
  assert.equal(pttStep('idle', down('Alt')).swallow, true)
  assert.equal(pttStep('rec', up()).swallow, true)
  assert.equal(pttStep('armed', up()).swallow, true)
  assert.equal(pttStep('blocked', up()).swallow, true)
  assert.equal(pttStep('idle', up()).swallow, false)
  assert.equal(pttStep('idle', down('x')).swallow, undefined)
})

test('a keyup of another key does not release the hold', () => {
  assert.deepEqual(run([down('Alt'), { type: 'timer' }, up('x')]), { state: 'rec', effects: ['arm', 'start'] })
})

test('the hold is long enough for Alt+digit and short enough to feel immediate', () => {
  assert.ok(PTT_HOLD_MS >= 250 && PTT_HOLD_MS <= 500)
})

test('the keys sheet lists the hold and the Esc that stops the answer', () => {
  const hold = SHORTCUTS.find((s) => s.group === 'composer' && s.keys.join() === 'Alt')
  assert.ok(hold)
  assert.ok(SHORTCUTS.some((s) => s.group === 'composer' && s.keys.join() === 'Esc'))
})
