import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChatEvent, ChatItem } from '../src/shared/types'
import { inboxOf, needsYou, newsIds, outcomeOf, questionIn, seenWith, type TurnOutcome } from '../src/shared/inbox'
import { Outcomes, type OutcomeFile } from '../src/main/outcomes'

const user = (id: string, extra = {}): ChatItem => ({ kind: 'user', id, text: 'go', ...extra })
const say = (id: string, text: string): ChatItem => ({ kind: 'assistant', id, text })
const edit = (id: string, path: string, diff = '+a\n+b\n-c'): ChatItem => ({ kind: 'tool', id, name: 'Edit', title: path, status: 'done', diffs: [{ path, kind: 'update', diff }] })
const notice = (id: string, text: string, level: 'info' | 'warn' | 'error'): ChatItem => ({ kind: 'notice', id, text, level })

test('a question at the end of an answer is found, in any language', () => {
  assert.equal(questionIn('Done with the schema.\n\nShould I run the migration on production?'), 'Should I run the migration on production?')
  assert.equal(questionIn('Am două variante. Pe care o alegi?\n\n1. Redis\n2. Postgres'), 'Pe care o alegi?')
  assert.equal(questionIn('**Vrei să public versiunea 0.44.0 acum?**'), 'Vrei să public versiunea 0.44.0 acum?')
  assert.equal(questionIn('準備ができました。公開しますか？'), '公開しますか？')
  assert.equal(questionIn('Totul e gata. Aștept acordul tău pentru publicare.'), 'Aștept acordul tău pentru publicare.')
  assert.equal(questionIn('The build passes. I need your approval before I delete the branch.'), 'I need your approval before I delete the branch.')
})

test('what only looks like a question is not one', () => {
  for (const text of [
    'All tests pass.',
    'Fixed. Anything else?',
    'Gata. Te mai pot ajuta cu altceva?',
    'See https://example.com/search?q=1 for the list.',
    'The query is `select ?` now.',
    'Done:\n```js\nconst a = b ? c : d\n// why?\n```',
    '> Should we do it?\n\nYes, it is done.',
    `Why did it fail? The cache was stale.\n\n${Array.from({ length: 8 }, (_, i) => `- step ${i} done`).join('\n')}`,
    ''
  ])
    assert.equal(questionIn(text), '', text)
})

test('outcome: files since the user last looked, over several turns', () => {
  const first = [user('u1'), edit('t1', 'C:\\p\\src\\a.ts'), say('a1', 'Started two sessions.')]
  const o1 = outcomeOf(first, 'C:/p', 10)
  assert.deepEqual([o1.files, o1.add, o1.del, o1.names, o1.from, o1.end], [1, 2, 1, ['src/a.ts'], 'u1', undefined])
  // woken by its sessions while nobody looked: both turns count
  const second = [...first, user('u2', { auto: true }), edit('t2', 'C:/p/b.ts'), edit('t3', 'C:/p/b.ts'), say('a2', 'All merged.')]
  const o2 = outcomeOf(second, 'C:/p', 20, o1)
  assert.deepEqual([o2.files, o2.add, o2.from], [2, 6, 'u1'])
  // looked at in between: only the last turn is news
  assert.equal(outcomeOf(second, 'C:/p', 20).files, 1)
  // the user wrote again: what came before is not news
  const third = [...second, user('u3'), say('a3', 'No changes needed.')]
  assert.deepEqual([outcomeOf(third, 'C:/p', 30, o2).files, outcomeOf(third, 'C:/p', 30, o2).from], [undefined, 'u3'])
  assert.equal(outcomeOf([], 'C:/p', 1).at, 1)
})

