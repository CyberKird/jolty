// The Live code tab keeps the lines that did not change in the page while a file is written.
import assert from 'node:assert/strict'
import test from 'node:test'
import { linePlan, splitHtmlLines } from '../src/renderer/src/live-lines'

test('a colour that runs over several lines is closed and opened again on each', () => {
  assert.deepEqual(splitHtmlLines('a\n<span class="c">b\n\nd</span> e'), ['a\n', '<span class="c">b</span>\n', '<span class="c"></span>\n', '<span class="c">d</span> e'])
  assert.deepEqual(splitHtmlLines('<span class="t">&lt;<span class="n">h1\nx</span></span>'), ['<span class="t">&lt;<span class="n">h1</span></span>\n', '<span class="t"><span class="n">x</span></span>'])
  assert.deepEqual(splitHtmlLines(''), [''])
})

test('only the unfinished line and the new ones are written, the ones that left are dropped', () => {
  assert.deepEqual(linePlan({ from: 10, lines: ['a\n', 'b\n', 'c'] }, { from: 12, lines: ['c1\n', 'd\n', 'e'] }), { drop: 2, write: [0, 1, 2] })
  assert.deepEqual(linePlan({ from: 0, lines: ['a\n', 'b\n', 'c'] }, { from: 1, lines: ['b\n', 'cc\n', 'd'] }), { drop: 1, write: [1, 2] })
  // the same text again: nothing
  assert.deepEqual(linePlan({ from: 3, lines: ['a\n', 'b'] }, { from: 3, lines: ['a\n', 'b'] }), { drop: 0, write: [] })
  // a line above that got another colour is written again
  assert.deepEqual(linePlan({ from: 0, lines: ['a\n', 'b'] }, { from: 0, lines: ['<span class="c">a</span>\n', 'b'] }), { drop: 0, write: [0] })
})

test('nothing in common: everything is written', () => {
  assert.deepEqual(linePlan(undefined, { from: 0, lines: ['a'] }), { drop: 0, write: [0] })
  assert.deepEqual(linePlan({ from: 0, lines: ['a\n', 'b'] }, { from: 40, lines: ['x\n', 'y'] }), { drop: 2, write: [0, 1] })
  assert.deepEqual(linePlan({ from: 5, lines: ['a\n', 'b'] }, { from: 0, lines: ['a\n'] }), { drop: 2, write: [0] })
  assert.deepEqual(linePlan({ from: 0, lines: ['a\n', 'b\n', 'c'] }, { from: 0, lines: ['a\n'] }), { drop: 3, write: [0] })
})
