import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activityOf, activityText, toolActivity } from '../src/shared/activity'
import type { ChatItem } from '../src/shared/types'

type Tool = Extract<ChatItem, { kind: 'tool' }>
const user = (id: string): ChatItem => ({ kind: 'user', id, text: id })
const say = (id: string, text = id): ChatItem => ({ kind: 'assistant', id, text })
const think = (id: string): ChatItem => ({ kind: 'reasoning', id, text: id })
const tool = (id: string, name: string, input: Record<string, unknown>, status: Tool['status'] = 'done'): Tool => ({ kind: 'tool', id, name, title: id, status, input })

test('a running command says what runs, on one line, with the step it belongs to', () => {
  const a = activityOf({ items: [user('u'), tool('t1', 'Bash', { command: 'grep -rn ShaderCompile\n  src' }, 'running')] })
  assert.equal(a.kind, 'run')
  assert.equal(activityText(a), 'Rulează comanda: grep -rn ShaderCompile src')
  assert.equal(a.step, 't1')
  const long = activityOf({ items: [tool('t2', 'Bash', { command: 'x'.repeat(500) }, 'running')] })
  assert.ok((long.detail?.length ?? 0) <= 240 && long.detail?.endsWith('…'), 'a long command is cut, the line ends it with an ellipsis')
})

test('each kind of tool reads in plain words', () => {
  assert.equal(activityText(toolActivity(tool('r', 'Read', { file_path: 'C:/p/src/a.ts' }, 'running'))), 'Citește fișiere: a.ts')
  assert.equal(activityText(toolActivity(tool('e', 'Edit', { file_path: 'test/session.ts' }, 'running'))), 'Editează: session.ts')
  assert.equal(activityText(toolActivity(tool('w', 'WebSearch', { query: 'electron gpu' }, 'running'))), 'Caută pe web: electron gpu')
  assert.equal(activityText(toolActivity(tool('b', 'mcp__jolty-browser__browser_click', {}, 'running'))), 'Folosește Browser: browser click')
  assert.equal(toolActivity(tool('g', 'Grep', { pattern: 'TODO' }, 'running')).kind, 'search')
  assert.equal(toolActivity(tool('a', 'Task', { description: 'scan the repo' }, 'running')).detail, 'scan the repo')
})

test('thinking, then writing the answer', () => {
  assert.equal(activityOf({ items: [user('u')] }).kind, 'think')
  assert.equal(activityOf({ items: [user('u'), think('r')] }).kind, 'think')
  assert.equal(activityOf({ items: [user('u'), say('a')] }).kind, 'answer')
  assert.equal(activityText(activityOf({ items: [user('u'), say('a')] })), 'Scrie răspunsul')
  // a finished call with nothing after it: the model decides what comes next
  assert.equal(activityOf({ items: [user('u'), tool('t', 'Read', {})] }).kind, 'think')
})

test('an answer that went quiet while a background command runs says the turn waits on it', () => {
  const items = [user('u'), tool('b', 'Bash', { command: 'npm run dist', description: 'build', run_in_background: true }), say('a', 'Te anunț automat când pachetul e gata')]
  assert.equal(activityOf({ items }).kind, 'answer', 'still streaming: it writes the answer')
  const quiet = activityOf({ items, quiet: true })
  assert.equal(quiet.kind, 'background')
  assert.equal(activityText(quiet), 'Așteaptă o comandă în fundal: build')
  // the same with the call as the newest item
  assert.equal(activityOf({ items: items.slice(0, 2), quiet: true }).kind, 'background')
  // a background command of an earlier turn does not count
  const older = [...items, user('u2'), say('a2')]
  assert.equal(activityOf({ items: older, quiet: true }).kind, 'think')
  // the newest call decides the cache entry: the same answer read twice gives the same words
  assert.deepEqual(activityOf({ items, quiet: true }), quiet)
})

test('the sessions it started: the wait tool, or a quiet answer while they run', () => {
  const waiting = activityOf({ items: [user('u'), tool('w', 'mcp__jolty__wait_for_sessions', {}, 'running')], children: 2 })
  assert.equal(waiting.kind, 'sessions')
  assert.equal(activityText(waiting), 'Așteaptă sesiunile pornite (2)')
  assert.equal(activityOf({ items: [user('u'), say('a')], children: 2, quiet: true }).kind, 'sessions')
  assert.equal(activityOf({ items: [user('u'), say('a')], children: 2 }).kind, 'answer', 'while the answer streams it is the answer')
})

test('a card waiting on the user wins over everything, then a file being written', () => {
  const items = [user('u'), tool('t', 'Bash', { command: 'ls' }, 'running')]
  assert.equal(activityText(activityOf({ items, ask: { question: true } })), 'Așteaptă răspunsul tău')
  assert.equal(activityText(activityOf({ items, ask: { question: false, title: 'rm -rf build' } })), 'Așteaptă acordul: rm -rf build')
  assert.equal(activityText(activityOf({ items, draft: { name: 'Write', path: 'C:/p/src/new.ts' } })), 'Scrie: new.ts')
  assert.equal(activityOf({ items, draft: { name: 'Edit' } }).kind, 'edit')
})
