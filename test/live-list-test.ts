import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChatItem } from '../src/shared/types'
import { Aim } from '../src/renderer/src/steady'
import { underLeads } from '../src/shared/organize'
import { attentionCount, liveGroups, liveRows, liveShown, nextAttention, stillListed, stillLive } from '../src/shared/live'
import { lastSnippet, rowSubtitle, runningTool, snippetOf } from '../src/shared/row-subtitle'
import { SHORTCUTS } from '../src/shared/shortcuts'

const sess = (id: string, createdAt: number, parentId?: string) => ({ id, parentId, createdAt })

test('next attention: waiting first, then finished, never the open one', () => {
  const rows = liveRows({
    sessions: [sess('a', 1), sess('b', 2), sess('c', 3), sess('d', 4)],
    status: { a: 'running' },
    permissions: { c: [{ id: 'p', title: 'Run npm test' } as never] },
    unseen: { b: true, d: true }
  })
  assert.deepEqual(rows.map((r) => [r.session.id, r.state]), [['c', 'waiting'], ['a', 'running'], ['b', 'done'], ['d', 'done']])
  assert.equal(nextAttention(rows, undefined)?.session.id, 'c')
  assert.equal(nextAttention(rows, 'c')?.session.id, 'b')
  assert.equal(nextAttention(rows, 'b')?.session.id, 'c')
  assert.equal(nextAttention(rows.filter((r) => r.state === 'running'), undefined), undefined)
  assert.equal(nextAttention([], 'x'), undefined)
  // the only one that needs the user is the open one: nothing to jump to
  assert.equal(nextAttention(rows.filter((r) => r.session.id === 'd'), 'd'), undefined)
})

test('a lead that waits for its running sessions stays in Live, above the sessions that work, with its sessions under it', () => {
  const rows = liveRows({
    sessions: [sess('lead', 1), sess('kid', 2, 'lead'), sess('solo', 3), sess('idle', 4)],
    status: { kid: 'running', solo: 'running' },
    permissions: {},
    unseen: { lead: true }
  })
  // the lead is not "done" while its sessions work, and it does not need the user
  assert.deepEqual(rows.map((r) => [r.session.id, r.state, r.depth]), [['lead', 'leading', 0], ['kid', 'running', 1], ['solo', 'running', 0]])
  assert.equal(attentionCount(rows), 0)
  assert.equal(nextAttention(rows, undefined), undefined)
  // once its sessions are idle the lead is an ordinary finished chat again, and nothing else holds it
  const after = liveRows({ sessions: [sess('lead', 1), sess('kid', 2, 'lead')], status: {}, permissions: {}, unseen: { lead: true } })
  assert.deepEqual(after.map((r) => [r.session.id, r.state]), [['lead', 'done']])
  // named "Lead agent" only while its sessions work, whatever the lead itself does
  assert.deepEqual(rows.filter((r) => r.lead).map((r) => r.session.id), ['lead'])
  assert.ok(liveRows({ sessions: [sess('lead', 1), sess('kid', 2, 'lead')], status: { lead: 'running', kid: 'running' }, permissions: {}, unseen: {} })[0].lead)
  assert.ok(!after[0].lead)
  // an answer the lead needs from the user still comes first
  const ask = liveRows({ sessions: [sess('lead', 1), sess('kid', 2, 'lead'), sess('solo', 3)], status: { kid: 'running', solo: 'running' }, permissions: { lead: [{ id: 'p', title: 'x' } as never] }, unseen: {} })
  assert.equal(ask[0].state, 'waiting')
})

test('started sessions stand folded under their chat, also a quiet one; one that waits lifts the whole group', () => {
  const sessions = [sess('solo', 1), sess('lead', 2), sess('k1', 3, 'lead'), sess('k2', 4, 'lead'), sess('gone', 5, 'removed')]
  const rows = liveRows({ sessions, status: { solo: 'running', k1: 'running', k2: 'running', gone: 'running' }, permissions: { k2: [{ id: 'p', title: 'x' } as never] }, unseen: {} })
  const groups = liveGroups(rows, sessions)
  assert.deepEqual(groups.map((g) => [g.session.id, g.state, g.kids.map((k) => k.session.id)]), [['lead', 'leading', ['k2', 'k1']], ['solo', 'running', []], ['gone', 'running', []]])
  assert.deepEqual(liveShown(groups, () => false).map((x) => x.id), ['lead', 'solo', 'gone'])
  assert.deepEqual(liveShown(groups, (id) => id === 'lead').map((x) => x.id), ['lead', 'k2', 'k1', 'solo', 'gone'])
  // the chat itself is quiet: it stands there for its session that ended
  const news = liveGroups(liveRows({ sessions, status: {}, permissions: {}, unseen: { k1: true } }), sessions)
  assert.deepEqual(news.map((g) => [g.session.id, g.state, g.kids.length]), [['lead', 'parent', 1]])
})

