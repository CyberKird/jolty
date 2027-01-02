// The counting behind the Usage page (main/work-stats): made-up conversations of every engine, and a history in the old format.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { addDays, dayOf, dayStart, sumTokens, type WorkStats } from '@shared/work-stats'
import { overlap } from '../src/main/work-stats/query'
import { toolKind } from '../src/main/work-stats/read'
import { WorkIndex, type ChatIn, type Roots } from '../src/main/work-stats/run'
import { applyPendingRestore, STAGING } from '../src/main/backup/vault-apply'
import { COMPLETE } from '../src/main/backup/vault-read'
import { listScope, WORK_INDEX } from '../src/main/backup/vault-scope'

const MIN = 60_000
/** ten in the morning, two days ago: never near midnight */
const T0 = dayStart(addDays(dayOf(Date.now()), -2)) + 10 * 60 * MIN
const iso = (t: number): string => new Date(t).toISOString()

interface Pc {
  root: string
  roots: Roots
  put(at: string, v: unknown): string
  lines(at: string, rows: unknown[]): string
}
function pc(): Pc {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-work-stats-'))
  const at = (p: string): string => path.join(root, p)
  const write = (p: string, text: string): string => {
    fs.mkdirSync(path.dirname(at(p)), { recursive: true })
    fs.writeFileSync(at(p), text)
    return at(p)
  }
  fs.mkdirSync(at('data'), { recursive: true })
  return {
    root,
    roots: { data: at('data'), claude: [{ dir: at('home/.claude/projects'), profile: 'main' }], codex: [{ dir: at('home/.codex'), profile: 'cx' }], opencode: at('home/oc.db') },
    put: (p, v) => write(p, JSON.stringify(v)),
    lines: (p, rows) => write(p, rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
  }
}
const chat = (id: string, engineId: string, more: Partial<ChatIn> = {}): ChatIn => ({ id, engineIds: [engineId], project: 'C:\\work\\shop', engine: 'claude', profile: 'main', created: T0, updated: T0 + 60 * MIN, child: false, ...more })

const addLine = (p: Pc, row: object): void => fs.appendFileSync(path.join(p.roots.data, 'usage.jsonl'), JSON.stringify(row) + '\n')

let ids = 0
const uid = (): string => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`
const base = (at: number, entry = 'sdk-ts'): object => ({ uuid: uid(), timestamp: iso(at), entrypoint: entry })
const prompt = (at: number, entry?: string): object => ({ type: 'user', message: { role: 'user', content: 'do it' }, ...base(at, entry) })
const says = (at: number, id: string, out: number, tools: object[] = [], entry?: string): object => ({
  type: 'assistant',
  ...base(at, entry),
  message: { id: `msg_0123456789_${id}`, model: 'claude-opus-5-6', usage: { input_tokens: 2, output_tokens: out, cache_read_input_tokens: 1000, cache_creation_input_tokens: 10 }, content: [{ type: 'text', text: 'x' }, ...tools] }
})
const uses = (id: string, name: string, input: object = {}): object => ({ type: 'tool_use', id: `toolu_0123456789_${id}`, name, input })
const result = (at: number, id: string, patch?: object): object => ({ type: 'user', ...base(at), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `toolu_0123456789_${id}`, content: 'ok' }] }, ...(patch && { toolUseResult: patch }) })
const recorded = (ts: number, more: object = {}): object => ({ profileId: 'main', engine: 'claude', model: 'opus', inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.5, ts, ...more })

async function counted(p: Pc, chats: ChatIn[], outside = false): Promise<WorkStats> {
  const ix = new WorkIndex(p.roots)
  await ix.refresh(chats)
  assert.deepEqual(ix.troubles, [])
  const s = ix.stats('all', outside)
  ix.close()
  return s
}

/** one answer of 4 minutes: two requests, a command, an edit; then the line Jolty wrote at its end */
function oneAnswer(p: Pc, session: string): object[] {
  const rows = [
    prompt(T0),
    says(T0 + MIN, `${session}a`, 50, [uses(`${session}1`, 'Bash', { command: 'ls' })]),
    // the same request again, as Claude Code writes one line for each block
    says(T0 + MIN + 1000, `${session}a`, 80, [uses(`${session}2`, 'Edit')]),
    result(T0 + 2 * MIN, `${session}1`),
    result(T0 + 3 * MIN, `${session}2`, { filePath: 'C:\\work\\shop\\a.ts', structuredPatch: [{ lines: [' same', '+new', '+more', '-old'] }] }),
    says(T0 + 4 * MIN, `${session}b`, 20)
  ]
  p.lines(`home/.claude/projects/C--work-shop/${session}.jsonl`, rows)
  return rows
}

test('Claude Code: requests once, tools, lines, time; its recorded line is not counted again', async () => {
  const p = pc()
  const s1 = uid()
  oneAnswer(p, s1)
  p.lines('data/usage.jsonl', [recorded(T0 + 4 * MIN + 900, { inputTokens: 4, outputTokens: 100, cacheReadTokens: 2000, cacheWriteTokens: 20 })])
  const s = await counted(p, [chat('c1', s1)])
  assert.deepEqual(s.total.tokens, { input: 4, output: 100, cacheRead: 2000, cacheWrite: 20 })
  assert.equal(s.total.turns, 1)
  assert.equal(s.total.actions, 2)
  assert.deepEqual(s.kinds, { command: 1, edit: 1 })
  assert.deepEqual([s.total.files, s.total.added, s.total.removed], [1, 2, 1])
  assert.equal(s.total.agentMs, 4 * MIN)
  assert.equal(s.total.wallMs, 4 * MIN)
  assert.equal(s.total.recordedTurns, 0)
  assert.equal(s.total.costUsd, 0.5)
  // the file knows the exact model, the line only knew "opus"
  assert.deepEqual(s.models.map((m) => [m.model, m.turns, m.costUsd, m.actions]), [['claude-opus-5-6', 1, 0.5, 2]])
  assert.deepEqual(s.projects.map((x) => [x.path, x.chats, x.turns]), [['C:\\work\\shop', 1, 1]])
})

test('agents inside a conversation and side by side: every one counts, and so does the time they share', async () => {
  const p = pc()
  const [s1, s2] = [uid(), uid()]
  oneAnswer(p, s1)
  oneAnswer(p, s2)
  p.lines(`home/.claude/projects/C--work-shop/${s1}/subagents/agent-x1.jsonl`, [prompt(T0 + MIN), says(T0 + 3 * MIN, 'sub1', 700, [uses('sub1', 'Read')])])
  const s = await counted(p, [chat('c1', s1), chat('c2', s2, { child: true })])
  assert.equal(s.total.agentMs, 10 * MIN)
  assert.equal(s.total.wallMs, 4 * MIN)
  assert.equal(s.total.parallelMs, 4 * MIN)
  assert.equal(s.total.peak, 3)
  assert.deepEqual([s.total.chats, s.total.children, s.total.subagents, s.total.turns, s.total.actions], [2, 1, 1, 2, 5])
  assert.equal(s.total.tokens.output, 900)
})

test('a silence over ten minutes is not work, and noise is no question', async () => {
  const p = pc()
  const s1 = uid()
  p.lines(`home/.claude/projects/p/${s1}.jsonl`, [
    { ...prompt(T0 - 5 * MIN), isMeta: true },
    prompt(T0),
    says(T0 + 2 * MIN, 'a', 1, [uses('q', 'AskUserQuestion')]),
    result(T0 + 90 * MIN, 'q'),
    says(T0 + 93 * MIN, 'b', 1),
    { type: 'assistant', ...base(T0 + 94 * MIN), message: { id: 'msg_synthetic_000000', model: '<synthetic>', usage: { output_tokens: 9 }, content: [] } }
  ])
  const s = await counted(p, [chat('c1', s1)])
  assert.equal(s.total.agentMs, 5 * MIN)
  assert.deepEqual([s.total.turns, s.total.tokens.output], [1, 2])
})

test('a fork repeats the old messages: only what is new in it counts', async () => {
  const p = pc()
  const [s1, s2] = [uid(), uid()]
  const rows = oneAnswer(p, s1)
  const copy = p.lines(`home/.claude/projects/C--work-shop/${s2}.jsonl`, [...rows.map((r) => ({ ...r, uuid: uid() })), prompt(T0 + 30 * MIN), says(T0 + 31 * MIN, 'forked', 5)])
  const later = new Date(Date.now() + 5000)
  fs.utimesSync(copy, later, later)
  const s = await counted(p, [chat('c1', s1), chat('c2', s2)])
  assert.deepEqual([s.total.turns, s.total.actions, s.total.tokens.output, s.total.agentMs], [2, 2, 105, 5 * MIN])
})

test('imported work stays apart, sessions Jolty never had are not counted', async () => {
  const p = pc()
  const [s1, s2] = [uid(), uid()]
  p.lines(`home/.claude/projects/p/${s1}.jsonl`, [prompt(T0, 'cli'), says(T0 + MIN, 'cli', 7, [], 'cli')])
  p.lines(`home/.claude/projects/p/${s2}.jsonl`, [prompt(T0), says(T0 + MIN, 'unknown', 9)])
  const s = await counted(p, [chat('c1', s1)])
  assert.deepEqual([s.total.turns, s.total.tokens.output, s.total.agentMs], [0, 0, 0])
  assert.deepEqual(s.outside, { chats: 1, turns: 1, tokens: 1019 })
  assert.equal((await counted(p, [chat('c1', s1)], true)).total.tokens.output, 7)
})

test('a session counts as its own under both names Jolty has used', async () => {
  const p = pc()
  const [s1, s2] = [uid(), uid()]
  p.lines(`home/.claude/projects/p/${s1}.jsonl`, [prompt(T0, 'sdk-ts'), says(T0 + MIN, 'old', 7, [], 'sdk-ts')])
  p.lines(`home/.claude/projects/p/${s2}.jsonl`, [prompt(T0, 'jolty'), says(T0 + MIN, 'new', 9, [], 'jolty')])
  const s = await counted(p, [chat('c1', s1), chat('c2', s2)])
  assert.deepEqual([s.total.turns, s.total.tokens.output], [2, 16])
})

/** What the app had before: usage.jsonl without sessions, use-time.json, transcripts without times. */
function oldHistory(p: Pc): { chats: ChatIn[]; days: Map<number, { tokens: number; turns: number }> } {
  const day = (n: number): number => dayStart(addDays(dayOf(Date.now()), -n)) + 12 * 60 * MIN
  const lines = [
    // the first Codex lines had the cached part inside the input too
    { profileId: 'cx', engine: 'codex', model: 'gpt-6-sol', inputTokens: 900, outputTokens: 30, cacheReadTokens: 800, cacheWriteTokens: 0, ts: day(80) },
    // an account that was removed since
    recorded(day(70), { profileId: 'gone', outputTokens: 500, cacheReadTokens: 9000 }),
    recorded(day(60), { inputTokens: 3, outputTokens: 40, cacheReadTokens: 4000 }),
    recorded(day(60) + 5 * MIN, { inputTokens: 3, outputTokens: 60, cacheReadTokens: 5000 }),
    // a stopped answer: only its price was known
    recorded(day(50), { costUsd: 1.5 })
  ]
  p.lines('data/usage.jsonl', lines)
  p.put('data/use-time.json', { since: day(80), appMs: 1, aiMs: 2, estimatedMs: 3 })
  p.put('data/transcripts/old1.json', [
    { kind: 'user', id: 'u1', text: 'a' },
    { kind: 'tool', id: 'toolu_old_00000000001', name: 'Bash', title: '', status: 'done', command: 'ls' },
    { kind: 'assistant', id: 'msg_old_0000000001:0', text: 'b' },
    { kind: 'user', id: 'u2', text: 'c' },
    { kind: 'tool', id: 'toolu_old_00000000002', name: 'Edit', title: '', status: 'done', diffs: [{ path: 'a.ts', kind: 'update', diff: '+1\n+2\n-3' }] },
    { kind: 'assistant', id: 'msg_old_0000000002:0', text: 'd' }
  ])
  const days = new Map<number, { tokens: number; turns: number }>()
  for (const u of lines as { ts: number; engine: string; inputTokens: number; outputTokens: number; cacheReadTokens: number }[]) {
    const d = days.get(dayOf(u.ts)) ?? { tokens: 0, turns: 0 }
    d.tokens += (u.engine === 'codex' ? u.inputTokens - u.cacheReadTokens : u.inputTokens) + u.outputTokens + u.cacheReadTokens
    d.turns++
    days.set(dayOf(u.ts), d)
  }
  return { chats: [chat('old1', 'none', { model: 'opus', created: day(60) - MIN, updated: day(60) + 5 * MIN })], days }
}

test('the old history: recorded numbers stay where the files are gone, the past is filled in from transcripts, no day goes down', async () => {
  const p = pc()
  const { chats, days } = oldHistory(p)
  const before = ['usage.jsonl', 'use-time.json', 'transcripts/old1.json'].map((f) => fs.readFileSync(path.join(p.roots.data, f)))
  const s = await counted(p, chats)
  for (const [day, was] of days) {
    const now = s.days.find((d) => d.day === day)!
    assert.ok(sumTokens(now.tokens) >= was.tokens && now.turns >= was.turns, `day ${day} went down`)
  }
  assert.equal(sumTokens(s.total.tokens), [...days.values()].reduce((n, d) => n + d.tokens, 0))
  assert.deepEqual([s.total.turns, s.total.recordedTurns, s.total.actions, s.total.added, s.total.removed], [5, 5, 2, 2, 1])
  // the transcript's answers are the two lines of that day, which now have a project
  assert.deepEqual(s.projects.map((x) => [x.path, x.turns, x.actions]).sort(), [['', 3, 0], ['C:\\work\\shop', 2, 2]])
  assert.equal(s.total.estimatedMs, 5 * MIN)
  assert.equal(s.days.find((d) => d.actions === 2)?.day, dayOf(chats[0].updated))
  // what was there is untouched, and a copy lies aside
  const after = ['usage.jsonl', 'use-time.json', 'transcripts/old1.json'].map((f) => fs.readFileSync(path.join(p.roots.data, f)))
  assert.deepEqual(after, before)
  assert.deepEqual(fs.readFileSync(path.join(p.roots.data, 'work-stats/before/usage.jsonl')), before[0])
  assert.deepEqual(fs.readFileSync(path.join(p.roots.data, 'work-stats/before/use-time.json')), before[1])
})

test('numbers outlive the files they came from, and a line that says more than the file is kept whole', async () => {
  const p = pc()
  const s1 = uid()
  oneAnswer(p, s1)
  // the file has 100 tokens of output, Jolty heard 130
  p.lines('data/usage.jsonl', [recorded(T0 + 4 * MIN + 900, { inputTokens: 4, outputTokens: 130, cacheReadTokens: 2000, cacheWriteTokens: 20 })])
  const first = await counted(p, [chat('c1', s1)])
  assert.equal(first.total.tokens.output, 130)
  fs.rmSync(path.join(p.root, 'home'), { recursive: true })
  const { updatedAt: _a, ...a } = first
  // the conversation is deleted in Jolty too
  const { updatedAt: _b, ...b } = await counted(p, [])
  assert.deepEqual(b, a)
})

test('a first reading that was cut off goes on where it stopped and ends with the same numbers', async () => {
  const p = pc()
  const list = Array.from({ length: 6 }, () => uid())
  for (const s of list) oneAnswer(p, s)
  const chats = list.map((s, i) => chat(`c${i}`, s))
  const cut = new WorkIndex(p.roots, () => 40)
  void cut.refresh(chats).catch(() => undefined)
  await new Promise((r) => setTimeout(r, 90))
  assert.ok(cut.progress && cut.progress.done > 0 && cut.progress.done < 6, 'stopped in the middle')
  assert.ok(cut.stats('all', false).progress, 'the page is told')
  cut.close()
  await new Promise((r) => setTimeout(r, 80))
  const s = await counted(p, chats)
  assert.deepEqual([s.total.turns, s.total.actions, s.total.tokens.output, s.total.agentMs], [6, 12, 600, 24 * MIN])
  assert.equal(s.progress, undefined)
})

test('a growing conversation is read on, not again', async () => {
  const p = pc()
  const s1 = uid()
  const file = path.join(p.root, `home/.claude/projects/p/${s1}.jsonl`)
  const all = [prompt(T0), says(T0 + MIN, 'a', 5), says(T0 + 3 * MIN, 'b', 5), prompt(T0 + 20 * MIN), says(T0 + 21 * MIN, 'c', 5)]
  p.lines(`home/.claude/projects/p/${s1}.jsonl`, all.slice(0, 2))
  // half of a line, as when the engine is just writing it
  fs.appendFileSync(file, '{"type":"assis')
  const ix = new WorkIndex(p.roots)
  await ix.refresh([chat('c1', s1)])
  assert.deepEqual([ix.stats('all', false).total.turns, ix.stats('all', false).total.agentMs], [1, MIN])
  p.lines(`home/.claude/projects/p/${s1}.jsonl`, all)
  await ix.refresh([chat('c1', s1)])
  const t = ix.stats('all', false).total
  ix.close()
  assert.deepEqual([t.turns, t.tokens.output, t.agentMs], [2, 15, 4 * MIN])
})

test('an answer that ended a moment ago is not counted from the transcript as well', async () => {
  const p = pc()
  const s1 = uid()
  const t = Date.now() - 5 * MIN
  const rows = [prompt(t - 60 * MIN), says(t - 59 * MIN, 'a', 1), prompt(t), says(t + MIN, 'b', 1), says(t + 4 * MIN, 'c', 1)]
  // the engine's file was read before the last answer was in it
  p.lines(`home/.claude/projects/p/${s1}.jsonl`, rows.slice(0, 2))
  p.put('data/transcripts/c1.json', [{ kind: 'user', id: 'u1', text: 'x', at: t }, { kind: 'assistant', id: 'msg_0123456789_c:0', text: 'y', turn: { ms: 4 * MIN } }])
  const ix = new WorkIndex(p.roots)
  await ix.refresh([chat('c1', s1)])
  assert.equal(ix.stats('all', false).total.agentMs, MIN)
  p.lines(`home/.claude/projects/p/${s1}.jsonl`, rows)
  await ix.refresh([chat('c1', s1)])
  const s = ix.stats('all', false).total
  ix.close()
  assert.deepEqual([s.agentMs, s.turns], [5 * MIN, 2])
})

test('Codex: a count sent twice is one, the cached part is not input, a helper thread belongs to its chat', async () => {
  const p = pc()
  const [t1, t2] = [uid(), uid()]
  const ev = (at: number, payload: object, type = 'event_msg'): object => ({ timestamp: iso(at), type, payload })
  const usage = (n: number): object => ({ input_tokens: 100 * n, cached_input_tokens: 60 * n, output_tokens: 10 * n, total_tokens: 110 * n })
  const count = (at: number, n: number): object => ev(at, { type: 'token_count', info: { total_token_usage: usage(n), last_token_usage: usage(1) } })
  const thread = (id: string, source: unknown, from: number): void =>
    void p.lines(`home/.codex/sessions/2026/12/01/rollout-x-${id}.jsonl`, [
      ev(from, { id, originator: 'jolty', source }, 'session_meta'),
      ev(from, { type: 'task_started', turn_id: `turn-${id}` }),
      ev(from, { model: 'gpt-6.3-astra' }, 'turn_context'),
      count(from + MIN, 1),
      count(from + MIN + 5, 1),
      ev(from + 2 * MIN, { type: 'custom_tool_call', name: 'apply_patch', call_id: `call_${id}`, input: '*** Begin Patch\n*** Update File: a.ts\n+x\n-y\n*** End Patch' }, 'response_item'),
      count(from + 3 * MIN, 2),
      ev(from + 3 * MIN, { type: 'task_complete' })
    ])
  thread(t1, 'vscode', T0)
  thread(t2, { subagent: { thread_spawn: { parent_thread_id: t1 } } }, T0 + MIN)
  p.lines('data/usage.jsonl', [{ profileId: 'cx', engine: 'codex', model: 'gpt-6.3-astra', inputTokens: 80, outputTokens: 20, cacheReadTokens: 120, cacheWriteTokens: 0, netInput: true, ts: T0 + 3 * MIN + 200 }])
  const s = await counted(p, [chat('c1', t1, { engine: 'codex', profile: 'cx' })])
  assert.deepEqual(s.total.tokens, { input: 160, output: 40, cacheRead: 240, cacheWrite: 0 })
  assert.deepEqual([s.total.turns, s.total.subagents, s.total.actions, s.total.added, s.total.agentMs, s.total.chats, s.total.recordedTurns], [1, 1, 2, 2, 6 * MIN, 1, 0])
})

test('OpenCode: read from its database, only the conversations Jolty has', async () => {
  const p = pc()
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  fs.mkdirSync(path.join(p.root, 'home'), { recursive: true })
  const db = new DatabaseSync(p.roots.opencode!)
  db.exec('CREATE TABLE session_message(id TEXT, session_id TEXT, type TEXT, seq INTEGER, time_created INTEGER, time_updated INTEGER, data TEXT)')
  const put = db.prepare('INSERT INTO session_message VALUES(?,?,?,?,?,?,?)')
  for (const ses of ['ses_mine', 'ses_other']) {
    put.run(`${ses}u`, ses, 'user', 1, T0, T0, '{}')
    put.run(`${ses}a`, ses, 'assistant', 2, T0 + 1000, T0 + MIN, JSON.stringify({ model: { id: 'big-pickle' }, tokens: { input: 5, output: 6, reasoning: 4, cache: { read: 7, write: 0 } }, time: { completed: T0 + MIN }, content: [{ type: 'tool', name: 'bash', state: { status: 'completed', input: { command: 'ls' } } }] }))
  }
  db.close()
  const was = fs.readFileSync(p.roots.opencode!)
  p.put('data/transcripts/c1.json', [{ kind: 'user', id: 'u', text: 'x', at: T0 }, { kind: 'tool', id: 'whatever', name: 'execute', status: 'done' }, { kind: 'assistant', id: 'a', text: 'y', turn: { ms: MIN } }])
  const s = await counted(p, [chat('c1', 'ses_mine', { engine: 'opencode', profile: 'oc' })])
  assert.deepEqual(s.total.tokens, { input: 5, output: 10, cacheRead: 7, cacheWrite: 0 })
  assert.deepEqual([s.total.turns, s.total.actions, s.total.agentMs], [1, 1, MIN])
  assert.deepEqual(fs.readFileSync(p.roots.opencode!), was, 'their database is only read')
})

test('a question on the side spends tokens and is no answer', async () => {
  const p = pc()
  p.lines('data/usage.jsonl', [recorded(T0, { outputTokens: 12, helper: true })])
  const s = await counted(p, [])
  assert.deepEqual([s.total.turns, s.total.tokens.output, s.total.agentMs], [0, 12, 0])
})

test('a damaged index is put aside and the last good copy takes its place', async () => {
  const p = pc()
  const s1 = uid()
  oneAnswer(p, s1)
  await counted(p, [chat('c1', s1)])
  fs.rmSync(path.join(p.root, 'home'), { recursive: true })
  const db = path.join(p.roots.data, 'work-stats/work.db')
  fs.rmSync(`${db}-wal`, { force: true })
  fs.writeFileSync(db, 'not a database at all, just some text that is long enough to look at'.repeat(40))
  const s = await counted(p, [])
  assert.equal(s.total.tokens.output, 100)
  assert.ok(fs.readdirSync(path.dirname(db)).some((f) => f.includes('damaged')))
})

/** What the download leaves on `to`: every file a backup of `from` takes, then the restart that applies it. The vault itself is in backup-vault-test.ts. */
async function restore(from: Pc, to: Pc, change?: (files: string) => void): Promise<void> {
  const list = await listScope({ data: from.roots.data, home: path.join(from.root, 'home'), chats: [] })
  const staging = path.join(to.roots.data, STAGING)
  for (const f of list) {
    const at = path.join(staging, ...f.p.split('/'))
    fs.mkdirSync(path.dirname(at), { recursive: true })
    fs.copyFileSync(f.abs!, at)
  }
  change?.(path.join(staging, ...WORK_INDEX.split('/')))
  fs.writeFileSync(path.join(staging, COMPLETE), JSON.stringify({ v: 2, snapshot: 'x', at: Date.now(), origin: { host: 'old', platform: process.platform, home: path.join(from.root, 'home'), data: from.roots.data, app: '1' }, files: list.map((f) => ({ p: f.p, s: f.size })) }))
  assert.ok(applyPendingRestore(to.roots.data, path.join(to.root, 'home')))
}
const withHome = (p: Pc): Pc => ({ ...p, roots: { ...p.roots, home: path.join(p.root, 'home') } })
const plain = ({ updatedAt: _u, ...s }: WorkStats): object => ({ ...s, projects: [...s.projects].sort((a, b) => a.path.localeCompare(b.path)) })
const line4 = (at: number, out = 100): object => recorded(at + 4 * MIN + 900, { inputTokens: 4, outputTokens: out, cacheReadTokens: 2000, cacheWriteTokens: 20 })

test('backup and restore: a new PC has the same numbers, also of conversations whose files are gone', async () => {
  const [a, b] = [withHome(pc()), withHome(pc())]
  const s1 = uid()
  const { chats } = oldHistory(a)
  oneAnswer(a, s1)
  addLine(a, line4(T0))
  const project = path.join(a.root, 'home', 'shop')
  const was = await counted(a, [...chats, chat('c1', s1, { project })])
  // the engine's file is cleaned up; the backup takes the closed copy, never the live database
  fs.rmSync(path.join(a.root, 'home'), { recursive: true })
  const list = await listScope({ data: a.roots.data, home: path.join(a.root, 'home'), chats: [] })
  assert.deepEqual(list.filter((f) => f.p.includes('work-stats')).map((f) => [f.p, path.basename(f.abs!)]), [[WORK_INDEX, 'work.db.bak']])
  await restore(a, b)
  const now = await counted(b, [])
  assert.deepEqual(now.total, was.total)
  assert.deepEqual(now.days, was.days)
  // the folder of the old PC is the same place on this one
  assert.deepEqual(now.projects.map((x) => x.path).sort(), ['', 'C:\\work\\shop', path.join(b.root, 'home', 'shop')].sort())
  assert.deepEqual(fs.readdirSync(path.join(b.roots.data, 'work-stats')).filter((f) => f.startsWith('incoming')), [])
})

test('restoring into a PC that worked meanwhile adds up both; again and again changes nothing', async () => {
  const [a, b] = [withHome(pc()), withHome(pc())]
  const [shared, onlyA, onlyB] = [uid(), uid(), uid()]
  const rows = oneAnswer(a, shared)
  oneAnswer(a, onlyA)
  // both conversations of A ended at the same moment with the same numbers: two lines, not one
  addLine(a, line4(T0))
  addLine(a, line4(T0))
  const chatsA = [chat('s', shared), chat('a', onlyA)]
  await counted(a, chatsA)
  // B has the shared one too, further along, and work of its own that its index has not seen yet
  b.lines(`home/.claude/projects/C--work-shop/${shared}.jsonl`, rows)
  oneAnswer(b, onlyB)
  addLine(b, line4(T0))
  const chatsB = [chat('s', shared), chat('b', onlyB)]
  await counted(b, chatsB)
  b.lines(`home/.claude/projects/C--work-shop/${shared}.jsonl`, [...rows, prompt(T0 + 60 * MIN), says(T0 + 62 * MIN, 'later', 7)])
  addLine(b, recorded(T0 + 62 * MIN + 500, { inputTokens: 2, outputTokens: 7, cacheReadTokens: 1000, cacheWriteTokens: 10 }))
  await restore(a, b)
  const both = await counted(b, [...chatsA, ...chatsB])
  // three answers of 4 minutes and one of 2; every action and line once
  assert.deepEqual([both.total.turns, both.total.actions, both.total.tokens.output, both.total.agentMs, both.total.added], [4, 6, 307, 14 * MIN, 6])
  // the shared conversation's line is in both files and counts once
  assert.equal(both.total.costUsd, 1.5)
  assert.equal(fs.readFileSync(path.join(b.roots.data, 'usage.jsonl'), 'utf8').trim().split('\n').length, 3)
  await restore(a, b)
  assert.deepEqual(plain(await counted(b, [...chatsA, ...chatsB])), plain(both))
  await restore(b, b)
  assert.deepEqual(plain(await counted(b, [...chatsA, ...chatsB])), plain(both))
})

test('an older backup never takes away: what this PC counted since stays', async () => {
  const [a, b] = [withHome(pc()), withHome(pc())]
  const s1 = uid()
  const rows = oneAnswer(a, s1)
  // A was backed up in the middle of the answer
  a.lines(`home/.claude/projects/C--work-shop/${s1}.jsonl`, rows.slice(0, 3))
  await counted(a, [chat('c1', s1)])
  b.lines(`home/.claude/projects/C--work-shop/${s1}.jsonl`, rows)
  b.lines('data/usage.jsonl', [line4(T0)])
  const was = await counted(b, [chat('c1', s1)])
  a.put('data/use-time.json', { since: 5, appMs: 10, aiMs: 900, estimatedMs: 0 })
  b.put('data/use-time.json', { since: 7, appMs: 20, aiMs: 30, estimatedMs: 4 })
  await restore(a, b)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(b.roots.data, 'use-time.json'), 'utf8')), { since: 5, appMs: 20, aiMs: 900, estimatedMs: 4 })
  // the restored file is the short one
  b.lines(`home/.claude/projects/C--work-shop/${s1}.jsonl`, rows.slice(0, 3))
  assert.deepEqual(plain(await counted(b, [chat('c1', s1)])), plain(was))
})

test('a line known only as recorded here finds its answer in the backup', async () => {
  const [a, b] = [withHome(pc()), withHome(pc())]
  const s1 = uid()
  oneAnswer(a, s1)
  addLine(a, line4(T0))
  const full = await counted(a, [chat('c1', s1)])
  // B got the usage lines and Jolty's transcript, not the engine's file
  addLine(b, line4(T0))
  b.put('data/transcripts/c1.json', [{ kind: 'user', id: 'u1', text: 'x', at: T0 }, { kind: 'tool', id: 'toolu_0123456789_' + s1 + '1', name: 'Bash', status: 'done', command: 'ls' }, { kind: 'assistant', id: `msg_0123456789_${s1}b:0`, text: 'y', turn: { ms: 4 * MIN } }])
  assert.equal((await counted(b, [chat('c1', s1)])).total.recordedTurns, 1)
  await restore(a, b)
  const now = await counted(b, [chat('c1', s1)])
  assert.deepEqual([now.total, now.kinds], [full.total, full.kinds])
})

test('a damaged index in a backup is put aside, and one from a newer Jolty waits', async () => {
  const [a, b] = [withHome(pc()), withHome(pc())]
  const s1 = uid()
  oneAnswer(a, s1)
  await counted(a, [chat('c1', s1)])
  addLine(b, recorded(T0, { outputTokens: 5 }))
  const names = (): string[] => fs.readdirSync(path.join(b.roots.data, 'work-stats')).filter((f) => f.startsWith('incoming'))
  const reads = async (why: RegExp): Promise<number> => {
    const ix = new WorkIndex(b.roots)
    await ix.refresh([])
    assert.match(ix.troubles.join(), why)
    const out = ix.stats('all', false).total.tokens.output
    ix.close()
    return out
  }
  await restore(a, b, (f) => fs.writeFileSync(f, 'not a database'.repeat(500)))
  assert.equal(await reads(/damaged/), 5)
  assert.ok(names().every((n) => n.endsWith('.damaged')) && names().length === 1)
  await restore(a, b, (f) => {
    const db = new (process.getBuiltinModule('node:sqlite').DatabaseSync)(f)
    db.exec("UPDATE meta SET v='99' WHERE k='schema'")
    db.close()
  })
  assert.equal(await reads(/newer Jolty/), 5)
  assert.ok(names().some((n) => /^incoming-\d+\.db$/.test(n)), 'kept for the version that can read it')
})

test('work across midnight belongs to both days', async () => {
  const p = pc()
  const s1 = uid()
  const night = dayStart(dayOf(T0), 1)
  p.lines(`home/.claude/projects/p/${s1}.jsonl`, [prompt(night - 3 * MIN), says(night + 2 * MIN, 'n', 1)])
  const s = await counted(p, [chat('c1', s1)])
  assert.deepEqual(s.days.map((d) => [d.day, d.agentMs]), [[dayOf(T0), 3 * MIN], [addDays(dayOf(T0), 1), 2 * MIN]])
})

test('helpers', () => {
  assert.deepEqual(overlap([{ s: 0, e: 10 }, { s: 5, e: 15 }, { s: 15, e: 20 }, { s: 30, e: 31 }]), { wall: 21, parallel: 5, peak: 2 })
  assert.equal(addDays(20261231, 1), 20270101)
  assert.equal(addDays(20260301, -1), 20260228)
  const kinds = { Bash: 'command', Shell: 'command', Write: 'edit', Grep: 'read', WebFetch: 'web', 'mcp__jolty-browser__browser_click': 'web', 'jolty-computer/computer_click': 'computer', Agent: 'agent', 'mcp__jolty__ask_model': 'agent', 'Roblox_Studio/execute_luau': 'connector', TodoWrite: 'other' }
  for (const [name, kind] of Object.entries(kinds)) assert.equal(toolKind(name), kind, name)
})
