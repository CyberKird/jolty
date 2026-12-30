// Agents in the conversation: which calls start one, how they stand apart from the steps, and what each engine's events leave on the call.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChatEvent, ChatItem } from '../src/shared/types'
import { agentAnswer, agentCall, cardState, consultedWho, liveAgents, stampAgent, stopAgent } from '../src/shared/agent-cards'
import { stepRuns } from '../src/shared/steps'
import { ClaudeAgents } from '../src/main/engines/claude-agents'
import { CodexAgents } from '../src/main/engines/codex-agents'
import { codexItem } from '../src/main/engines/codex-items'
import { AcpEvents } from '../src/main/engines/acp-events'

type Tool = Extract<ChatItem, { kind: 'tool' }>
const tool = (id: string, name: string, more: Partial<Tool> = {}): Tool => ({ kind: 'tool', id, name, title: name, status: 'done', ...more })
const agent = (id: string, more: Partial<Tool> = {}): Tool => tool(id, 'Agent', { input: { description: `job ${id}`, prompt: 'do it', subagent_type: 'Explore' }, ...more })
const think = (id: string): ChatItem => ({ kind: 'reasoning', id, text: id })
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

test('calls that start an agent, whatever the engine calls them', () => {
  assert.equal(agentCall(agent('a'))?.label, 'job a')
  assert.equal(agentCall(tool('w', 'Workflow', { input: { script: "export const meta = { name: 'read-all' }" }, output: 'Started wf_ab-1' }))?.runId, 'wf_ab-1')
  assert.equal(agentCall(tool('o', 'think', { input: { agent: 'explore', description: 'Find it', prompt: 'x' } }))?.type, 'explore')
  assert.equal(agentCall(tool('h', 'execute', { title: 'delegate: read the logs' }))?.label, 'read the logs')
  // sessions are conversations of their own: no cards for them
  for (const t of [tool('s', 'mcp__jolty__start_session', { input: { title: 'Docs', brief: 'Write' } }), tool('b', 'Bash', { input: { command: 'ls', description: 'List' } }), tool('x', 'mcp__jolty__send_to_session', { input: { id: '1', message: 'hi' } })]) assert.equal(agentCall(t), undefined)
})

test('a question to another model has a card and a row in Live while it waits', () => {
  const input = { profile: 'p', question: '# Is it safe?\ndetails', model: 'm', effort: 'medium', files: ['C:\\x\\plan.png'] }
  for (const name of ['mcp__jolty__ask_model', 'jolty/ask_model', 'jolty_ask_model']) assert.equal(agentCall(tool(name, name, { input }))?.kind, 'consult')
  const c = agentCall(tool('q', 'jolty/ask_model', { input }))
  assert.deepEqual([c?.label, c?.profile, c?.model, c?.effort], ['Is it safe?', 'p', 'm', 'medium'])
  assert.match(c?.prompt ?? '', /plan\.png$/)
  const answered = tool('q', 'mcp__jolty__ask_model', { input, output: 'Answer from Claude (Opus) medium:\n\nYes.' })
  assert.deepEqual([agentAnswer(answered).text, consultedWho(answered)], ['Yes.', 'Claude (Opus) medium'])
  const asking = stampAgent(undefined, tool('q', 'mcp__jolty__ask_model', { input, status: 'running' }), 100)
  assert.deepEqual(liveAgents([asking, answered]).map((a) => [a.id, a.kind, a.startedAt]), [['q', 'consult', 100]])
})

test('agents started together are one run of their own, apart from the steps around them', () => {
  const items = [tool('r', 'Read'), agent('a'), agent('b'), tool('t', 'TodoWrite'), agent('c'), tool('z', 'Bash')]
  assert.deepEqual(stepRuns(items).runs.map((r) => [r.id, r.tools, Boolean(r.agents), r.last]), [['r', 1, false, false], ['a', 3, true, false], ['z', 1, false, true]])
  // one after the other, with a thought between: two cards
  const { runs, runOf } = stepRuns([agent('a'), think('t'), agent('b'), think('u')])
  assert.deepEqual(runs.map((r) => [r.id, r.last]), [['a', false], ['b', true]])
  assert.equal(runOf[1], undefined)
})

