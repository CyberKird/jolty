import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CodexDriver } from '../src/main/engines/codex'
import { setLang } from '../src/shared/i18n'
import type { ChatEvent, SessionMeta } from '../src/shared/types'

// the assertions below read the Romanian messages
setLang('ro')

function fixture() {
  const events: ChatEvent[] = []
  const calls: { method: string; params: any }[] = []
  let start: (() => Promise<any>) | undefined
  let compact: (() => Promise<any>) | undefined
  let steer: ((params: any) => Promise<any>) | undefined
  const rpc = {
    request: async (method: string, params: any) => {
      calls.push({ method, params })
      if (method === 'thread/start') return { thread: { id: 'thread' }, model: 'test' }
      if (method === 'turn/start') return start ? start() : { turn: { id: 'turn', status: 'inProgress' } }
      if (method === 'thread/compact/start' && compact) return compact()
      if (method === 'turn/steer') return steer ? steer(params) : { turnId: params.expectedTurnId }
      return {}
    },
    respond: () => {}
  }
  const server = { get: async () => rpc, rpc, sessions: new Map() }
  const driver = new CodexDriver()
  ;(driver as any).server = () => server
  const profile = { id: 'test', name: 'Test', engine: 'codex', auth: 'subscription', color: '' } as const
  const meta: SessionMeta = {
    id: 'local', engine: 'codex', profileId: profile.id, title: 'Test', cwd: process.cwd(),
    permissionMode: 'ask', createdAt: 1, updatedAt: 1
  }
  const session = driver.createSession(profile, meta, {
    emit: (event) => events.push(event), recordUsage: () => {}, recordLimits: () => {}
  }) as any
  return {
    session, events, calls,
    start: (fn: () => Promise<any>) => { start = fn },
    compact: (fn: () => Promise<any>) => { compact = fn },
    steer: (fn: (params: any) => Promise<any>) => { steer = fn },
    /** what each request of this kind said, in order */
    said: (method: string) => calls.filter((c) => c.method === method).map((c) => c.params.input.map((i: any) => i.text).join('+')),
    statuses: () => events.filter((e) => e.type === 'status').map((e) => e.status),
    read: () => events.filter((e) => e.type === 'delivery' && e.state === 'read').map((e) => (e as { itemId: string }).itemId),
    status: () => events.filter((e) => e.type === 'status').at(-1),
    notify: (method: string, params: any = {}) => session.onNotification(method, { threadId: 'thread', ...params })
  }
}

test('a late start response cannot resurrect a completed turn', async () => {
  const f = fixture()
  f.start(async () => {
    f.notify('turn/started', { turn: { id: 'turn' } })
    f.notify('turn/completed', { turn: { id: 'turn', status: 'completed' } })
    return { turn: { id: 'turn', status: 'inProgress' } }
  })
  await f.session.send('hello')
  await f.session.interrupt()
  assert.equal(f.calls.filter((c) => c.method === 'turn/interrupt').length, 0)
  assert.equal(f.status()?.status, 'idle')
})

test('completion from an older turn cannot mark a newer turn idle', async () => {
  const f = fixture()
  await f.session.send('hello')
  f.notify('turn/started', { turn: { id: 'new-turn' } })
  f.notify('turn/completed', { turn: { id: 'old-turn', status: 'completed' } })
  assert.equal(f.status()?.status, 'running')
  await f.session.interrupt()
  assert.equal(f.calls.at(-1)?.params.turnId, 'new-turn')
})

test('thread state reconciles compaction and missing completion notifications', async () => {
  const f = fixture()
  await f.session.compact()
  assert.equal(f.status()?.status, 'running')
  f.notify('thread/status/changed', { status: { type: 'idle' } })
  assert.equal(f.status()?.status, 'idle')
  f.notify('thread/status/changed', { status: { type: 'active', activeFlags: [] } })
  assert.equal(f.status()?.status, 'running')
})

test('a start timeout does not claim that an observed live turn stopped', async () => {
  const f = fixture()
  f.start(async () => {
    f.notify('turn/started', { turn: { id: 'turn' } })
    f.notify('item/started', { turnId: 'turn', item: { type: 'contextCompaction', id: 'compact' } })
    throw new Error('turn/start: fără răspuns de la Codex')
  })
  await f.session.send('hello')
  assert.equal(f.status()?.status, 'running')
  f.notify('item/completed', { turnId: 'turn', item: { type: 'contextCompaction', id: 'compact' } })
  f.notify('item/agentMessage/delta', { turnId: 'turn', itemId: 'answer', delta: 'resumed answer' })
  assert.ok(f.events.some((e) => e.type === 'delta' && e.delta === 'resumed answer'))
  f.notify('turn/completed', { turn: { id: 'turn', status: 'completed' } })
  assert.equal(f.status()?.status, 'idle')
})

