// The agents panel's logic: the Workflow journal, the transcript of one agent read in pieces, the running/done/failed/stopped
// rules, grouping, and the disk reader with its path checks. Every fixture is synthetic (written here, in a temp folder).
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { agentState, groupByPhase, JournalReader, LineSplitter, modelBadge, oneLine, projectSlug, runCounts, sortAgents, sortRuns, STALE_MS } from '../src/shared/agents'
import type { AgentInfo, AgentRun } from '../src/shared/agents'
import { AgentTranscript } from '../src/main/agent-transcript'
import { AgentsReader } from '../src/main/agents'

const T0 = Date.parse('2026-01-02T10:00:00.000Z')
const ts = (s: number): string => new Date(T0 + s * 1000).toISOString()
const line = (o: unknown): string => JSON.stringify(o) + '\n'
const userText = (uuid: string, text: string, s = 0): string => line({ type: 'user', uuid, timestamp: ts(s), message: { role: 'user', content: text } })
const say = (uuid: string, content: unknown[], s = 0, stop: string | null = null): string => line({ type: 'assistant', uuid, timestamp: ts(s), message: { role: 'assistant', stop_reason: stop, content } })
const result = (uuid: string, toolId: string, text: string, s = 0, isError = false): string =>
  line({ type: 'user', uuid, timestamp: ts(s), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolId, content: [{ type: 'text', text }], is_error: isError }] } })

const agent = (over: Partial<AgentInfo>): AgentInfo => ({ id: 'a', label: 'a', state: 'running', order: 0, ...over })

test('the journal: started is running, result is done, failed is failed, a retry runs again', () => {
  const j = new JournalReader()
  j.push('{"type":"launched"}\n{"type":"started","key":"k1","agentId":"aaa1","label":"read:one","phase":"Read"}\n')
  j.push('{"type":"started","key":"k2","agentId":"bbb2","label":"read:two","phase":"Read"}\n{"type":"res')
  // a line cut in the middle waits for its end
  assert.equal(j.agents.get('aaa1')?.state, 'running')
  j.push('ult","key":"k1","agentId":"aaa1","result":{"type":"started","agentId":"zzz9"}}\n')
  j.push('{"type":"failed","key":"k2","agentId":"bbb2"}\nnot json\n{"type":"started","agentId":"../x","label":"bad"}\n')
  assert.equal(j.launched, true)
  assert.equal(j.agents.get('aaa1')?.state, 'done')
  assert.equal(j.agents.get('aaa1')?.label, 'read:one')
  assert.equal(j.agents.get('bbb2')?.state, 'failed')
  // types nested inside a result are not journal lines, and an id that is not plain letters and digits is ignored
  assert.equal(j.agents.has('zzz9'), false)
  assert.equal(j.agents.size, 2)
  j.push('{"type":"started","key":"k2","agentId":"bbb2","label":"read:two","phase":"Read"}\n')
  assert.equal(j.agents.get('bbb2')?.state, 'running')
  assert.deepEqual([...j.agents.values()].map((a) => a.order), [0, 1])
})

test('the state machine', () => {
  assert.equal(agentState({ journal: 'running', quietMs: 1000 }), 'running')
  assert.equal(agentState({ journal: 'done', quietMs: 1000 }), 'done')
  assert.equal(agentState({ journal: 'failed', finished: true, quietMs: 0 }), 'failed')
  // a workflow agent whose chat stopped long ago is not running any more
  assert.equal(agentState({ journal: 'running', quietMs: STALE_MS + 1 }), 'stopped')
  // Agent tool subagents: finished in their meta, or a final answer with nothing after it
  assert.equal(agentState({ finished: true, quietMs: 0 }), 'done')
  assert.equal(agentState({ ended: true, quietMs: 6000 }), 'done')
  assert.equal(agentState({ ended: true, quietMs: 1000 }), 'running')
  assert.equal(agentState({ ended: false, quietMs: 6000 }), 'running')
  assert.equal(agentState({ quietMs: STALE_MS + 1 }), 'stopped')
  // the journal wins over a final answer: a workflow agent is done only when its result is written
  assert.equal(agentState({ journal: 'running', ended: true, quietMs: 60_000 }), 'running')
})

