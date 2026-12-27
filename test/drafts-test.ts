// The draft store: what stays in a chat's box while the box is gone (files, cursor), what ends it, and the size cap.
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import type { Attachment } from '../src/shared/types'
import { attachmentUrl, clearDraft, draftAtts, draftTextKey, draftView, draftWeight, DRAFT_CAP_CHARS, dropDraft, followDrafts, pruneDrafts, resetDrafts, setDraftAtts, setDraftView } from '../src/renderer/src/drafts'

const pic = (id: string, chars = 10): Attachment => ({ id, name: `${id}.png`, mime: 'image/png', data: 'A'.repeat(chars) })
const file = (id: string): Attachment => ({ id, name: `${id}.txt`, mime: 'text/plain', path: `C:/x/${id}.txt`, size: 4 })

const store = (): Storage & { items: Map<string, string> } => {
  const items = new Map<string, string>()
  return { items, getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k), clear: () => items.clear(), key: () => null, length: 0 } as never
}

beforeEach(() => {
  resetDrafts()
  delete (globalThis as Record<string, unknown>).localStorage
  delete (globalThis as Record<string, unknown>).sessionStorage
})

test('set and get: a chat gets back the files it left, another chat gets none', () => {
  const a = [pic('p1'), file('f1')]
  setDraftAtts('a', a)
  assert.equal(draftAtts('a'), a, 'the very same array: nothing is copied')
  assert.deepEqual(draftAtts('b'), [])
  setDraftAtts('b', [pic('p2')])
  assert.equal(draftAtts('a').length, 2)
  assert.equal(draftAtts('b').length, 1)
})

test('an empty list forgets the files; the entry is gone', () => {
  setDraftAtts('a', [pic('p1')])
  setDraftAtts('a', [])
  assert.deepEqual(draftAtts('a'), [])
  assert.equal(draftWeight(), 0)
})

test('clear on send: files, cursor and scroll are all gone', () => {
  setDraftAtts('a', [pic('p1')])
  setDraftView('a', { start: 3, end: 3, scroll: 40 })
  clearDraft('a')
  assert.deepEqual(draftAtts('a'), [])
  assert.equal(draftView('a'), undefined)
})

test('the cursor survives without files, and a files-only entry keeps no view', () => {
  setDraftView('a', { start: 5, end: 9, scroll: 12 })
  assert.deepEqual(draftView('a'), { start: 5, end: 9, scroll: 12 })
  setDraftAtts('a', [pic('p1')])
  assert.deepEqual(draftView('a'), { start: 5, end: 9, scroll: 12 }, 'writing the files keeps the cursor')
  setDraftView('a', undefined)
  setDraftAtts('a', [])
  assert.equal(draftView('a'), undefined)
})

test('deleting a chat drops its files and its text, in both storages, and no other chat', () => {
  const local = store()
  const session = store()
  Object.assign(globalThis, { localStorage: local, sessionStorage: session })
  local.setItem(draftTextKey('s1'), 'typed')
  session.setItem(draftTextKey('s1'), 'typed temp')
  local.setItem(draftTextKey('s2'), 'keep me')
  setDraftAtts(draftTextKey('s1'), [pic('p1')])
  setDraftAtts(draftTextKey('s2'), [pic('p2')])
  dropDraft('s1')
  assert.deepEqual(draftAtts(draftTextKey('s1')), [])
  assert.equal(local.getItem(draftTextKey('s1')), null)
  assert.equal(session.getItem(draftTextKey('s1')), null)
  assert.equal(local.getItem(draftTextKey('s2')), 'keep me')
  assert.equal(draftAtts(draftTextKey('s2')).length, 1)
})

test('dropping works where there is no storage at all', () => {
  setDraftAtts(draftTextKey('s1'), [pic('p1')])
  dropDraft('s1')
  assert.deepEqual(draftAtts(draftTextKey('s1')), [])
})

test('size cap: the draft left longest ago gives up its pictures first, never the one just written', () => {
  const big = Math.floor(DRAFT_CAP_CHARS / 3)
  setDraftAtts('old', [pic('o', big)])
  setDraftAtts('mid', [pic('m', big)])
  setDraftAtts('new', [pic('n', big)])
  assert.equal(draftAtts('old').length, 1, 'three fit')
  const gone = setDraftAtts('last', [pic('l', big)])
  assert.deepEqual(gone, ['old'], 'the oldest was dropped, and only it')
  assert.deepEqual(draftAtts('old'), [])
  assert.equal(draftAtts('mid').length, 1)
  assert.equal(draftAtts('last').length, 1)
  assert.ok(draftWeight() <= DRAFT_CAP_CHARS)
})

test('size cap: a write refreshes the age, so the chat in use is not the one to lose its pictures', () => {
  const big = Math.floor(DRAFT_CAP_CHARS / 3)
  setDraftAtts('a', [pic('a', big)])
  setDraftAtts('b', [pic('b', big)])
  setDraftAtts('c', [pic('c', big)])
  setDraftAtts('a', [pic('a', big), file('f')]) // A was just touched
  const gone = setDraftAtts('d', [pic('d', big)])
  assert.deepEqual(gone, ['b'])
})

test('files that live on disk weigh nothing', () => {
  setDraftAtts('a', [file('f1'), file('f2')])
  assert.equal(draftWeight(), 0)
})

test('the data: URL of a picture is built once; a changed picture gets a new one', () => {
  const p = pic('p1', 20)
  const u = attachmentUrl(p)
  assert.equal(attachmentUrl(p), u)
  assert.ok(u.startsWith('data:image/png;base64,AAAA'))
  assert.notEqual(attachmentUrl({ ...p, data: 'B'.repeat(30) }), u)
})

test('every change is followed for the disk, what was kept comes back, and a chat that is gone leaves nothing', () => {
  const disk = new Map<string, Attachment[]>()
  const follow = (key: string, atts: Attachment[]): void => void (atts.length ? disk.set(key, atts) : disk.delete(key))
  const big = Math.floor(DRAFT_CAP_CHARS / 2)
  followDrafts([[draftTextKey('s1'), [pic('p1')]], [draftTextKey('gone'), [file('f1')]], ['empty', []]], follow)
  assert.deepEqual(draftAtts(draftTextKey('s1')), [pic('p1')])
  assert.equal(disk.size, 0, 'reading them back writes nothing')
  setDraftAtts(draftTextKey('s2'), [file('f2')])
  assert.deepEqual([...disk.keys()], [draftTextKey('s2')])
  disk.set(draftTextKey('gone'), [file('f1')])
  setDraftAtts(draftTextKey(), [file('f3')])
  pruneDrafts(new Set([draftTextKey('s1'), draftTextKey('s2')]))
  assert.deepEqual([draftAtts(draftTextKey('gone')).length, disk.has(draftTextKey('gone'))], [0, false])
  assert.equal(draftAtts(draftTextKey()).length, 1, 'the box of a chat not started yet has no chat')
  setDraftAtts(draftTextKey('s2'), [])
  assert.equal(disk.has(draftTextKey('s2')), false, 'sent: nothing to keep')
  // one that loses its pictures to the size cap loses them on the disk too
  setDraftAtts('a', [pic('a', big)])
  setDraftAtts('b', [pic('b', big)])
  setDraftAtts('c', [pic('c', big)])
  assert.deepEqual([disk.has('a'), disk.has('b'), disk.has('c')], [false, true, true])
})
