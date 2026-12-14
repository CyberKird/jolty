import assert from 'node:assert/strict'
import { test } from 'node:test'
import './activity-test'
import { turnFooter, turnFooterIndex, workElapsed, workParts, workStatus } from '../src/shared/work-status'

const k = (n: number): string => (n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n))

test('the elapsed time reads in seconds, minutes and hours, and never goes negative', () => {
  assert.equal(workElapsed(0), '0 s')
  assert.equal(workElapsed(30_400), '30 s')
  assert.equal(workElapsed(59_999), '59 s')
  assert.equal(workElapsed(125_000), '2 min 05 s')
  assert.equal(workElapsed(3_780_000), '1 h 03 min')
  assert.equal(workElapsed(-5000), '0 s')
})

test('the line shows the output tokens only when the engine reported a real number', () => {
  assert.equal(workStatus(30_000, 2700, k), 'Lucrez · 30 s · ↓2.7k tokeni')
  assert.equal(workStatus(30_000, undefined, k), 'Lucrez · 30 s')
  assert.equal(workStatus(30_000, 0, k), 'Lucrez · 30 s')
})

test('the task strip takes the time and the tokens apart, the same words as the line', () => {
  assert.deepEqual(workParts(30_000, 2700, k), { time: '30 s', tokens: '↓2.7k tokeni' })
  assert.deepEqual(workParts(30_000, 0, k), { time: '30 s', tokens: undefined })
})

test('the footer of a finished turn is the time, with the tokens only when the engine reported them', () => {
  assert.equal(turnFooter({ ms: 3000, out: 131 }, k), '3 s · 131 tokeni')
  assert.equal(turnFooter({ ms: 3000 }, k), '3 s')
  assert.equal(turnFooter({ ms: 125_000, out: 0 }, k), '2 min 05 s')
})

test('the footer goes on the last answer of the turn, never past the message that started it', () => {
  const a = { kind: 'assistant', text: 'x' }
  assert.equal(turnFooterIndex([{ kind: 'user' }, a, { kind: 'tool' }, { kind: 'assistant', text: 'done' }, { kind: 'notice' }]), 3)
  assert.equal(turnFooterIndex([a, { kind: 'user' }, { kind: 'reasoning', text: 'hm' }]), -1)
  assert.equal(turnFooterIndex([{ kind: 'user' }, a, { kind: 'assistant', text: '  ' }]), 1)
  assert.equal(turnFooterIndex([]), -1)
})
