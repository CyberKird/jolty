import assert from 'node:assert/strict'
import { test } from 'node:test'
import { changedPaths, fileName, formatSize, statable } from '../src/shared/file-size'

test('sizes step by 1024 and show one decimal from KB up', () => {
  assert.equal(formatSize(0, 'en'), '0 B')
  assert.equal(formatSize(812, 'en'), '812 B')
  assert.equal(formatSize(1024, 'en'), '1 KB')
  assert.equal(formatSize(1536, 'en'), '1.5 KB')
  assert.equal(formatSize(21495808, 'en'), '20.5 MB')
  assert.equal(formatSize(3 * 1024 ** 3, 'en'), '3 GB')
})

test('the decimal mark follows the language', () => {
  assert.equal(formatSize(21495808, 'ro-RO'), '20,5 MB')
  assert.equal(formatSize(21495808, 'de'), '20,5 MB')
  assert.equal(formatSize(21495808, 'ja'), '20.5 MB')
})

test('a size that would round up to 1024 moves to the next unit', () => {
  assert.equal(formatSize(1024 * 1024 - 1, 'en'), '1 MB')
  assert.equal(formatSize(1024 ** 4 * 5, 'en'), '5 TB')
})

test('nonsense sizes give nothing', () => {
  assert.equal(formatSize(-1, 'en'), '')
  assert.equal(formatSize(NaN, 'en'), '')
  assert.equal(formatSize(Infinity, 'en'), '')
})

test('only absolute file paths are asked about', () => {
  assert.ok(statable('E:\\Proiecte\\wade-play.html'))
  assert.ok(statable('C:/Users/x/a.b.ts'))
  assert.ok(statable('/home/u/notes.md'))
  assert.ok(!statable('src/main.ts'))
  assert.ok(!statable('E:\\Proiecte\\'))
  assert.ok(!statable('E:\\Proiecte\\folder'))
  assert.ok(!statable('E:\\Proiecte\\*.ts'))
  assert.ok(!statable('E:\\a.ts\nE:\\b.ts'))
  assert.ok(!statable(undefined))
  assert.ok(!statable(42))
})

test('a write or edit lists its file and diff paths once each, never a deleted one', () => {
  const diffs = [
    { path: 'E:\\p\\a.ts', kind: 'update' },
    { path: 'e:/p/A.ts', kind: 'update' },
    { path: 'E:\\p\\gone.ts', kind: 'delete' },
    { path: 'rel/b.ts', kind: 'add' },
    { path: 'E:\\p\\c.css', kind: 'add' }
  ]
  assert.deepEqual(changedPaths('E:\\p\\a.ts', diffs), ['E:\\p\\a.ts', 'E:\\p\\c.css'])
  assert.deepEqual(changedPaths(undefined, undefined), [])
  assert.equal(changedPaths(undefined, Array.from({ length: 9 }, (_, i) => ({ path: `/x/f${i}.ts` }))).length, 5)
})

test('the name is the last part of the path', () => {
  assert.equal(fileName('E:\\p\\wade-play.html'), 'wade-play.html')
  assert.equal(fileName('/a/b/c.txt'), 'c.txt')
})
