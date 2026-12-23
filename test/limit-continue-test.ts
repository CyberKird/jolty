// The rules of a chat stopped by a usage limit, with a fake host in place of the engines: where it may go, what the next model is told,
// that nothing is lost and nothing runs twice.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LimitContinue, type LimitHost } from '../src/main/limit-continue'
import { actionsDone, autoAllowed, continuePrompt, isFull, isLimitError, limitDetails, pickModel, rankTargets, RESET_MARGIN_MS, type LimitTarget } from '../src/shared/limit-stop'
import type { Attachment, ChatItem, ModelOption, Profile, RateLimitSnapshot, SessionMeta } from '../src/shared/types'

const HOUR = 3600_000
const profile = (id: string, extra: Partial<Profile> = {}): Profile => ({ id, name: id.toUpperCase(), engine: 'claude', auth: 'subscription', isDefaultDir: false, color: '#fff', ...extra })
const target = (id: string, extra: Partial<LimitTarget> = {}): LimitTarget => ({ profileId: id, profileName: id.toUpperCase(), engine: 'claude', model: 'opus', keeps: 'full', otherProvider: false, paid: false, auto: true, ...extra })
const tick = (ms = 5): Promise<void> => new Promise((r) => setTimeout(r, ms))

function rig(o: { auto?: boolean; targets?: LimitTarget[]; refresh?: RateLimitSnapshot; failMove?: string[]; meta?: Partial<SessionMeta> } = {}) {
  const meta = { id: 's', profileId: 'a', engine: 'claude', cwd: 'C:/x', title: 'Job', permissionMode: 'full', createdAt: 0, updatedAt: 0, model: 'opus', ...o.meta } as SessionMeta
  const items: ChatItem[] = []
  const log = { sent: [] as { prompt: string; atts: Attachment[] }[], moves: [] as string[], ends: 0, notices: [] as string[], plans: new Map<string, number>() }
  const state = { working: false, stops: 0, auto: o.auto ?? false, refresh: o.refresh, gate: undefined as Promise<void> | undefined }
  let limits!: LimitContinue
  const host: LimitHost = {
    meta: () => meta,
    save: () => undefined,
    items: () => items,
    profile: (id) => profile(id),
    limits: () => undefined,
    refresh: async () => state.refresh,
    targets: async () => o.targets ?? [],
    move: async (_id, to) => {
      await state.gate
      log.moves.push(to.profileId)
      if (o.failMove?.includes(to.profileId)) throw new Error('no')
      meta.profileId = to.profileId
      return to.keeps
    },
    send: async (_id, prompt, atts) => {
      log.sent.push({ prompt, atts })
      state.working = true
      limits.sent(meta, { id: `auto${log.sent.length}` })
    },
    notice: (_id, text) => void log.notices.push(text),
    turnEnded: (e) => void (limits.ended(e, false) || log.ends++),
    auto: () => state.auto,
    working: () => state.working,
    stops: () => state.stops,
    schedule: (id, at) => void log.plans.set(id, at),
    unschedule: (id) => void (log.plans.delete(id) && limits.unscheduled(id))
  }
  limits = new LimitContinue(host)
  const ask = (id: string, text: string, more: Partial<Extract<ChatItem, { kind: 'user' }>> = {}, full?: string): void => {
    items.push({ kind: 'user', id, text, ...more })
    limits.sent(meta, { id, ...(full ? { text: full } : {}) })
    state.working = true
  }
  const end = (hit?: { resetsAt?: number }, byUser = false): boolean => {
    if (hit) limits.hit('s', hit)
    state.working = false
    return limits.ended({ type: 'status', sessionId: 's', status: 'idle' }, byUser)
  }
  return { meta, items, log, state, limits, ask, end }
}

test('an engine error that means "out of usage" is told from other errors', () => {
  for (const s of ["You've hit your session limit · resets 3pm", "You've hit your usage limit. Try again at 3:05 PM.", 'API Error: 429 Too Many Requests', 'insufficient_quota', 'Your credit balance is too low', 'Claude usage limit reached']) assert.ok(isLimitError(s), s)
  for (const s of ['Server is temporarily limiting requests (not your usage limit)', 'context length exceeded', 'fetch failed', 'prompt is too long', undefined]) assert.ok(!isLimitError(s), String(s))
})

