import assert from 'node:assert/strict'
import { test } from 'node:test'
import { workElapsed, workStatus } from '../src/shared/work-status'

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
