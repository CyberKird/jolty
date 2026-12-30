import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { drop, pack, rewind, snapshot, storeOf, sweep } from '../src/main/checkpoints'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-cp-'))
const data = path.join(tmp, 'data')
const proj = path.join(tmp, 'proj')
fs.mkdirSync(path.join(proj, 'src'), { recursive: true })
fs.mkdirSync(path.join(proj, 'node_modules'), { recursive: true })
const w = (f: string, t: string): void => fs.writeFileSync(path.join(proj, f), t)
const r = (f: string): string => fs.readFileSync(path.join(proj, f), 'utf8')

test('undo brings back edited and deleted files and removes new ones, per message', async () => {
  w('a.txt', 'one\ntwo\n')
  w('src/b.txt', 'keep\n')
  w('node_modules/x.js', 'skipped\n')
  await snapshot(data, 's1', proj, 'm1')
  // the first message's turn changes things
  w('a.txt', 'one\nTWO\nthree\n')
  fs.rmSync(path.join(proj, 'src', 'b.txt'))
  w('new.txt', 'made by the model\n')
  w('node_modules/x.js', 'changed, never tracked\n')
  await snapshot(data, 's1', proj, 'm2')
  w('a.txt', 'second turn\n')

  const toM2 = await rewind(data, 's1', proj, 'm2', false)
  assert.deepEqual(toM2.files, ['a.txt'])
  assert.equal(r('a.txt'), 'second turn\n')

  const preview = await rewind(data, 's1', proj, 'm1', false)
  assert.deepEqual([...preview.files].sort(), ['a.txt', 'new.txt', 'src/b.txt'])
  assert.equal(r('a.txt'), 'second turn\n', 'a preview changes nothing')

  const done = await rewind(data, 's1', proj, 'm1', true)
  assert.equal(done.files.length, 3)
  assert.equal(r('a.txt'), 'one\ntwo\n')
  assert.equal(r('src/b.txt'), 'keep\n')
  assert.equal(fs.existsSync(path.join(proj, 'new.txt')), false)
  assert.equal(r('node_modules/x.js'), 'changed, never tracked\n')
  assert.equal((await rewind(data, 's1', proj, 'm1', false)).files.length, 0)
})

test('a message without a copy and a chat without copies say so', async () => {
  await assert.rejects(rewind(data, 's1', proj, 'nope', false))
  await assert.rejects(rewind(data, 'other', proj, 'm1', false))
})

test('the home folder and a drive root are not copied', async () => {
  await snapshot(data, 'wide', os.homedir(), 'm1')
  assert.equal(fs.existsSync(path.join(data, 'checkpoints', 'wide.git')), false)
})

const out = (dir: string, ...args: string[]): string => execFileSync('git', ['--git-dir', dir, ...args], { encoding: 'utf8' }).trim()
const objects = (dir: string): number => out(dir, 'cat-file', '--batch-all-objects', '--batch-check').split('\n').length

test('chats of the same folder share one store, and an unchanged file is kept once', async () => {
  const store = storeOf(data, proj)
  await snapshot(data, 's2', proj, 'm1')
  const before = objects(store)
  await snapshot(data, 's3', proj, 'm1')
  assert.equal(fs.readdirSync(path.join(data, 'checkpoints', 'folders')).length, 1)
  assert.ok(objects(store) - before <= 1, 'only the commit is new')
})

test('a nested repo without commits and a big file do not break the copy, and undo leaves them alone', async () => {
  execFileSync('git', ['init', '-q', path.join(proj, 'empty-repo')])
  w('empty-repo/x.txt', 'inside\n')
  w('big [1].bin', '')
  fs.truncateSync(path.join(proj, 'big [1].bin'), 101 * 1024 * 1024)
  w('large.dat', 'x'.repeat(20 * 1024 * 1024))
  await snapshot(data, 's4', proj, 'm1')
  w('a.txt', 'edited after\n')
  w('large.dat', 'short\n')
  w('empty-repo/x.txt', 'inside, changed\n')
  assert.deepEqual((await rewind(data, 's4', proj, 'm1', true)).files, ['a.txt', 'large.dat'])
  assert.equal(fs.statSync(path.join(proj, 'large.dat')).size, 20 * 1024 * 1024)
  assert.equal(r('empty-repo/x.txt'), 'inside, changed\n')
  assert.ok(fs.existsSync(path.join(proj, 'big [1].bin')))
})