test('an old reading, or the bucket of one model, does not make an account full', () => {
  const now = 1e12
  const snap = (w: object): RateLimitSnapshot => ({ profileId: 'a', updatedAt: now, windows: [{ label: '5 ore', usedPercent: 100, ...w }] })
  assert.ok(isFull(snap({ resetsAt: now + HOUR }), now))
  assert.ok(!isFull(snap({ resetsAt: now - 1 }), now))
  assert.ok(!isFull(snap({ scope: 'Fable', extra: true, resetsAt: now + HOUR }), now))
})

test('the reset is that of the last full window; a full model bucket alone leaves the other models free', () => {
  const now = 1e12
  const both: RateLimitSnapshot = { profileId: 'a', updatedAt: now, windows: [{ label: '5 ore', usedPercent: 100, resetsAt: now + HOUR }, { label: '7 zile', usedPercent: 100, resetsAt: now + 50 * HOUR }] }
  assert.deepEqual(limitDetails({ resetsAt: now + HOUR, window: '5 ore' }, both, 'opus', now), { resetsAt: now + 50 * HOUR, window: '7 zile' })
  const fable: RateLimitSnapshot = { profileId: 'a', updatedAt: now, windows: [{ label: '5 ore', usedPercent: 20, resetsAt: now + HOUR }, { label: 'Fable', scope: 'Fable', extra: true, usedPercent: 100, resetsAt: now + 9 * HOUR }] }
  assert.deepEqual(limitDetails({}, fable, 'claude-fable-5-2', now), { resetsAt: now + 9 * HOUR, window: 'Fable', scope: 'Fable' })
  assert.equal(limitDetails({ resetsAt: now + HOUR, window: '5 ore' }, fable, 'claude-fable-5-2', now).scope, undefined)
})

test('by itself: never a paid key, never another company unless that account was ticked', () => {
  const a = profile('a')
  const codex = profile('x', { engine: 'codex' })
  assert.ok(autoAllowed(a, profile('b')))
  assert.ok(autoAllowed(codex, profile('y', { engine: 'codex' })))
  assert.ok(!autoAllowed(a, codex))
  assert.ok(autoAllowed(a, codex, ['x']))
  const key = profile('k', { auth: 'apiKey' })
  const ep = profile('e', { auth: 'endpoint', baseUrl: 'https://x' })
  assert.ok(!autoAllowed(a, key, ['k']) && !autoAllowed(a, ep, ['e']), 'ticked or not, a paid key is not used')
  for (const engine of ['hermes', 'opencode', 'gemini'] as const) assert.ok(!autoAllowed(a, profile('o', { engine, auth: 'existing' }), ['o']))
  assert.ok(autoAllowed(a, profile('l', { auth: 'endpoint', local: true }), ['l']) && !autoAllowed(a, profile('l', { auth: 'endpoint', local: true })))
})

test('the order: same company first, paid keys last; the same model, else one at least as good', () => {
  const list = [target('key', { paid: true }), target('gem', { engine: 'gemini', otherProvider: true, keeps: 'brief' }), target('cdx', { engine: 'codex', otherProvider: true, keeps: 'brief', model: 'gpt' }), target('b2', { usedPercent: 60 }), target('b1', { usedPercent: 10 })]
  assert.deepEqual(rankTargets(list, (t) => t.model === 'opus', () => false).map((t) => t.profileId), ['b1', 'b2', 'cdx', 'gem', 'key'])
  assert.deepEqual(rankTargets([target('oc', { engine: 'opencode', otherProvider: true, keeps: 'brief' }), target('mine')], () => true, (t) => t.profileId === 'mine').map((t) => t.profileId), ['mine', 'oc'], 'a local account at the same place is not behind another company')
  const m = (id: string, extra: Partial<ModelOption> = {}): ModelOption => ({ id, label: id, ...extra })
  const iq = (x: ModelOption): number | undefined => ({ small: 20, mid: 48, big: 55 })[x.id]
  const models = [m('small', { isDefault: true }), m('big'), m('mid')]
  assert.equal(pickModel(models, { iq: 47 }, iq)?.id, 'mid')
  assert.equal(pickModel(models, { iq: 60 }, iq)?.id, 'big')
  assert.equal(pickModel(models, { model: 'small', iq: 60 }, iq)?.id, 'small')
  assert.equal(pickModel([m('fable'), m('opus')], { model: 'fable', scope: 'Fable' }, () => undefined)?.id, 'opus')
  assert.equal(pickModel([m('opus[x]', { description: 'uses extra usage' }), m('sonnet')], {}, () => undefined)?.id, 'sonnet')
})