test('rows: running first, phases in run order with counts, live runs first', () => {
  const list = [agent({ id: 'd', state: 'done', order: 0, phase: 'B' }), agent({ id: 'r', state: 'running', order: 3, phase: 'B' }), agent({ id: 'f', state: 'failed', order: 1, phase: 'B' }), agent({ id: 'x', state: 'done', order: 2, phase: 'A' })]
  assert.deepEqual(sortAgents(list).map((a) => a.id), ['r', 'f', 'd', 'x'])
  const run: AgentRun = { id: 'wf_1', kind: 'workflow', phases: ['A', 'B'], agents: list }
  const groups = groupByPhase(run)
  assert.deepEqual(groups.map((g) => [g.name, g.done, g.total, g.running, g.failed]), [['A', 1, 1, 0, 0], ['B', 1, 3, 1, 1]])
  assert.deepEqual(runCounts(run), { total: 4, done: 2, running: 1, failed: 1 })
  const old: AgentRun = { id: 'wf_old', kind: 'workflow', startedAt: 5, phases: [], agents: [agent({ state: 'done' })] }
  const newer: AgentRun = { id: 'wf_new', kind: 'workflow', startedAt: 9, phases: [], agents: [agent({ state: 'done' })] }
  const live: AgentRun = { id: 'wf_live', kind: 'workflow', startedAt: 1, phases: [], agents: [agent({ state: 'running' })] }
  assert.deepEqual(sortRuns([old, newer, live]).map((r) => r.id), ['wf_live', 'wf_new', 'wf_old'])
})

test('small helpers', () => {
  assert.equal(projectSlug('C:\\Cursor joltarise website'), 'C--Cursor-joltarise-website')
  assert.equal(projectSlug('/home/u/my.app'), '-home-u-my-app')
  assert.equal(oneLine('a\n  b\tc'), 'a b c')
  assert.equal(oneLine('x'.repeat(20), 10).length, 10)
  assert.equal(modelBadge('claude-opus-5-5'), 'Opus 5.5')
  assert.equal(modelBadge('haiku'), 'Haiku')
  assert.equal(modelBadge('claude-sonnet-5-5[1m]'), 'Sonnet 5.5')
  assert.equal(modelBadge(undefined), undefined)
  const s = new LineSplitter()
  assert.deepEqual(s.push('a\r\nb'), ['a'])
  assert.deepEqual(s.push('c\n\n'), ['bc'])
})