test('messages sent at once from two chats both get their copy', async () => {
  await Promise.all([snapshot(data, 's5', proj, 'm1'), snapshot(data, 's6', proj, 'm1'), snapshot(data, 's5', proj, 'm2')])
  for (const [s, m] of [['s5', 'm1'], ['s6', 'm1'], ['s5', 'm2']]) assert.equal((await rewind(data, s, proj, m, false)).files.length, 0)
})

test('a copy that takes too long is not offered for undo, and the next message has one', async () => {
  await snapshot(data, 's7', proj, 'm1', 0)
  await assert.rejects(rewind(data, 's7', proj, 'm1', false))
  await snapshot(data, 's7', proj, 'm2')
  assert.equal((await rewind(data, 's7', proj, 'm2', false)).files.length, 0)
})

test('packing keeps every copy', async () => {
  const store = storeOf(data, proj)
  w('a.txt', 'before packing\n')
  await snapshot(data, 's8', proj, 'm1')
  await pack(store, true)
  assert.match(out(store, 'count-objects', '-v'), /packs: [1-9]/)
  w('a.txt', 'after\n')
  await rewind(data, 's8', proj, 'm1', true)
  assert.equal(r('a.txt'), 'before packing\n')
})

test('a store from before the shared one still undoes; one without copies is swept', async () => {
  const old = path.join(data, 'checkpoints', 'old.git')
  const dead = path.join(data, 'checkpoints', 'dead.git')
  const g = (...args: string[]): string => execFileSync('git', ['--git-dir', old, '--work-tree', proj, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: proj, encoding: 'utf8' })
  g('init', '-q')
  g('add', 'a.txt', 'src')
  g('commit', '-q', '-m', 'm1')
  g('update-ref', 'refs/jolty/m1', 'HEAD')
  execFileSync('git', ['init', '-q', '--bare', dead])
  await sweep(data)
  assert.equal(fs.existsSync(dead), false)
  assert.ok(fs.existsSync(old))
  w('a.txt', 'changed\n')
  await rewind(data, 'old', proj, 'm1', true)
  assert.equal(r('a.txt'), 'before packing\n')
})

test('dropping a chat removes its copies and keeps the others', async () => {
  await drop(data, 's2')
  await drop(data, 'old')
  await assert.rejects(rewind(data, 's2', proj, 'm1', false))
  await rewind(data, 's3', proj, 'm1', false)
  assert.equal(fs.existsSync(path.join(data, 'checkpoints', 'old.git')), false)
})

test('age alone takes no undo away; a store whose last chat is gone is swept', async () => {
  await sweep(data, Date.now() + 400 * 86400000)
  await rewind(data, 's3', proj, 'm1', false)
  for (const id of ['s1', 's2', 's3', 's4', 'old']) await drop(data, id)
  for (const dir of fs.readdirSync(path.join(data, 'checkpoints', 'folders'))) {
    const store = path.join(data, 'checkpoints', 'folders', dir)
    for (const ref of execFileSync('git', ['--git-dir', store, 'for-each-ref', '--format=%(refname)'], { encoding: 'utf8' }).split('\n').filter(Boolean)) execFileSync('git', ['--git-dir', store, 'update-ref', '-d', ref])
  }
  await sweep(data, Date.now() + 8 * 86400000)
  assert.deepEqual(fs.readdirSync(path.join(data, 'checkpoints', 'folders')), [])
  fs.rmSync(tmp, { recursive: true, force: true })
})