test('the next model hears what was done and what was not confirmed', () => {
  const items: ChatItem[] = [
    { kind: 'tool', id: 't0', name: 'Bash', title: 'old', command: 'old', status: 'done' },
    { kind: 'user', id: 'u', text: 'go' },
    { kind: 'tool', id: 't1', name: 'Bash', title: 'x', command: 'npm publish', status: 'done', exitCode: 0 },
    { kind: 'tool', id: 't2', name: 'Write', title: 'Write a.ts', status: 'done', diffs: [{ path: 'a.ts', kind: 'add', diff: '' }] },
    { kind: 'tool', id: 't3', name: 'Bash', title: 'x', command: 'npm test', status: 'done', exitCode: 1 },
    { kind: 'tool', id: 't4', name: 'Bash', title: 'x', command: 'git push', status: 'running' }
  ]
  const done = actionsDone(items, 'u')
  assert.deepEqual(done, ['- [done] Bash: npm publish', '- [done] Write a.ts (a.ts)', '- [failed] Bash: npm test', '- [NOT CONFIRMED, check before repeating] Bash: git push'])
  const p = continuePrompt({ why: 'moved', history: 'brief', asks: ['go'], actions: done })
  assert.ok(p.includes('<request>\ngo\n</request>') && p.includes('npm publish') && p.includes('do not do them again'))
})

test('off: the chat stops with a card, and one click goes on once, however often it is pressed', async () => {
  const r = rig()
  r.ask('u1', 'build it')
  r.limits.read('s', 'u1')
  assert.equal(r.end({ resetsAt: Date.now() + HOUR }), false)
  assert.ok(r.meta.limit?.resetsAt)
  await tick()
  assert.equal(r.log.sent.length, 0, 'nothing on its own')
  await Promise.all([r.limits.continueNow('s', target('b')), r.limits.continueNow('s', target('c'))])
  await r.limits.continueNow('s', target('b'))
  assert.deepEqual(r.log.moves, ['b'])
  assert.equal(r.log.sent.length, 1)
  assert.equal(r.meta.limit, undefined)
  assert.ok(!r.log.sent[0].prompt.includes('build it'), 'the full history has the message already')
})

test('a move with a brief carries the open messages whole, with their pictures and the hidden part of a job', async () => {
  const r = rig()
  const long = 'x'.repeat(9000)
  r.ask('u1', long, { images: [{ name: 'p.png', dataUrl: 'data:image/png;base64,QUJD' }] })
  r.ask('u2', 'brief', {}, 'You work in your own worktree. brief')
  r.items.push({ kind: 'assistant', id: 'l', text: "You've hit your session limit" })
  r.end({})
  await r.limits.continueNow('s', target('x', { keeps: 'brief' }))
  const { prompt, atts } = r.log.sent[0]
  assert.ok(prompt.includes(long) && prompt.includes('You work in your own worktree.'))
  assert.deepEqual(atts.map((a) => [a.mime, a.data]), [['image/png', 'QUJD']])
  assert.deepEqual([...r.limits.leftOut('s')].sort(), ['l', 'u1', 'u2'])
})

test('a message the model never took goes along even with the full history', async () => {
  const r = rig()
  r.ask('u1', 'first')
  r.limits.read('s', 'u1')
  r.ask('u2', 'written while it worked')
  r.end({})
  await r.limits.continueNow('s', target('b'))
  assert.ok(r.log.sent[0].prompt.includes('written while it worked') && !r.log.sent[0].prompt.includes('<request>\nfirst'))
})

test('on: it goes on by itself, says so, and for the others the chat never stopped', async () => {
  const r = rig({ auto: true, targets: [target('p', { auto: false }), target('b')] })
  r.ask('u1', 'build')
  assert.equal(r.end({}), true)
  assert.ok(r.limits.goesOn('s'))
  await tick()
  assert.deepEqual(r.log.moves, ['b'])
  assert.equal(r.log.sent.length, 1)
  assert.equal(r.log.ends, 0)
  assert.ok(r.log.notices[0].includes('B'))
})

test('on: the next account hits its limit too; the work goes on with the same open messages', async () => {
  const r = rig({ auto: true, targets: [target('b', { keeps: 'brief' })] })
  r.ask('u1', 'the job')
  r.end({})
  await tick()
  assert.ok(r.limits.isEmpty('a'))
  r.end({})
  await tick()
  assert.equal(r.log.sent.length, 2)
  assert.ok(r.log.sent[1].prompt.includes('the job') && !r.log.sent[1].prompt.includes('[Jolty: the last turn of this conversation stopped before it was done, because its account reached the usage limit. You take the work over now.]\n\n[Jolty'))
})