test('one agent transcript: prompt, thinking, text, tool calls and their results, in pieces', () => {
  const t = new AgentTranscript()
  const all =
    userText('u1', 'Read the three groups and sum them up', 0) +
    line({ type: 'attachment', uuid: 'x1', attachment: { type: 'skill_listing' } }) +
    line({ type: 'user', uuid: 'u0', timestamp: ts(1), message: { role: 'user', content: [{ type: 'text', text: '<system-reminder>\nrules</system-reminder>' }] } }) +
    say('m1', [{ type: 'thinking', thinking: 'First the group list.' }], 2) +
    say('m2', [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls groups' } }], 3, 'tool_use') +
    result('u2', 'toolu_1', 'one\ntwo\nthree', 4) +
    say('m3', [{ type: 'tool_use', id: 'toolu_2', name: 'Read', input: { file_path: 'C:/x/missing.txt' } }], 5, 'tool_use') +
    result('u3', 'toolu_2', 'File does not exist.', 6, true) +
    say('m4', [{ type: 'text', text: 'Three groups, two posts each.' }], 7, 'end_turn')
  // fed in awkward pieces: a line cut anywhere waits for the rest
  const cut = [17, 200, 201, 650, all.length]
  let at = 0
  for (const c of cut) {
    t.push(all.slice(at, c))
    at = c
  }
  assert.deepEqual(t.items.map((i) => i.kind), ['user', 'reasoning', 'tool', 'tool', 'assistant'])
  const [prompt, , bash, read] = t.items
  assert.equal(prompt.kind === 'user' && prompt.text, 'Read the three groups and sum them up')
  assert.equal(bash.kind === 'tool' && bash.status, 'done')
  assert.equal(bash.kind === 'tool' && bash.output, 'one\ntwo\nthree')
  assert.equal(read.kind === 'tool' && read.status, 'error')
  assert.equal(t.startedAt, T0)
  assert.equal(t.lastAt, T0 + 7000)
  assert.equal(t.ended, true)
  assert.equal(t.now, 'Three groups, two posts each.')
  assert.equal(t.nowKind, 'text')
})

test('revisions: only what changed since the last look comes back', () => {
  const t = new AgentTranscript()
  t.push(userText('u1', 'go') + say('m1', [{ type: 'tool_use', id: 'toolu_9', name: 'Bash', input: { command: 'sleep 1' } }], 1, 'tool_use'))
  const r1 = t.rev
  assert.equal(t.changed(0, 99, 0).length, 2)
  assert.equal(t.changed(0, 99, r1).length, 0)
  assert.equal(t.now, '$ sleep 1')
  assert.equal(t.ended, false)
  t.push(result('u2', 'toolu_9', 'slept', 2))
  // the tool row changed (its result came in), nothing new was added
  const ch = t.changed(0, 99, r1)
  assert.deepEqual(ch.map((c) => c.i), [1])
  assert.equal(ch[0].item.kind === 'tool' && ch[0].item.status, 'done')
  // a duplicate line is kept once; a huge result is cut
  t.push(userText('u1', 'go'))
  assert.equal(t.items.length, 2)
  t.push(say('m5', [{ type: 'tool_use', id: 'toolu_10', name: 'Bash', input: { command: 'cat big' } }], 3) + result('u5', 'toolu_10', 'z'.repeat(50_000), 4))
  const big = t.items[2]
  assert.ok(big.kind === 'tool' && big.output && big.output.length < 13_000)
})

// ---------------------------------------------------------------------------
// The disk reader, on a fake projects folder
// ---------------------------------------------------------------------------
const SID = '11111111-2222-3333-4444-555555555555'
function fakeProjects(): { root: string; config: string; cwd: string; sub: string; wf: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-agents-test-'))
  const config = path.join(root, 'claude')
  const cwd = 'C:\\work\\demo app'
  const sub = path.join(config, 'projects', projectSlug(cwd), SID, 'subagents')
  const wf = path.join(sub, 'workflows', 'wf_abc123-def')
  fs.mkdirSync(wf, { recursive: true })
  // an Agent tool subagent that finished, one still writing
  fs.writeFileSync(path.join(sub, 'agent-aplain1.jsonl'), userText('p1', 'Explore the repo', 0) + say('p2', [{ type: 'text', text: 'Found it.' }], 10, 'end_turn'))
  fs.writeFileSync(path.join(sub, 'agent-aplain1.meta.json'), JSON.stringify({ agentType: 'Explore', description: 'Find the config', model: 'claude-sonnet-5-5', finished: true }))
  fs.writeFileSync(path.join(sub, 'agent-aplain2.jsonl'), userText('q1', 'Write tests', 20) + say('q2', [{ type: 'tool_use', id: 'toolu_q', name: 'Bash', input: { command: 'npm test' } }], 21, 'tool_use'))
  fs.writeFileSync(path.join(sub, 'agent-aplain2.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'Write the tests', model: 'claude-opus-5-5' }))
  // a workflow: one done, one running, one failed, one started without a transcript yet
  const j = [
    { type: 'launched' },
    { type: 'started', key: 'k1', agentId: 'awf1', label: 'discover', phase: 'Discover' },
    { type: 'result', key: 'k1', agentId: 'awf1', result: { ok: true } },
    { type: 'started', key: 'k2', agentId: 'awf2', label: 'read:Alpha', phase: 'Read' },
    { type: 'started', key: 'k3', agentId: 'awf3', label: 'read:Beta', phase: 'Read' },
    { type: 'failed', key: 'k3', agentId: 'awf3' },
    { type: 'started', key: 'k4', agentId: 'awf4', label: 'read:Gamma', phase: 'Read' }
  ]
  fs.writeFileSync(path.join(wf, 'journal.jsonl'), j.map((o) => JSON.stringify(o)).join('\n') + '\n')
  for (const id of ['awf1', 'awf2', 'awf3']) {
    fs.writeFileSync(path.join(wf, `agent-${id}.jsonl`), userText(`${id}-u`, `task ${id}`, 30) + say(`${id}-m`, [{ type: 'tool_use', id: `toolu_${id}`, name: 'Grep', input: { pattern: id } }], 31, 'tool_use'))
    fs.writeFileSync(path.join(wf, `agent-${id}.meta.json`), JSON.stringify({ agentType: 'workflow-subagent', description: `meta ${id}`, workflowPhase: 'Read', model: 'haiku', inWorkflowRun: true }))
  }
  return { root, config, cwd, sub, wf }
}

test('the reader lists Agent tool subagents and a Workflow run with its states', () => {
  const f = fakeProjects()
  const reader = new AgentsReader({ locate: (id) => (id === 's1' ? { configDir: f.config, engineSessionId: SID, cwd: f.cwd } : undefined), roots: () => [path.join(f.config, 'projects')] })
  const snap = reader.list('s1')
  assert.equal(snap.runs.length, 2)
  const plain = snap.runs.find((r) => r.kind === 'agents')!
  assert.deepEqual(plain.agents.map((a) => [a.id, a.label, a.state, a.model]), [['aplain1', 'Find the config', 'done', 'claude-sonnet-5-5'], ['aplain2', 'Write the tests', 'running', 'claude-opus-5-5']])
  assert.equal(plain.agents[1].now, '$ npm test')
  assert.equal(plain.agents[0].startedAt, T0)
  const wf = snap.runs.find((r) => r.kind === 'workflow')!
  assert.equal(wf.id, 'wf_abc123-def')
  assert.deepEqual(wf.phases, ['Discover', 'Read'])
  assert.deepEqual(wf.agents.map((a) => [a.id, a.label, a.phase, a.state]), [
    ['awf1', 'discover', 'Discover', 'done'],
    ['awf2', 'read:Alpha', 'Read', 'running'],
    ['awf3', 'read:Beta', 'Read', 'failed'],
    ['awf4', 'read:Gamma', 'Read', 'running']
  ])
  // a chat that is not located (another engine, no session yet) has nothing
  assert.deepEqual(reader.list('nope'), { runs: [] })
  // the journal is read on from where it stopped
  fs.appendFileSync(path.join(f.wf, 'journal.jsonl'), JSON.stringify({ type: 'result', key: 'k2', agentId: 'awf2', result: {} }) + '\n')
  assert.equal(reader.list('s1').runs.find((r) => r.kind === 'workflow')!.agents.find((a) => a.id === 'awf2')!.state, 'done')
  fs.rmSync(f.root, { recursive: true, force: true })
})

test('the view reads on from its offset and sends only what changed', () => {
  const f = fakeProjects()
  const reader = new AgentsReader({ locate: () => ({ configDir: f.config, engineSessionId: SID, cwd: f.cwd }), roots: () => [path.join(f.config, 'projects')] })
  const first = reader.view({ sessionId: 's1', runId: 'wf_abc123-def', agentId: 'awf2' })
  assert.equal(first.total, 2)
  assert.equal(first.items.length, 2)
  assert.equal(first.pending, false)
  const file = path.join(f.wf, 'agent-awf2.jsonl')
  // half a line: nothing new yet
  const rest = result('r1', 'toolu_awf2', 'match', 40) + say('r2', [{ type: 'text', text: 'Done with Alpha.' }], 41, 'end_turn')
  fs.appendFileSync(file, rest.slice(0, 30))
  const mid = reader.view({ sessionId: 's1', runId: 'wf_abc123-def', agentId: 'awf2', since: first.rev, epoch: first.epoch })
  assert.equal(mid.items.length, 0)
  fs.appendFileSync(file, rest.slice(30))
  const next = reader.view({ sessionId: 's1', runId: 'wf_abc123-def', agentId: 'agent-awf2', since: mid.rev, epoch: mid.epoch })
  assert.deepEqual(next.items.map((c) => [c.i, c.item.kind]), [[1, 'tool'], [2, 'assistant']])
  assert.equal(next.total, 3)
  // a window: the latest item only, then the earlier ones on request
  const tail = reader.view({ sessionId: 's1', runId: 'wf_abc123-def', agentId: 'awf2', tail: 1 })
  assert.deepEqual([tail.from, tail.items.length], [2, 1])
  const earlier = reader.view({ sessionId: 's1', runId: 'wf_abc123-def', agentId: 'awf2', from: 0, to: 2 })
  assert.deepEqual(earlier.items.map((c) => c.i), [0, 1])
  // another epoch (a reader made again) means everything in the window comes back
  const stale = reader.view({ sessionId: 's1', runId: 'wf_abc123-def', agentId: 'awf2', since: next.rev, epoch: next.epoch + 99 })
  assert.equal(stale.items.length, 3)
  // a plain subagent
  assert.equal(reader.view({ sessionId: 's1', agentId: 'aplain1' }).total, 2)
  fs.rmSync(f.root, { recursive: true, force: true })
})

test('the reader refuses ids and paths outside the projects folder', () => {
  const f = fakeProjects()
  const secret = path.join(f.root, 'secret.jsonl')
  fs.writeFileSync(secret, userText('s', 'private'))
  const reader = new AgentsReader({ locate: () => ({ configDir: f.config, engineSessionId: SID, cwd: f.cwd }), roots: () => [path.join(f.config, 'projects')] })
  for (const agentId of ['../../../secret', 'agent-..', 'a/b', 'a\\b', '', 'agent-', 'x'.repeat(80), 'aplain1.jsonl']) {
    assert.equal(reader.view({ sessionId: 's1', agentId }).missing, true, agentId)
  }
  for (const runId of ['../..', 'wf_../../x', 'wf_a/b', 'workflows', '..\\..']) {
    assert.equal(reader.view({ sessionId: 's1', runId, agentId: 'awf1' }).missing, true, runId)
  }
  // an engine session id that is not a plain id is never joined into a path
  const bad = new AgentsReader({ locate: () => ({ configDir: f.config, engineSessionId: '../..', cwd: f.cwd }), roots: () => [path.join(f.config, 'projects')] })
  assert.deepEqual(bad.list('s1'), { runs: [] })
  // a config folder outside the allowed roots is not read, even when the files are there
  const outside = new AgentsReader({ locate: () => ({ configDir: f.config, engineSessionId: SID, cwd: f.cwd }), roots: () => [path.join(f.root, 'elsewhere')] })
  assert.deepEqual(outside.list('s1'), { runs: [] })
  assert.equal(outside.view({ sessionId: 's1', agentId: 'aplain1' }).missing, true)
  // a link inside the folder that points out of it is not followed
  const link = path.join(f.sub, 'agent-alink1.jsonl')
  let linked = false
  try {
    fs.symlinkSync(secret, link, 'file')
    linked = true
  } catch {
    // creating links needs rights on Windows: the check is covered by the real path test above
  }
  if (linked) assert.equal(reader.view({ sessionId: 's1', agentId: 'alink1' }).missing, true)
  fs.rmSync(f.root, { recursive: true, force: true })
})