test('outcome: failures and limits, also when the engine says idle', () => {
  assert.deepEqual(outcomeOf([user('u')], '', 1, undefined, { error: 'socket hang up' }), { at: 1, from: 'u', end: 'error', why: 'socket hang up' })
  assert.equal(outcomeOf([user('u')], '', 1, undefined, { error: '' }).end, 'error')
  assert.equal(outcomeOf([user('u'), notice('n', "You've hit your usage limit.", 'error')], '', 1).end, 'limit')
  // Claude: the notice, then a short answer that says the same, then idle
  const claude = [user('u'), notice('n', 'Ai atins limita abonamentului Claude pentru acest profil.', 'error'), say('a', "You've hit your limit · resets 3am")]
  assert.equal(outcomeOf(claude, '', 1).end, 'limit')
  // an error it got over is not a failure
  assert.equal(outcomeOf([user('u'), notice('n', 'Connector failed', 'error'), say('a', 'Done.')], '', 1).end, undefined)
  assert.equal(outcomeOf([user('u'), notice('n', 'Retry', 'warn'), say('a', 'Done.')], '', 1).end, undefined)
  assert.equal(outcomeOf([user('u'), say('a', 'Working'), notice('n', 'Claude s-a oprit: error_max_turns', 'warn')], '', 1).end, 'error')
  // a failed turn asks nothing
  assert.equal(outcomeOf([user('u'), say('a', 'Shall I go on?')], '', 1, undefined, { error: 'boom' }).asks, undefined)
  // the engine told Jolty about the limit and left no words in the chat
  assert.equal(outcomeOf([user('u'), say('a', 'Shall I go on?')], '', 1, undefined, { limit: true }).end, 'limit')
})

const sess = (id: string, createdAt: number, extra: { parentId?: string; archived?: boolean } = {}) => ({ id, createdAt, ...extra })
const o = (at: number, extra: Partial<TurnOutcome> = {}): TurnOutcome => ({ at, ...extra })

test('groups: waiting, decisions, stopped, finished; started sessions fold under their lead', () => {
  const ask = [{ id: 'p', title: 'rm', toolName: 'Bash', canAllowForSession: false }]
  const sessions = [sess('wait', 1), sess('dec', 2), sess('err', 3), sess('fin', 4), sess('old', 5), sess('run', 6), sess('lead', 7), sess('k1', 8, { parentId: 'lead' }), sess('k2', 9, { parentId: 'lead', }), sess('kbad', 10, { parentId: 'lead' }), sess('arch', 11, { archived: true })]
  const box = inboxOf({
    sessions,
    status: { run: 'running', wait: 'running' },
    permissions: { wait: ask },
    outcomes: { dec: o(5, { asks: 'Which?' }), err: o(6, { end: 'limit' }), fin: o(3), run: o(1), lead: o(9), k1: o(7, { asks: 'For the lead?' }), k2: o(8), kbad: o(8, { end: 'error' }), arch: o(4) }
  })
  assert.deepEqual(box.waiting.map((w) => w.session.id), ['wait'])
  assert.deepEqual(box.asks.map((e) => e.session.id), ['dec'])
  assert.deepEqual(box.stopped.map((e) => e.session.id), ['kbad', 'err'])
  assert.deepEqual(box.finished.map((e) => [e.session.id, e.kids.map((k) => k.id)]), [['lead', ['k1', 'k2']], ['fin', []]])
  assert.equal(box.running, 1)
  assert.equal(needsYou(box), 4)
  // a chat that goes on by itself at the reset is shown, but does not need anyone
  const planned = inboxOf({ sessions: [{ ...sess('p', 1), limit: { at: 1, profileId: 'x', resumeAt: 9 } }], status: {}, permissions: {}, outcomes: { p: o(1, { end: 'limit' }) } })
  assert.deepEqual([planned.stopped.length, needsYou(planned)], [1, 0])
  assert.deepEqual(newsIds(box.finished), ['lead', 'k1', 'k2', 'fin'])
})