test('stop during startup interrupts the turn once its ID arrives', async () => {
  const f = fixture()
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  f.start(async () => {
    await gate
    f.notify('turn/started', { turn: { id: 'turn' } })
    return { turn: { id: 'turn', status: 'inProgress' } }
  })
  const sending = f.session.send('hello')
  await new Promise((resolve) => setImmediate(resolve))
  await f.session.interrupt()
  release()
  await sending
  assert.equal(f.calls.filter((c) => c.method === 'turn/interrupt').length, 1)
  assert.equal(f.calls.find((c) => c.method === 'turn/interrupt')?.params.turnId, 'turn')
})

test('compaction idle before its acknowledgement still completes', async () => {
  const f = fixture()
  f.compact(async () => {
    f.notify('thread/status/changed', { status: { type: 'idle' } })
    return {}
  })
  await f.session.compact()
  assert.equal(f.status()?.status, 'idle')
  await f.session.send('next message')
  assert.equal(f.calls.filter((c) => c.method === 'turn/start').length, 1)
})

test('duplicate completion cannot clear a newer pending start', async () => {
  const f = fixture()
  await f.session.send('first')
  f.notify('turn/completed', { turn: { id: 'turn', status: 'completed' } })
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  f.start(async () => { await gate; return { turn: { id: 'new-turn', status: 'inProgress' } } })
  const sending = f.session.send('second')
  await new Promise((resolve) => setImmediate(resolve))
  f.notify('turn/completed', { turn: { id: 'turn', status: 'completed' } })
  assert.equal(f.status()?.status, 'running')
  await f.session.send('third')
  release()
  await sending
  assert.equal(f.calls.filter((c) => c.method === 'turn/start').length, 2)
  // written before the turn had an id: it goes in as soon as it has one
  assert.deepEqual(f.said('turn/steer'), ['third'])
})

test('terminal notification permits the next queued message before the old acknowledgement', async () => {
  const f = fixture()
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  f.start(async () => {
    f.notify('turn/started', { turn: { id: 'turn' } })
    f.notify('turn/completed', { turn: { id: 'turn', status: 'completed' } })
    await gate
    return { turn: { id: 'turn', status: 'inProgress' } }
  })
  const first = f.session.send('first')
  await new Promise((resolve) => setImmediate(resolve))
  f.start(async () => ({ turn: { id: 'next-turn', status: 'inProgress' } }))
  await f.session.send('queued')
  release()
  await first
  await f.session.interrupt()
  assert.equal(f.calls.at(-1)?.params.turnId, 'next-turn')
})

test('interruption clears pending permissions and terminalizes running tools', async () => {
  const f = fixture()
  await f.session.send('hello')
  f.notify('item/started', { turnId: 'turn', item: { type: 'commandExecution', id: 'tool', command: 'test', status: 'inProgress' } })
  f.notify('item/commandExecution/outputDelta', { turnId: 'turn', itemId: 'tool', delta: 'partial output' })
  f.session.onRequest({ id: 7, method: 'item/commandExecution/requestApproval', params: { threadId: 'thread', command: 'test' } })
  f.notify('turn/completed', { turn: { id: 'turn', status: 'interrupted' } })
  const tool = f.events.filter((e) => e.type === 'item' && e.item.id === 'tool').at(-1)
  assert.equal(tool?.item.kind, 'tool')
  assert.equal(tool?.item.status, 'error')
  assert.equal(tool?.item.output, 'partial output')
  assert.ok(f.events.some((e) => e.type === 'permissionResolved'))
  assert.equal(f.status()?.status, 'idle')
})

test('active notifications supersede an earlier idle before the start acknowledgement', async () => {
  const f = fixture()
  f.start(async () => {
    f.notify('thread/status/changed', { status: { type: 'idle' } })
    f.notify('turn/started', { turn: { id: 'turn' } })
    return { turn: { id: 'turn', status: 'inProgress' } }
  })
  await f.session.send('hello')
  assert.equal(f.status()?.status, 'running')
})

test('stop is honored when an item supplies the turn ID before a start timeout', async () => {
  const f = fixture()
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  f.start(async () => {
    await gate
    f.notify('item/started', { turnId: 'turn', item: { type: 'contextCompaction', id: 'compact' } })
    throw new Error('turn/start: fără răspuns de la Codex')
  })
  const sending = f.session.send('hello')
  await new Promise((resolve) => setImmediate(resolve))
  await f.session.interrupt()
  release()
  await sending
  assert.equal(f.calls.filter((c) => c.method === 'turn/interrupt').length, 1)
})

// ---------------------------------------------------------------- a message written while Codex works
const tick = () => new Promise((resolve) => setTimeout(resolve, 5))