test('on: a place that fails is passed over; with none left the chat ends its turn and waits for the reset', async () => {
  const at = Date.now() + HOUR
  const r = rig({ auto: true, targets: [target('b')], failMove: ['b'] })
  r.ask('u1', 'x')
  r.end({ resetsAt: at })
  await tick()
  assert.equal(r.log.ends, 1)
  assert.equal(r.log.plans.get('s'), at + RESET_MARGIN_MS)
  assert.equal(r.meta.limit?.resumeAt, at + RESET_MARGIN_MS)
  assert.equal(r.log.sent.length, 0)
})

test('an engine that reports the same stop twice does not start a second move', async () => {
  const r = rig({ auto: true, targets: [target('b')] })
  let open!: () => void
  r.state.gate = new Promise((ok) => (open = ok))
  r.ask('u1', 'x')
  assert.equal(r.end({}), true)
  await tick()
  assert.equal(r.end({}), true)
  open()
  await tick()
  assert.deepEqual(r.log.moves, ['b'])
  assert.equal(r.log.sent.length, 1)
  assert.equal(r.log.ends, 0)
})

test('Stop while it is being moved: nothing is sent, the card stays', async () => {
  const r = rig({ auto: true, targets: [target('b')] })
  let open!: () => void
  r.state.gate = new Promise((ok) => (open = ok))
  r.ask('u1', 'x')
  r.end({})
  await tick()
  r.state.stops++
  open()
  await tick()
  assert.equal(r.log.sent.length, 0)
  assert.ok(r.meta.limit)
})

test('a stop by the user, a finished turn and a compaction are not limit stops', () => {
  const r = rig({ auto: true })
  r.ask('u1', 'x')
  assert.equal(r.end({}, true), false)
  assert.equal(r.meta.limit, undefined)
  r.ask('u2', 'x')
  r.limits.hit('s')
  r.limits.progress('s')
  assert.equal(r.end(), false)
  assert.equal(r.meta.limit, undefined, 'the model answered after all')
  r.limits.compactOnly('s')
  assert.equal(r.end({}), false)
  assert.equal(r.meta.limit, undefined)
})

test('at the reset the same account goes on; a limit that is still there puts it off without spending a message', async () => {
  const soon = Date.now() + HOUR
  const r = rig()
  r.ask('u1', 'x')
  r.end({ resetsAt: soon })
  r.limits.resumeAtReset('s', true)
  assert.equal(r.log.plans.size, 1)
  r.state.refresh = { profileId: 'a', updatedAt: 0, windows: [{ label: '7 zile', usedPercent: 100, resetsAt: soon + 9 * HOUR }] }
  await r.limits.resume('s')
  assert.equal(r.log.sent.length, 0)
  assert.equal(r.log.plans.get('s'), soon + 9 * HOUR + RESET_MARGIN_MS)
  r.state.refresh = undefined
  await r.limits.resume('s')
  assert.equal(r.log.sent.length, 1)
  assert.deepEqual(r.log.moves, [])
  assert.equal(r.log.plans.size, 0)
  await r.limits.resume('s')
  assert.equal(r.log.sent.length, 1, 'once')
})

test('the user writes before the reset: the plan is off, unless that message hits the limit too', async () => {
  const r = rig()
  r.ask('u1', 'x')
  r.end({ resetsAt: Date.now() + HOUR })
  r.limits.resumeAtReset('s', true)
  r.ask('u2', 'y')
  assert.equal(r.log.plans.size, 0)
  r.end({ resetsAt: Date.now() + HOUR })
  await tick()
  assert.equal(r.log.plans.size, 1, 'it still wants to go on at the reset')
  assert.deepEqual(r.meta.limit?.asks?.map((a) => a.id), ['u1', 'u2'])
  r.ask('u3', 'z')
  r.end()
  r.ask('u4', 'z')
  r.end({ resetsAt: Date.now() + HOUR })
  await tick()
  assert.equal(r.log.plans.size, 0, 'an answered turn settles it')
  assert.deepEqual(r.meta.limit?.asks?.map((a) => a.id), ['u4'])
})

test('taken off the Scheduled page, or taken elsewhere by hand: no second copy starts', async () => {
  const r = rig()
  r.ask('u1', 'x')
  r.end({ resetsAt: Date.now() + HOUR })
  r.limits.resumeAtReset('s', true)
  r.limits.unscheduled('s')
  assert.equal(r.meta.limit?.resumeAt, undefined)
  r.limits.leave('s')
  await r.limits.resume('s')
  await r.limits.continueNow('s', target('b'))
  assert.equal(r.log.sent.length, 0)
})
