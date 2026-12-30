import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { ChatItem, SessionMeta } from '../src/shared/types'
import { cacheTtl, COSTLY_TOKENS, lastClaudeCall, pauseText, resumeAsk, resumeCost } from '../src/shared/resume-cost'
import { referencePrompt, roughTokens } from '../src/main/handoff'
import { lastCallOf } from '../src/main/chat-context'

const MIN = 60e3
const HOUR = 60 * MIN
const now = Date.parse('2026-12-23T12:00:00Z')
const chat = (idle: number, over: Partial<SessionMeta> = {}, ctx: Partial<SessionMeta['ctx']> = {}): SessionMeta =>
  ({ id: 's', ctx: { used: 312_000, at: now - idle, ttl: HOUR, ...ctx }, ...over }) as SessionMeta

test('asked only when the chat is big and its cache has ended', () => {
  assert.deepEqual(resumeAsk(chat(3 * HOUR), {}, now), { used: 312_000, idle: 3 * HOUR })
  assert.equal(resumeAsk(chat(59 * MIN), {}, now), undefined, 'still cached')
  assert.equal(resumeAsk(chat(3 * HOUR, {}, { used: COSTLY_TOKENS - 1 }), {}, now), undefined, 'small')
  assert.ok(resumeAsk(chat(3 * HOUR, {}, { used: 60_000 }), { costlyChatTokens: 50_000 }, now), 'the size comes from the settings')
  assert.ok(resumeAsk(chat(6 * MIN, {}, { ttl: 5 * MIN }), {}, now), 'a 5 minute cache ends sooner')
})

test('silent where the lifetime is not known, before the settings are read, and when it is off', () => {
  assert.equal(resumeAsk(chat(30 * 24 * HOUR, {}, { ttl: undefined }), {}, now), undefined)
  assert.equal(resumeAsk({ id: 's' } as SessionMeta, {}, now), undefined)
  assert.equal(resumeAsk(chat(3 * HOUR), undefined, now), undefined)
  assert.equal(resumeAsk(chat(3 * HOUR), { costlyChats: false }, now), undefined)
  assert.equal(resumeCost(chat(3 * HOUR), { costlyChats: false }, now), undefined, 'the mark goes too')
})

test('never in a chat that cannot be left for another, nor in a muted one', () => {
  for (const over of [{ temporary: true }, { sideOf: 'm' }, { parentId: 'lead' }, { resumeAsk: { muted: true } }]) assert.equal(resumeAsk(chat(9 * HOUR, over), {}, now), undefined, JSON.stringify(over))
  assert.ok(resumeCost(chat(9 * HOUR, { resumeAsk: { muted: true } }), {}, now), 'a muted chat keeps the quiet mark')
})

test('going on here holds for this pause; the next long one asks again, a short one with a 5 minute cache does not', () => {
  assert.equal(resumeAsk(chat(3 * HOUR, { resumeAsk: { continuedAt: now - MIN } }), {}, now), undefined)
  assert.ok(resumeAsk(chat(3 * HOUR, { resumeAsk: { continuedAt: now - 4 * HOUR } }), {}, now))
  assert.equal(resumeAsk(chat(10 * MIN, { resumeAsk: { continuedAt: now - HOUR } }, { ttl: 5 * MIN }), {}, now), undefined)
})

test('the lifetime is what the engine reports for what it wrote', () => {
  assert.equal(cacheTtl({ cache_creation: { ephemeral_1h_input_tokens: 10, ephemeral_5m_input_tokens: 0 } }), HOUR)
  assert.equal(cacheTtl({ cache_creation: { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 10 } }), 5 * MIN)
  assert.equal(cacheTtl({ cache_creation: { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 0 } }), undefined)
  assert.equal(cacheTtl({ cache_creation_input_tokens: 500 }), undefined)
  assert.equal(cacheTtl(null), undefined)
})

test('the pause in words', () => {
  assert.equal(pauseText(3 * HOUR + 5 * MIN, 'en'), '3 hours')
  assert.equal(pauseText(3 * HOUR, 'ro-RO'), '3 ore')
  assert.equal(pauseText(25 * HOUR, 'ro-RO'), '25 de ore')
  assert.equal(pauseText(72 * HOUR, 'en'), '3 days')
  assert.equal(pauseText(7 * MIN, 'en'), '7 minutes')
})

