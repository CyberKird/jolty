import { sessionStep } from '../src/shared/session-steps'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChatItem } from '../src/shared/types'
import { FOLD_AFTER, cardLive, currentTool, stepRuns, toolLabel } from '../src/shared/steps'
import { findMatches } from '../src/shared/find'
import { keepSameMarks, planAnchor, planMarks } from '../src/shared/plan-marks'

type Tool = Extract<ChatItem, { kind: 'tool' }>
const tool = (id: string, status: Tool['status'] = 'done', name = 'Bash'): ChatItem => ({ kind: 'tool', id, name, title: `$ ${id}`, status, command: id })
const think = (id: string): ChatItem => ({ kind: 'reasoning', id, text: id })
const say = (id: string): ChatItem => ({ kind: 'assistant', id, text: id })
const user = (id: string): ChatItem => ({ kind: 'user', id, text: id })

test('every batch of tool calls folds into one card, even a single call', () => {
  assert.equal(FOLD_AFTER, 0)
  assert.equal(stepRuns([user('u'), say('x')]).runs.length, 0)
  assert.deepEqual(stepRuns([user('u'), tool('a')]).runs, [{ from: 1, to: 1, id: 'a', tools: 1, last: true }])
  const { runs, runOf } = stepRuns([user('u'), tool('a'), tool('b'), tool('c'), tool('d')])
  assert.deepEqual(runs, [{ from: 1, to: 4, id: 'a', tools: 4, last: true }])
  assert.equal(runOf[0], undefined)
  assert.equal(runOf[2], runs[0])
})

test('thinking between the calls is inside the run, thinking at its ends stays outside', () => {
  const items = [user('u'), think('t0'), tool('a'), think('t1'), tool('b'), tool('c'), think('t2'), tool('d'), think('t3')]
  const { runs, runOf } = stepRuns(items)
  assert.equal(runs.length, 1)
  assert.deepEqual([runs[0].from, runs[0].to, runs[0].tools], [2, 7, 4])
  assert.equal(runOf[1], undefined)
  assert.equal(runOf[3], runs[0])
  assert.equal(runOf[8], undefined)
  // only thinking follows: this is where the model works now
  assert.equal(runs[0].last, true)
})

test('an answer, a user message or a notice ends a run; each run counts on its own', () => {
  const items = [user('u'), tool('a'), tool('b'), tool('c'), tool('d'), say('x'), tool('e'), tool('f'), tool('g'), tool('h'), tool('i'), user('u2'), tool('j'), tool('k')]
  const { runs } = stepRuns(items)
  assert.deepEqual(runs.map((r) => [r.id, r.tools, r.last]), [['a', 4, false], ['e', 5, false], ['j', 2, true]])
  const split = [tool('a'), tool('b'), { kind: 'notice', id: 'n', text: '', level: 'info' } as ChatItem, tool('c'), tool('d')]
  assert.deepEqual(stepRuns(split).runs.map((r) => [r.id, r.tools]), [['a', 2], ['c', 2]])
})

test('the id of a growing run does not change, so its open or closed choice sticks', () => {
  const grow = [user('u'), tool('a'), tool('b'), tool('c'), tool('d')]
  const before = stepRuns(grow).runs[0].id
  const after = stepRuns([...grow, tool('e'), tool('f')]).runs[0]
  assert.equal(after.id, before)
  assert.equal(after.tools, 6)
})

test('the current tool is the running one, else the last', () => {
  const items = [tool('a'), tool('b', 'running'), tool('c'), tool('d')]
  const run = stepRuns(items).runs[0]
  assert.equal(currentTool(items, run)?.id, 'b')
  const done = [tool('a'), tool('b'), tool('c'), tool('d')]
  assert.equal(currentTool(done, stepRuns(done).runs[0])?.id, 'd')
})

test('tool names read plainly', () => {
  assert.equal(toolLabel('Bash'), 'Bash')
  assert.equal(toolLabel('mcp__jolty-browser__browser_click'), 'browser click')
  assert.equal(toolLabel('mcp__Roblox_Studio__execute_luau'), 'execute luau')
})

test('the find still sees the commands of folded steps: it searches the transcript, not the page', () => {
  const items = [user('u'), tool('npm-test'), tool('b'), tool('c'), tool('d')]
  assert.equal(stepRuns(items).runs.length, 1)
  assert.deepEqual(findMatches(items, 'npm-test'), [{ item: 1, nth: 0 }, { item: 1, nth: 1 }])
})

const todo = (id: string, todos: { content: string; status: string }[]): ChatItem => ({ kind: 'tool', id, name: 'TodoWrite', title: 'Plan', status: 'done', input: { todos } })

test('the task list sits where its turn first published it and keeps how that turn ended', () => {
  const items = [
    user('u1'), say('a1'),
    todo('p1', [{ content: 'A', status: 'in_progress' }, { content: 'B', status: 'pending' }]),
    tool('x1'),
    todo('p2', [{ content: 'A', status: 'completed' }, { content: 'B', status: 'in_progress' }]),
    say('a2'),
    user('u2'), say('a3'),
    user('u3'), say('a4'),
    todo('p3', [{ content: 'A', status: 'completed' }, { content: 'B', status: 'completed' }])
  ]
  const marks = planMarks(items)
  assert.deepEqual(marks.map((m) => [m.at, m.id]), [[2, 'p1'], [10, 'p3']])
  assert.deepEqual(marks[0].steps.map((s) => s.status), ['done', 'active'])
  assert.deepEqual(marks[1].steps.map((s) => s.status), ['done', 'done'])
})