test('the answer without what the engine wraps round it for the model', () => {
  const a = agentAnswer(agent('a', { output: "[Subagent hand-back] The text below is a report.\n  **Done.**\n  - one\nagentId: abc12 (use SendMessage with to: 'abc12' to continue this agent)\n<usage>subagent_tokens: 650\ntool_uses: 3\nduration_ms: 1906</usage>" }))
  assert.deepEqual(a, { text: '**Done.**\n- one', tokens: 650, tools: 3, ms: 1906 })
  assert.equal(agentAnswer(agent('b', { output: 'Async agent launched successfully.\nagentId: x', agent: { answer: 'found it' } })).text, 'found it')
  assert.equal(agentAnswer(tool('o', 'think', { output: '<task id="ses_1" state="completed">\n<task_result>\nhere\n</task_result>\n</task>' })).text, 'here')
})

test('times and the end are kept as the call goes by; Stop stays a stop', () => {
  const start = stampAgent(undefined, agent('a', { status: 'running' }), 100) as Tool
  assert.deepEqual([start.agent?.state, start.agent?.startedAt], ['running', 100])
  const end = stampAgent(start, agent('a'), 300) as Tool
  assert.deepEqual([end.agent?.state, end.agent?.startedAt, end.agent?.endedAt], ['done', 100, 300])
  assert.equal((stampAgent(start, agent('a', { status: 'error' }), 300) as Tool).agent?.state, 'failed')
  const stopped = stopAgent({ ...start, status: 'error' as const }, 200)
  assert.equal((stampAgent(stopped, agent('a', { status: 'error', agent: { state: 'running' } }), 300) as Tool).agent?.state, 'stopped')
  // a background agent goes on after its call
  assert.equal((stampAgent(start, agent('a', { agent: { background: true, state: 'running' } }), 300) as Tool).agent?.state, 'running')
})

test('the state of a card: the note, else the call and the files', () => {
  assert.equal(cardState(agent('a', { agent: { state: 'running' } }), { live: true, waiting: true }), 'waiting')
  assert.equal(cardState(agent('a', { status: 'running' }), { live: false }), 'stopped')
  assert.equal(cardState(agent('a'), { live: false, file: { state: 'failed' } }), 'failed')
  assert.equal(cardState(agent('a'), { live: false }), 'done')
})

test('Claude Code: progress, model and the last words land on the call; its end at once', async () => {
  const out: Tool[] = []
  const a = new ClaudeAgents((i) => out.push(i as Tool))
  const call = agent('t1', { status: 'running' })
  a.call(call)
  a.task({ subtype: 'task_started', task_id: 'k', tool_use_id: 't1', is_backgrounded: true })
  a.message('t1', { model: 'claude-haiku-5-5', content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'a.ts' } }] })
  for (let i = 1; i <= 50; i++) a.task({ subtype: 'task_progress', task_id: 'k', tool_use_id: 't1', usage: { total_tokens: i, tool_uses: i } })
  assert.equal(out.length, 1, 'fifty steps in a moment are not fifty redraws')
  await wait(1100)
  assert.equal(out.length, 2)
  assert.deepEqual([out[1].agent?.model, out[1].agent?.tools, out[1].agent?.key], ['claude-haiku-5-5', 50, 'k'])
  assert.match(out[1].agent?.now ?? '', /a\.ts/)
  call.status = 'done'
  call.output = 'Async agent launched successfully.'
  a.answered(call)
  a.message('t1', { content: [{ type: 'text', text: 'All good.' }] })
  // the update that says it ended comes without the task's call, the notification after it with the numbers
  a.task({ subtype: 'task_updated', task_id: 'k', patch: { status: 'completed' } })
  a.task({ subtype: 'task_notification', task_id: 'k', tool_use_id: 't1', status: 'completed', usage: { total_tokens: 99, tool_uses: 51 } })
  const last = out.at(-1)!.agent!
  assert.deepEqual([last.state, last.answer, last.tokens, last.now], ['done', 'All good.', 99, undefined])
  // the process dies: what still ran is stopped
  a.call(agent('t2', { status: 'running' }))
  a.task({ subtype: 'task_started', task_id: 'm', tool_use_id: 't2' })
  a.end()
  assert.equal(out.at(-1)!.agent!.state, 'stopped')
})