test('the conversation list keeps started sessions under their chat, except pinned ones and ones whose chat is gone or archived', () => {
  const l = [{ id: 'a' }, { id: 'b', parentId: 'a' }, { id: 'c', parentId: 'a', pinned: true }, { id: 'd', parentId: 'x' }, { id: 'e', archived: true }, { id: 'f', parentId: 'e' }]
  const { rest, kids } = underLeads(l)
  assert.deepEqual(rest.map((s) => s.id), ['a', 'c', 'd', 'e', 'f'])
  assert.deepEqual(kids.get('a')?.map((s) => s.id), ['b'])
})

test('attention count is waiting plus finished-unseen', () => {
  assert.equal(attentionCount([]), 0)
  assert.equal(attentionCount([{ state: 'running' }, { state: 'waiting' }, { state: 'done' }, { state: 'done' }]), 3)
  assert.equal(attentionCount([{ state: 'running' }]), 0)
})

test('snippet is the first line as plain text', () => {
  assert.equal(snippetOf('**Done.** I fixed the [login bug](http://x) in `auth.ts`.\n\nMore text'), 'Done. I fixed the login bug in auth.ts.')
  assert.equal(snippetOf('# Summary\nAll good'), 'Summary')
  assert.equal(snippetOf('- first item\n- second'), 'first item')
  assert.equal(snippetOf('```ts\nconst a = 1\n```\nThen I ran it'), 'Then I ran it')
  assert.equal(snippetOf('---\n\nHello   there'), 'Hello there')
  assert.equal(snippetOf(''), '')
  assert.equal(snippetOf('```\nonly code\n```'), '')
  const long = snippetOf('x'.repeat(500))
  assert.equal(long.length, 140)
  assert.ok(long.endsWith('…'))
})

const items: ChatItem[] = [
  { kind: 'user', id: 'u', text: 'hi' },
  { kind: 'assistant', id: 'a1', text: 'Earlier answer' },
  { kind: 'tool', id: 't1', name: 'Bash', title: 'Run tests', status: 'done' },
  { kind: 'tool', id: 't2', name: 'Read', title: 'Read App.tsx', status: 'running' },
  { kind: 'assistant', id: 'a2', text: '   \n' }
]

test('last snippet skips empty answers; running tool is the last one still running', () => {
  assert.equal(lastSnippet(items), 'Earlier answer')
  assert.equal(lastSnippet([]), '')
  assert.equal(runningTool(items), 'Read App.tsx')
  assert.equal(runningTool(items.slice(0, 3)), '')
})

test('row subtitle by state', () => {
  assert.equal(rowSubtitle({ state: 'waiting', permission: 'Run rm', step: 's', snippet: 'old' }), 'Run rm')
  assert.equal(rowSubtitle({ state: 'running', step: 'Write tests', tool: 'Bash', snippet: 'old' }), 'Write tests')
  assert.equal(rowSubtitle({ state: 'running', tool: 'Bash', snippet: 'old' }), 'Bash')
  assert.equal(rowSubtitle({ state: 'running', snippet: 'old' }), '')
  assert.equal(rowSubtitle({ state: 'done', snippet: 'Fixed it' }), 'Fixed it')
  assert.equal(rowSubtitle({ state: undefined }), '')
})

test('the shortcut list has Ctrl+J and Ctrl+D once each', () => {
  for (const k of ['J', 'D']) assert.equal(SHORTCUTS.filter((s) => s.keys.join('+') === `Mod+${k}`).length, 1)
})

test('the lists keep their order while the user aims at one of their rows', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const aim = new Aim()
  let told = 0
  const off = aim.onRelease(() => told++)
  assert.equal(aim.held(), false)
  aim.moved()
  t.mock.timers.tick(2000)
  aim.moved()
  t.mock.timers.tick(2000)
  assert.equal(aim.held(), true, 'counted from the last move')
  assert.equal(told, 0)
  t.mock.timers.tick(600)
  assert.equal(aim.held(), false)
  assert.equal(told, 1, 'the lists are told once, so they show what waited')
  aim.press()
  t.mock.timers.tick(60_000)
  assert.equal(aim.held(), true, 'a button that is down holds for as long as it is')
  aim.lift()
  assert.equal(aim.held(), true, 'the click comes after the button is up')
  aim.release()
  assert.equal(aim.held(), false)
  assert.equal(told, 2)
  off()
  aim.release()
  assert.equal(told, 2)
})

test('what is held back: new rows and a new order, not what the user removed', () => {
  const row = (id: string, state: 'running' | 'done') => ({ session: { id }, state })
  const shown = [row('a', 'running'), row('b', 'done')]
  // a ended and left, c started: both wait
  assert.equal(stillLive(shown, [row('c', 'running'), row('b', 'done')]), shown)
  // b was opened or hidden: it goes at once
  assert.deepEqual(stillLive(shown, [row('c', 'running')]), [shown[0]])
  const list = [{ id: '1' }, { id: '2' }, { id: '3' }]
  assert.equal(stillListed(list, [{ id: '3' }, { id: '1' }, { id: '2' }, { id: '4' }]), list)
  assert.deepEqual(stillListed(list, [{ id: '3' }, { id: '1' }]), [{ id: '1' }, { id: '3' }])
  assert.deepEqual(stillListed(list, [{ id: '3', archived: true }, { id: '2' }, { id: '1' }]), [{ id: '1' }, { id: '2' }, { id: '3', archived: true }])
})