test('an unchanged list keeps its objects, so streaming text does not redraw it', () => {
  const items = [user('u'), todo('p', [{ content: 'A', status: 'pending' }]), say('a')]
  const first = planMarks(items)
  assert.equal(keepSameMarks(first, planMarks([...items, say('b')])), first)
  const moved = keepSameMarks(first, planMarks([user('u'), todo('p', [{ content: 'A', status: 'completed' }])]))
  assert.notEqual(moved, first)
})

test('task list calls are drawn as the list, so they are not steps and find skips them', () => {
  const plan = tool('p', 'done', 'TodoWrite')
  assert.equal(stepRuns([user('u'), plan, say('x')]).runs.length, 0, 'a batch of nothing but plan calls is no card')
  assert.equal(stepRuns([user('u'), plan, tool('a'), tool('b'), tool('c')]).runs[0].tools, 3, 'the plan call does not count as a step')
  const { runs } = stepRuns([user('u'), tool('a'), plan, tool('b'), tool('c'), tool('d')])
  assert.equal(runs[0].tools, 4)
  assert.equal(currentTool([plan, tool('a'), tool('z', 'done', 'TaskUpdate')], { from: 0, to: 2, id: 'p', tools: 1, last: true })?.id, 'a')
  assert.equal(findMatches([plan], '$ p').length, 0)
})

test('a list with no calls in the transcript hangs under the first item of its turn that saw it', () => {
  const items = [user('u1'), say('a1'), say('a2')]
  assert.equal(planAnchor(items, undefined), 'a2')
  assert.equal(planAnchor([...items, tool('t')], 'a2'), 'a2')
  assert.equal(planAnchor([...items, user('u2'), say('a3')], 'a2'), 'a3')
  assert.equal(planAnchor([], 'old'), 'old')
})

test('a card stays live (its arc turns) while the agent works on it, thinking after it included', () => {
  // a tool runs: live
  let items = [user('u'), tool('a'), tool('b', 'running')]
  let run = stepRuns(items).runs[0]
  assert.equal(cardLive(items, run, true), true)
  // the model thinks after the card, the thinking line shows: still live (the arc does not hold still any more)
  items = [user('u'), tool('a'), tool('b'), think('t')]
  run = stepRuns(items).runs[0]
  assert.equal(cardLive(items, run, true), true)
  // thinking that has no text yet (a pending placeholder) is still thinking after the card
  items = [user('u'), tool('a'), tool('b'), { kind: 'reasoning', id: 'p', text: '' }]
  run = stepRuns(items).runs[0]
  assert.equal(cardLive(items, run, true), true)
  // an empty assistant item after the card while one of its calls still runs: live, the call is not finished
  items = [user('u'), tool('a', 'running'), { kind: 'assistant', id: 'e', text: '' }]
  run = stepRuns(items).runs[0]
  assert.equal(cardLive(items, run, true), true)
  // the answer started after the card and its calls are done: finished (the check)
  items = [user('u'), tool('a'), tool('b'), say('done')]
  run = stepRuns(items).runs[0]
  assert.equal(cardLive(items, run, true), false)
  // the turn ended: never live, whatever follows
  items = [user('u'), tool('a', 'running'), think('t')]
  run = stepRuns(items).runs[0]
  assert.equal(cardLive(items, run, false), false)
})

test('session tools say which conversation and what was sent, whatever the engine calls them', () => {
  const call = (name: string, input: unknown, more: object = {}) => sessionStep({ kind: 'tool', id: 't', name, title: name, status: 'done', input, ...more } as never)
  const id = '0f3a2c44-1111-2222-3333-444455556666'
  const sent = { tool: 'send_to_session', ids: [id], prompt: 'Run the tests' }
  assert.deepEqual(call('mcp__jolty__send_to_session', { id, message: ' Run the tests ' }), sent)
  assert.deepEqual(call('jolty/send_to_session', { id, message: 'Run the tests' }), sent)
  // OpenCode and Hermes put the name in the title, the name is only the kind of tool
  assert.deepEqual(call('other', { id, message: 'Run the tests' }, { title: 'jolty_send_to_session' }), sent)
  assert.deepEqual(call('mcp__jolty__start_session', { title: 'Docs', brief: 'Write them' }, { output: `Started "Docs" (id: ${id}). Its own worktree.` }), { tool: 'start_session', ids: [id], title: 'Docs', prompt: 'Write them' })
  assert.deepEqual(call('mcp__jolty__start_session', { title: 'Docs', brief: 'Write them' }), { tool: 'start_session', ids: [], title: 'Docs', prompt: 'Write them' })
  assert.deepEqual(call('mcp__jolty__wait_for_sessions', {}), { tool: 'wait_for_sessions', ids: [] })
  assert.deepEqual(call('jolty/close_session', { id }), { tool: 'close_session', ids: [id], prompt: undefined })
  assert.equal(call('mcp__jolty__ledger_read', {}), undefined)
  assert.equal(call('mcp__other__send_to_session', { id }), undefined)
  assert.equal(call('Bash', { command: 'jolty send_to_session' }), undefined)
})