test('sessions of a lead that was already looked at are still shown, under its name; a lead whose sessions work is not done', () => {
  const sessions = [sess('lead', 1), sess('k1', 2, { parentId: 'lead' }), sess('k2', 3, { parentId: 'lead' })]
  const base = { sessions, permissions: {} }
  const box = inboxOf({ ...base, status: {}, outcomes: { k1: o(2), k2: o(5) } })
  assert.deepEqual(box.finished.map((e) => [e.session.id, e.outcome.at, e.kids.length]), [['lead', 5, 2]])
  assert.equal(inboxOf({ ...base, status: { k2: 'running' }, outcomes: { lead: o(1), k1: o(2) } }).finished.length, 0)
  assert.equal(inboxOf({ ...base, status: { k2: 'running' }, outcomes: { lead: o(1, { asks: 'A or B?' }) } }).asks.length, 1)
  assert.deepEqual(seenWith('lead', sessions, { lead: o(1), k1: o(2), k2: o(3, { end: 'error' }) }), ['lead', 'k1'])
})

test('thousands of chats sort in a few milliseconds', () => {
  const sessions = Array.from({ length: 3000 }, (_, i) => sess(`s${i}`, i))
  const outcomes = Object.fromEntries(sessions.slice(0, 300).map((s) => [s.id, o(s.createdAt)]))
  const t = performance.now()
  for (let i = 0; i < 20; i++) inboxOf({ sessions, status: {}, permissions: {}, outcomes })
  const each = (performance.now() - t) / 20
  assert.ok(each < 25, `${each.toFixed(2)} ms`)
  console.log(`3000 chats, 300 results: ${each.toFixed(2)} ms`)
})

function host(file: OutcomeFile = { outcomes: {}, running: {} }, temps: string[] = []) {
  const sent: ChatEvent[] = []
  const h = { file, sent, load: () => structuredClone(h.file), save: (f: OutcomeFile) => void (h.file = structuredClone(f)), send: (e: ChatEvent) => void sent.push(e), sessions: () => [{ id: 'a' }, { id: 'b' }, { id: 'k', parentId: 'a' }], temporary: (id: string) => temps.includes(id) }
  return h
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const meta = (id: string, extra = {}) => ({ id, cwd: '/p', ...extra })

test('kept on disk across a restart; a turn cut off by the restart is told', async () => {
  const h = host()
  const one = new Outcomes(h, 5)
  one.started('a')
  one.started('b')
  one.ended(meta('b'), [user('u'), say('x', 'Which one?')])
  await wait(20)
  assert.equal(h.file.outcomes.b.asks, 'Which one?')
  assert.deepEqual(Object.keys(h.file.running), ['a'])
  // closing: the engines stop their turns, which is not an end anyone asked for
  one.close()
  one.ended(meta('a'), [user('u')])
  const two = new Outcomes(h, 5)
  assert.equal(two.list().a.end, 'cut')
  assert.equal(two.list().b.asks, 'Which one?')
  await wait(20)
  assert.deepEqual(h.file.running, {})
})

test('seen, stopped by the user, side chats and temporary chats', async () => {
  const h = host(undefined, ['b'])
  const all = new Outcomes(h, 5)
  all.ended(meta('a'), [user('u')])
  all.ended(meta('k'), [user('u')])
  all.ended(meta('b'), [user('u')])
  all.ended(meta('side', { sideOf: 'a' }), [user('u')])
  assert.deepEqual(Object.keys(all.list()).sort(), ['a', 'b', 'k'])
  await wait(20)
  assert.deepEqual(Object.keys(h.file.outcomes).sort(), ['a', 'k'], 'a temporary chat is never written')
  all.seen(['a'])
  assert.deepEqual(h.sent.at(-1), { type: 'outcomes', set: { a: null, k: null } })
  assert.deepEqual(Object.keys(all.list()), ['b'])
  const n = h.sent.length
  all.seen(['a'])
  assert.equal(h.sent.length, n, 'nothing to tell twice')
  all.ended(meta('b'), [user('u')], { stopped: true })
  assert.deepEqual(all.list(), {})
})

test('a damaged file is an empty list', () => {
  assert.deepEqual(new Outcomes(host([] as never)).list(), {})
  assert.deepEqual(new Outcomes(host({ outcomes: { a: 5, gone: { at: 1 } }, running: null } as never)).list(), {})
})