const call = (at: string, usage: object, over: object = {}): string => JSON.stringify({ type: 'assistant', isSidechain: false, timestamp: at, message: { role: 'assistant', content: [], usage }, ...over })
const wrote = (read: number, write: number, kind: '1h' | '5m' = '1h'): object => ({ input_tokens: 2, cache_read_input_tokens: read, cache_creation_input_tokens: write, output_tokens: 8, cache_creation: { ephemeral_1h_input_tokens: kind === '1h' ? write : 0, ephemeral_5m_input_tokens: kind === '5m' ? write : 0 } })

test("the last call is read from the end of Claude Code's file: agents, cut lines and compactions included", async () => {
  const A = '2026-12-22T10:00:00.000Z'
  const B = '2026-12-22T11:00:00.000Z'
  const lines = [call(A, wrote(100_000, 5_000)), call(B, wrote(200_000, 0)), call('2026-12-22T11:30:00.000Z', wrote(9, 9, '5m'), { isSidechain: true }), '{"type":"user","timestamp":"x"}', '']
  const got = { used: 200_010, at: Date.parse(B), ttl: HOUR }
  assert.deepEqual(lastClaudeCall(lines.join('\n'), true), got, 'a call that only read takes the lifetime of the one before it')
  assert.deepEqual(lastClaudeCall('lf of a line "usage"}\n' + lines.join('\n')), got)
  const cut = JSON.stringify({ type: 'system', subtype: 'compact_boundary', timestamp: '2026-12-22T12:00:00.000Z', compactMetadata: { postTokens: 9000 } })
  assert.equal(lastClaudeCall([...lines, cut].join('\n'), true)?.used, 9000, 'compacted since')
  assert.equal(lastClaudeCall('{"type":"user"}\n', true), undefined)

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-ctx-'))
  try {
    const id = '11111111-2222-3333-4444-555555555555'
    const at = path.join(dir, 'projects', 'C--my-proj')
    fs.mkdirSync(at, { recursive: true })
    // the last lines carry a picture bigger than the first look
    fs.writeFileSync(path.join(at, `${id}.jsonl`), [...lines.slice(0, 2), JSON.stringify({ type: 'user', message: 'x'.repeat(600_000) }), ''].join('\n'))
    assert.deepEqual(await lastCallOf(dir, 'C:\\my.proj', id), got)
    assert.equal(await lastCallOf(dir, 'C:\\other', id), undefined)
    assert.equal(await lastCallOf(dir, 'C:\\my.proj', '../../x'), undefined)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('the brief of a huge chat stays a few thousand tokens and keeps what matters', () => {
  const items: ChatItem[] = [{ kind: 'user', id: 'u', text: 'Build the checkout page' }]
  for (let i = 0; i < 400; i++)
    items.push(
      { kind: 'user', id: `u${i}`, text: `request ${i} `.repeat(60) },
      { kind: 'tool', id: `t${i}`, name: 'Edit', title: 'Edit', status: 'done', output: 'o'.repeat(4000), diffs: [{ path: `src/f${i % 70}.ts`, kind: 'update', diff: '+a' }] },
      { kind: 'assistant', id: `a${i}`, text: `${i === 399 ? 'LAST-START ' : ''}${`answer ${i} `.repeat(300)}${i === 399 ? 'LAST-END' : ''}` }
    )
  const p = referencePrompt(
    { id: 'old-id', title: 'Checkout', engine: 'Claude Code', cwd: 'C:/p', file: 'C:/d/references/old-id.md', lines: 9000, older: 'C:/d/references/x.md', steps: [{ text: 'first', status: 'done' }, { text: 'write tests', status: 'pending' }, { text: 'styling', status: 'active' }] },
    items, 'g'.repeat(9000), 'now the emails', true, true
  )
  assert.ok(roughTokens(p) < 8000, `${roughTokens(p)} tokens`)
  for (const part of ['C:/p', 'references/old-id.md', '9000 lines', 'references/x.md', 'Build the checkout page', 'LAST-START', 'LAST-END', '- write tests', '(in progress) styling', '(1 done)', 'src/f69.ts', 'read_conversation (id old-id', 'GRAPH_REPORT.md']) assert.ok(p.includes(part), part)
  assert.ok(!p.includes('- first'), 'a finished task is only counted')
  assert.ok(p.endsWith('now the emails\n</message>'))
})

test('a question left unanswered at the end is in the brief', () => {
  const p = referencePrompt({ id: 'i', title: 'T', engine: 'Codex', cwd: '/p', file: '/f', lines: 3 }, [{ kind: 'user', id: '1', text: 'one' }, { kind: 'assistant', id: '2', text: 'two' }, { kind: 'user', id: '3', text: 'and three?' }], '', 'go')
  assert.ok(p.includes('and three?') && p.includes('two') && !p.includes('read_conversation'))
})
