// A sent message is in the conversation at once and always says where it is (shared/outbox.ts).
import assert from 'node:assert/strict'
import test from 'node:test'
import { deliveryView, keepable, MESSAGE_ID, outItem, restored, withOutbox, type OutMessage } from '../src/shared/outbox'
import type { ChatItem } from '../src/shared/types'

const id = '11111111-2222-4333-8444-555555555555'
const m = (over: Partial<OutMessage> = {}): OutMessage => ({ id, sessionId: 's', text: 'hello', atts: [], at: 5, state: 'sending', ...over })
const base = { last: true, running: true, compacting: false, online: true }

test('a message shows under its own id until the main process has it, and never twice', () => {
  const items: ChatItem[] = [{ kind: 'user', id: 'a', text: 'before' }]
  const shown = withOutbox(items, [outItem(m())])
  assert.deepEqual(shown.map((i) => i.id), ['a', id])
  const confirmed: ChatItem[] = [...items, { kind: 'user', id, text: 'hello' }]
  assert.equal(withOutbox(confirmed, [outItem(m())]), confirmed, 'confirmed: the saved one alone')
  assert.equal(withOutbox(items, []), items, 'nothing on its way: the same list, so nothing is drawn again')
})

test('pictures show as pictures, everything else as a file', () => {
  const it = outItem(m({ atts: [{ id: '1', name: 'p.png', mime: 'image/png', data: 'AAAA' }, { id: '2', name: 'big.heic', mime: 'image/heic', path: 'C:/big.heic' }] }))
  assert.deepEqual(it.images, [{ name: 'p.png', dataUrl: 'data:image/png;base64,AAAA' }])
  assert.deepEqual(it.files, [{ name: 'big.heic', mime: 'image/heic' }])
})

test('from Enter to the answer there is always something to read', () => {
  assert.equal(deliveryView({ ...base, out: m() }), 'sending')
  assert.equal(deliveryView({ ...base, out: m(), online: false, running: false }), 'offline')
  assert.equal(deliveryView({ ...base, state: 'received' }), 'received')
  assert.equal(deliveryView({ ...base, state: 'read' }), 'read')
  assert.equal(deliveryView({ ...base, state: 'read', last: false }), undefined, 'the answer began')
  assert.equal(deliveryView({ ...base }), 'received', 'the window was opened again in the middle')
  assert.equal(deliveryView({ ...base, running: false }), undefined)
})

test('a message written while the model works keeps its line under the steps that follow, until the model has it', () => {
  assert.equal(deliveryView({ ...base, state: 'queued', last: false }), 'queued')
  assert.equal(deliveryView({ ...base, state: 'queued', last: false, compacting: true }), 'compacting')
  assert.equal(deliveryView({ ...base, last: false }), undefined, 'an old message says nothing')
})

test('one that could not be delivered says so whatever the chat does', () => {
  for (const running of [true, false]) assert.equal(deliveryView({ ...base, running, last: false, online: false, out: m({ state: 'failed' }) }), 'failed')
})

test('what was on its way when the window closed comes back as not confirmed, under the same id', () => {
  const kept = JSON.stringify(keepable([m(), m({ id: 'x', atts: [{ id: '1', name: 'p', mime: 'image/png', data: 'AAAA' }] })]))
  const back = restored(kept, 'closed')
  assert.deepEqual(back.map((x) => [x.id, x.state, x.error]), [[id, 'failed', 'closed']])
  assert.deepEqual(restored('not json', 'x'), [])
  assert.deepEqual(restored('{"a":1}', 'x'), [])
  assert.deepEqual(restored(JSON.stringify([{ id: '<b>', sessionId: 's', text: 't', atts: [] }]), 'x'), [])
  assert.match(id, MESSAGE_ID)
  const old = restored(JSON.stringify([{ id, text: 'left waiting', atts: [], parallel: true }]), 'closed', 's9')
  assert.deepEqual(old.map((x) => [x.sessionId, x.text, x.parallel, x.state]), [['s9', 'left waiting', true, 'failed']], 'the waiting list of an older version is not lost')
})
