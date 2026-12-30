// Which connectors a chat has and which are off: the list from the configuration files of each engine, the merge with what the running
// engine says, and what is written into the configuration of an engine for the ones that are off.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import fs from 'fs'
import os from 'os'
import path from 'path'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-connectors-'))
process.env.JOLTY_DATA_DIR = path.join(root, 'data')
process.env.JOLTY_CLAUDE_JSON = path.join(root, '.claude.json')
fs.mkdirSync(process.env.JOLTY_DATA_DIR)

import { cleanNames, effectiveOff, isOn, mergeConnectors, type ConnectorInfo } from '../src/shared/connectors'
import { allKnownConnectors, claudeConnectors, hermesOwn, opencodeOwn, parseJsonc, rememberSeen, seenConnectors } from '../src/main/connectors'
import { alwaysFor, offFor } from '../src/main/connector-off'
import { searchOf, spokenName, usesOf } from '../src/shared/connector-use'
import { codexConnectorConfig, codexConnectors } from '../src/main/engines/codex-session'
import { opencodeOff } from '../src/main/engines/opencode-runtime'
import type { ChatItem, Profile } from '../src/shared/types'
import * as store from '../src/main/store'

const write = (file: string, value: unknown): string => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
  return file
}
const names = (list: ConnectorInfo[]): string[] => list.map((c) => c.name)
const c = (name: string, source: ConnectorInfo['source'], status: ConnectorInfo['status'] = 'unknown'): ConnectorInfo => ({ name, source, status })

const project = path.join(root, 'work', 'site')
fs.mkdirSync(project, { recursive: true })
write(process.env.JOLTY_CLAUDE_JSON, {
  mcpServers: { mine: { command: 'x', env: { TOKEN: 'secret' } }, remote: { type: 'http', url: 'https://example.com' } },
  projects: { [project.replace(/\\/g, '/')]: { mcpServers: { here: { command: 'y' } }, disabledMcpServers: ['remote'] }, 'C:/elsewhere': { mcpServers: { other: { command: 'z' } } } }
})
write(path.join(project, '.mcp.json'), { mcpServers: { site: { command: 's' } } })
write(path.join(root, 'work', '.mcp.json'), { mcpServers: { above: { command: 'a' }, mine: { command: 'shadow' } } })
const profile = { id: 'p1', name: 'Main', engine: 'claude', auth: 'subscription', isDefaultDir: true, color: '#fff' } as Profile

test('names from outside are cleaned', () => {
  assert.deepEqual(cleanNames([' a ', 'a', 1, '', 'b\n', 'x'.repeat(300), 'claude.ai Gmail']), ['a', 'b', 'claude.ai Gmail'])
  assert.deepEqual(cleanNames('a'), [])
  assert.equal(cleanNames(Array.from({ length: 999 }, (_, i) => `n${i}`)).length, 300)
})

test('a chat follows the default until it has a list of its own, also an empty one', () => {
  assert.deepEqual(effectiveOff(undefined, ['a']), ['a'])
  assert.deepEqual(effectiveOff([], ['a']), [])
  store.saveSettings({ mcpOffDefault: ['mine', 'jolty'] })
  assert.deepEqual(offFor({}), ['mine'], "Jolty's own tools never go off with a list")
  assert.deepEqual(offFor({ mcpOff: ['site'] }), ['site'])
  store.saveSettings({ mcpOffDefault: undefined })
})

test('a Claude chat lists the servers of every place Claude Code reads', () => {
  const list = claudeConnectors(profile, project)
  assert.deepEqual(names(list), ['site', 'above', 'mine', 'here', 'remote'])
  assert.deepEqual(list.map((x) => x.source), ['project', 'project', 'project', 'local', 'user'])
  assert.equal(list.find((x) => x.name === 'remote')!.status, 'disabled', 'switched off in Claude Code for this folder')
  assert.ok(!JSON.stringify(list).includes('secret'), 'only names leave the file')
  assert.deepEqual(names(claudeConnectors(profile, path.join(root, 'none'))), ['mine', 'remote'])
})

test('account and plugin connectors are remembered from a running process', () => {
  rememberSeen('p1', [c('claude.ai Gmail', 'claudeai', 'connected'), c('plugin:x:y', 'plugin'), c('mine', 'user')])
  assert.deepEqual(names(seenConnectors('p1')), ['claude.ai Gmail', 'plugin:x:y'])
  assert.ok(names(claudeConnectors(profile, project)).includes('claude.ai Gmail'))
  assert.deepEqual(seenConnectors('p2'), [])
})

test('the running process and the files make one list; what is off stays in it', () => {
  const files = [c('site', 'project'), c('mine', 'user'), c('gone', 'user')]
  const live = [c('mine', 'user', 'connected'), c('site', 'project', 'failed'), c('claude.ai Gmail', 'claudeai', 'connected'), c('jolty', 'user', 'connected')]
  const list = mergeConnectors(live, files, ['gone', 'claude.ai Drive', 'from-another-folder'], ['jolty'])
  assert.deepEqual(list.map((x) => [x.name, x.status]), [['site', 'failed'], ['gone', 'off'], ['mine', 'connected'], ['claude.ai Drive', 'off'], ['claude.ai Gmail', 'connected']])
  assert.deepEqual(list.map(isOn), [true, false, true, false, true])
  const [locked] = mergeConnectors(undefined, [{ ...c('own', 'engine'), locked: true }], ['own'])
  assert.equal(locked.status, 'unknown', 'one that cannot be switched off does not claim to be off')
})