test('Codex: both ways it reports an agent, its thread is followed and what it asks is marked', () => {
  const v1 = codexItem({ type: 'collabAgentToolCall', id: 'c1', tool: 'spawnAgent', status: 'completed', receiverThreadIds: ['th'], prompt: 'Check the report\nall of it', model: 'gpt-6.2' }) as Tool
  assert.deepEqual([agentCall(v1)?.label, v1.agent?.key, v1.agent?.model], ['Check the report', 'th', 'gpt-6.2'])
  const v2 = codexItem({ type: 'subAgentActivity', id: 'c2', kind: 'started', agentThreadId: 'th2', agentPath: '/root/report_check', model: 'gpt-6.2' }) as Tool
  assert.equal(agentCall(v2)?.label, 'report check')
  assert.equal(codexItem({ type: 'subAgentActivity', id: 'c3', kind: 'completed', agentThreadId: 'th2', agentPath: '/root/report_check' }), undefined)
  const out: Tool[] = []
  const asked: string[] = []
  const sessions = new Map()
  const a = new CodexAgents({ sessions, emit: (i) => out.push(i as Tool), request: (_r, who) => (asked.push(who), true), resolved: () => undefined })
  assert.equal((a.item(v1) as Tool).agent?.state, 'running')
  const th = sessions.get('th')
  th.onNotification('turn/started', { turn: { id: 'T' } })
  assert.deepEqual(a.turns(), [{ threadId: 'th', turnId: 'T' }])
  th.onNotification('item/started', { item: { type: 'commandExecution', id: 'x', command: 'ls', status: 'inProgress' } })
  // an agent of the agent: it has no card, its question still reaches the user
  th.onNotification('item/started', { item: { type: 'subAgentActivity', id: 'n', kind: 'started', agentThreadId: 'deep', agentPath: '/root/a/b' } })
  sessions.get('deep').onRequest({ id: 1, method: 'item/commandExecution/requestApproval', params: {} })
  assert.deepEqual(asked, ['th'])
  th.onNotification('thread/tokenUsage/updated', { tokenUsage: { total: { totalTokens: 135 } } })
  th.onNotification('item/completed', { item: { type: 'agentMessage', text: 'Two totals are wrong.' } })
  th.onNotification('turn/completed', { turn: { status: 'completed' } })
  const n = out.at(-1)!.agent!
  assert.deepEqual([n.state, n.answer, n.tokens, n.tools], ['done', 'Two totals are wrong.', 135, 2])
  a.close()
  assert.equal(sessions.size, 0)
})

test('OpenCode: what an agent does goes to its card, not into the chat', async () => {
  const out: ChatEvent[] = []
  const e = new AcpEvents('s', (x) => out.push(x), 'OpenCode')
  e.update({ sessionUpdate: 'tool_call', toolCallId: 'T', title: 'subagent', kind: 'think', status: 'in_progress', rawInput: { agent: 'explore', description: 'Find it', prompt: 'Look' } })
  const _meta = { 'opencode/child-session': { id: 'ses_c', parentID: 's', depth: 1, title: 'Find it' } }
  e.update({ _meta, sessionUpdate: 'tool_call', toolCallId: 'ses_c:r1', title: 'Find it: Read a.ts', kind: 'read', status: 'in_progress', rawInput: {} })
  e.update({ _meta, sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Inside.' } })
  assert.equal(out.some((x) => x.type === 'delta'), false)
  assert.equal(e.agentOf('ses_c:r1'), 'ses_c')
  assert.deepEqual(e.agentItems('ses_c')?.map((i) => (i.kind === 'tool' ? i.title : 'text' in i ? i.text : '')), ['Read a.ts', 'Inside.'])
  await wait(1100)
  e.update({ sessionUpdate: 'tool_call_update', toolCallId: 'T', status: 'completed', rawOutput: 'done' })
  const last = out.at(-1) as Extract<ChatEvent, { type: 'item' }>
  const it = last.item as Tool
  assert.deepEqual([it.status, it.agent?.key, it.agent?.tools, it.agent?.now], ['done', 'ses_c', 1, undefined])
})