test('a message sent during a turn is steered into it and the chat stays running', async () => {
  const f = fixture()
  await f.session.send('first')
  await f.session.send('second')
  assert.deepEqual(f.said('turn/start'), ['first'])
  assert.deepEqual(f.said('turn/steer'), ['second'])
  assert.equal(f.calls.find((c) => c.method === 'turn/steer')?.params.expectedTurnId, 'turn')
  f.notify('turn/completed', { turn: { id: 'turn', status: 'completed' } })
  await tick()
  assert.deepEqual(f.statuses(), ['running', 'idle'])
  assert.deepEqual(f.said('turn/start'), ['first'], 'a message the turn took is not sent twice')
})

test('a turn that cannot be steered is followed by the message on its own, still running in between', async () => {
  const f = fixture()
  f.steer(async () => { throw new Error('turn/steer: cannot steer a compact turn') })
  await f.session.send('first')
  await f.session.send('second')
  await f.session.send('third')
  assert.equal(f.status()?.status, 'running')
  f.start(async () => ({ turn: { id: 'turn-2', status: 'inProgress' } }))
  // Codex reports the idle thread before the end of the turn
  f.notify('thread/status/changed', { status: { type: 'idle' } })
  f.notify('turn/completed', { turn: { id: 'turn', status: 'completed' } })
  await tick()
  assert.deepEqual(f.said('turn/start'), ['first', 'second+third'])
  assert.deepEqual(f.statuses(), ['running'])
  f.notify('turn/completed', { turn: { id: 'turn-2', status: 'completed' } })
  assert.deepEqual(f.statuses(), ['running', 'idle'])
})

test('a turn that ends while the message is on its way to it does not lose the message', async () => {
  const f = fixture()
  let refuse!: () => void
  f.steer(() => new Promise((_, reject) => { refuse = () => reject(new Error('turn/steer: no active turn')) }))
  await f.session.send('first')
  const second = f.session.send('second')
  await tick()
  f.notify('turn/completed', { turn: { id: 'turn', status: 'completed' } })
  assert.equal(f.status()?.status, 'running')
  f.start(async () => ({ turn: { id: 'turn-2', status: 'inProgress' } }))
  refuse()
  await second
  await tick()
  assert.deepEqual(f.said('turn/start'), ['first', 'second'])
  assert.deepEqual(f.statuses(), ['running'])
})

test('each message is told as read when Codex has it, not when it was written', async () => {
  const f = fixture()
  await f.session.send('first', [], 'm1')
  assert.deepEqual(f.read(), ['m1'])
  await f.session.send('second', [], 'm2')
  assert.deepEqual(f.read(), ['m1', 'm2'], 'taken by the running turn')
  f.steer(async () => { throw new Error('cannot steer a compact turn') })
  await f.session.send('third', [], 'm3')
  assert.deepEqual(f.read(), ['m1', 'm2'], 'refused by the turn: still waiting')
  f.start(async () => ({ turn: { id: 'turn-2', status: 'inProgress' } }))
  f.notify('turn/completed', { turn: { id: 'turn', status: 'completed' } })
  await tick()
  assert.deepEqual(f.read(), ['m1', 'm2', 'm3'])
})

test('a message written during a compaction starts the next turn', async () => {
  const f = fixture()
  await f.session.compact()
  await f.session.send('after')
  f.notify('thread/status/changed', { status: { type: 'idle' } })
  await tick()
  assert.deepEqual(f.said('turn/start'), ['after'])
  assert.equal(f.status()?.status, 'running')
})

test('Stop holds what the turn had not taken; the next message brings it along', async () => {
  const f = fixture()
  f.steer(async () => { throw new Error('no') })
  await f.session.send('first')
  await f.session.send('waiting')
  await f.session.send('taken back')
  f.session.takeBack()
  await f.session.interrupt()
  f.notify('turn/completed', { turn: { id: 'turn', status: 'interrupted' } })
  await tick()
  assert.equal(f.status()?.status, 'idle')
  assert.deepEqual(f.said('turn/start'), ['first'])
  f.start(async () => ({ turn: { id: 'turn-2', status: 'inProgress' } }))
  await f.session.send('go on')
  assert.deepEqual(f.said('turn/start'), ['first', 'waiting+go on'])
})

test('a failed turn shows its error and still goes on with what was written meanwhile', async () => {
  const f = fixture()
  f.steer(async () => { throw new Error('no') })
  await f.session.send('first')
  await f.session.send('second')
  f.start(async () => ({ turn: { id: 'turn-2', status: 'inProgress' } }))
  f.notify('turn/completed', { turn: { id: 'turn', status: 'failed', error: { message: 'boom' } } })
  await tick()
  assert.deepEqual(f.said('turn/start'), ['first', 'second'])
  assert.equal(f.status()?.status, 'running')
  assert.ok(f.events.some((e) => e.type === 'item' && e.item.kind === 'notice' && e.item.text === 'boom'))
})