test('the Settings list has every folder, without a folder switch of Claude Code', () => {
  const list = allKnownConnectors([profile], [project, project])
  for (const n of ['mine', 'remote', 'site', 'above', 'here']) assert.ok(names(list).includes(n), n)
  assert.ok(list.every((x) => x.status === 'unknown'))
})

test('OpenCode: both forms of its configuration, with comments', () => {
  assert.deepEqual(parseJsonc('{ // note\n "u": "http://x//y,}", /* b */ "l": [1,2,], }'), { u: 'http://x//y,}', l: [1, 2] })
  assert.equal(parseJsonc('{ broken'), undefined)
  const home = path.join(root, 'oc')
  write(path.join(home, 'opencode.jsonc'), '{ "mcp": { "timeout": { "startup": 1 }, "servers": { "two": { "type": "local", "command": ["x"] } } } }')
  write(path.join(home, 'opencode.json'), { mcp: { one: { type: 'remote', url: 'u' } } })
  write(path.join(project, 'opencode.json'), { mcp: { near: { type: 'local', command: ['x'] } } })
  assert.deepEqual(opencodeOwn(project, home).sort(), ['near', 'one', 'two'])
  assert.deepEqual(opencodeOff([]), {})
  assert.deepEqual(opencodeOff(['two']), { mcp: { servers: { two: { type: 'remote', url: 'http://127.0.0.1:9/', disabled: true } } } })
})

test('Hermes: the names in config.yaml', () => {
  assert.deepEqual(hermesOwn('model: x\nmcp_servers:\n  # note\n  files:\n    command: npx\n    env:\n      A: b\n  "my one":\n    url: u\nother:\n  no: 1\n'), ['files', 'my one'])
  assert.deepEqual(hermesOwn('mcp_servers: {}\n'), [])
})

test('Codex: its own server wins over a shared one of the same name, and what is off is off', () => {
  const own = new Map([['mine', { enabled: true }], ['old', { enabled: false }]])
  assert.deepEqual(names(codexConnectors(own)), ['mine'], 'the shared copy of "mine" is not a second one; a disabled entry is not a connector')
  assert.deepEqual(names(codexConnectors(new Map())), ['mine'], 'the shared one, when Codex has none of that name')
  const config = codexConnectorConfig(own, ['mine', 'plug', 'claude.ai Gmail'])
  assert.deepEqual(config, { 'mcp_servers.mine.enabled': false, 'mcp_servers.plug': { url: 'http://127.0.0.1:9/', enabled: false } })
  assert.deepEqual(codexConnectorConfig(own, []), {})
})

test('always in the context: the list of the chat, or the default', () => {
  assert.deepEqual(alwaysFor({}), [])
  store.saveSettings({ mcpAlwaysDefault: ['mine'] })
  assert.deepEqual(alwaysFor({}), ['mine'])
  assert.deepEqual(alwaysFor({ mcpAlways: [] }), [])
  store.saveSettings({ mcpAlwaysDefault: undefined })
})

test('which connector a tool call uses, as each engine names it', () => {
  const call = (name: string, title = name, input?: unknown): ChatItem => ({ kind: 'tool', id: 'x', name, title, status: 'running', input }) as ChatItem
  const uses = (engine: Parameters<typeof usesOf>[0], item: ChatItem, names: string[] = []): string => usesOf(engine, item, names).map((u) => `${u.connector}>${u.tool}`).join()
  assert.equal(uses('claude', call('mcp__claude_ai_Gmail__search_threads'), ['claude.ai Gmail']), 'claude.ai Gmail>search_threads')
  assert.equal(uses('claude', call('mcp__a__b__c'), ['a', 'a__b']), 'a__b>c')
  assert.equal(uses('claude', call('mcp__new__c')), 'new>c')
  assert.equal(uses('claude', call('Bash')), '')
  assert.equal(uses('codex', call('github/list_issues')), 'github>list_issues')
  assert.equal(uses('codex', call('Edit', 'src/a.ts')), '')
  const code = 'const a = await tools.docs.find({q:1}); await tools["my-one"]["get-it"]({}); await tools.docs.read({}); await tools.fs.x()'
  assert.equal(uses('opencode', call('other', 'execute', { code }), ['docs', 'my-one']), 'docs>find,my-one>get-it')
  assert.equal(uses('opencode', call('execute', 'npm test', { command: 'tools.docs.find' }), ['docs']), '')
  assert.equal(uses('hermes', call('other', 'mcp_my_files_read_file: a.txt'), ['my-files', 'my']), 'my-files>read_file')
  assert.equal(uses('gemini', call('mcp__jolty__x'), ['jolty']), '')
})

test('what the model searched for is told only when it says something', () => {
  const search = (query: unknown): ChatItem => ({ kind: 'tool', id: 'x', name: 'ToolSearch', title: 'ToolSearch', status: 'running', input: { query } }) as ChatItem
  assert.equal(searchOf(search('+slack  send\nmessage')), '+slack send message')
  assert.equal(searchOf(search('select:mcp__a__b')), undefined)
  assert.equal(searchOf(search('x'.repeat(200)))!.length, 83)
  assert.equal(searchOf(search(3)), undefined)
  assert.deepEqual(['claude.ai Gmail', 'plugin:github:gh', 'mine'].map(spokenName), ['Gmail', 'gh', 'mine'])
})
