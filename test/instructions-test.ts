// The user's instructions for every conversation: what may be saved, and when they go in the system prompt, in OpenCode's instructions file or
// in front of a message. Through Jolty, with the engines on mock models: instructions-engines-test.ts.
import './tmp-root.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, beforeEach, test } from 'node:test'

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'jolty-instr-'))
process.env.JOLTY_DATA_DIR = data
import { AcpDriver } from '../src/main/engines/acp'
import { OPENCODE } from '../src/main/engines/acp-agent'
import { JsonRpcProcess } from '../src/main/engines/jsonrpc'
import { launchOpencode } from '../src/main/engines/opencode-runtime'
import { carryInstructions, markOf, userInstructions } from '../src/main/engines/user-instructions'
import type { EngineHost } from '../src/main/engines/types'
import { refreshCopy } from '../src/main/runtime'
import { saveSettings } from '../src/main/store'
import { cleanInstructions, INSTRUCTIONS_MAX } from '../src/shared/global-instructions'
import type { Profile, SessionMeta } from '../src/shared/types'

type Meta = Pick<SessionMeta, 'engine' | 'engineSessionId' | 'instructions'>
const host: EngineHost = { emit: () => undefined, recordUsage: () => undefined, recordLimits: () => undefined }
beforeEach(() => void saveSettings({ globalInstructions: undefined }))
after(() => fs.rmSync(data, { recursive: true, force: true, maxRetries: 10 }))

test('what is saved: text with line breaks, nothing invisible, with a limit', () => {
  assert.equal(cleanInstructions('  Be brief.\r\nRomână, 🧩\tok \n'), 'Be brief.\nRomână, 🧩\tok')
  for (const v of [undefined, null, 5, {}, '', '  \n ']) assert.equal(cleanInstructions(v), undefined)
  assert.equal(cleanInstructions('a\u0000b\u202ec\u001bd'), 'abcd')
  assert.equal(cleanInstructions('x'.repeat(INSTRUCTIONS_MAX + 50))!.length, INSTRUCTIONS_MAX)
  assert.equal(cleanInstructions('x'.repeat(INSTRUCTIONS_MAX - 1) + '🧩'), 'x'.repeat(INSTRUCTIONS_MAX - 1))
})

test('empty by default: nothing is added anywhere', () => {
  assert.equal(userInstructions(), '')
  for (const engine of ['claude', 'codex', 'opencode', 'hermes', 'gemini'] as const) {
    for (const engineSessionId of [undefined, 'x']) {
      const meta: Meta = { engine, engineSessionId }
      assert.equal(carryInstructions(meta, 'hi'), 'hi')
      assert.equal(meta.instructions, undefined)
    }
  }
  saveSettings({ globalInstructions: 'RULE-1' })
  assert.match(userInstructions(), /<user_instructions>\nRULE-1\n<\/user_instructions>/)
})

test('in a message only where the conversation does not have them: once, after a change, and when they are taken back', () => {
  saveSettings({ globalInstructions: 'RULE-1' })
  const begins = (engine: Meta['engine']): [Meta, string] => {
    const meta: Meta = { engine }
    const first = carryInstructions(meta, 'one')
    meta.engineSessionId = 'x'
    return [meta, first]
  }
  // these start with them in the system prompt; the others hear them with the first message
  for (const e of ['claude', 'codex', 'opencode'] as const) assert.equal(begins(e)[1], 'one', e)
  for (const e of ['hermes', 'gemini'] as const) assert.match(begins(e)[1], /RULE-1[\s\S]*\n\none$/, e)
  for (const e of ['claude', 'codex', 'hermes', 'gemini'] as const) {
    saveSettings({ globalInstructions: 'RULE-1' })
    const [meta] = begins(e)
    assert.equal(carryInstructions(meta, 'two'), 'two', e)
    saveSettings({ globalInstructions: 'RULE-2' })
    assert.equal(carryInstructions(meta, '/compact'), '/compact', 'a command stays a command')
    assert.match(carryInstructions(meta, 'three'), /RULE-2[\s\S]*replace[\s\S]*\n\nthree$/)
    // what it has been told is kept with the conversation, so a restart of Jolty says nothing twice
    assert.equal(carryInstructions(JSON.parse(JSON.stringify(meta)), 'four'), 'four')
    saveSettings({ globalInstructions: undefined })
    assert.match(carryInstructions(meta, 'five'), /no longer apply\.\n\nfive$/)
    assert.equal(carryInstructions(meta, 'six'), 'six')
  }
  // a conversation from before they were written
  saveSettings({ globalInstructions: 'RULE-1' })
  assert.match(carryInstructions({ engine: 'claude', engineSessionId: 'old' }, 'hi'), /RULE-1[\s\S]*\n\nhi$/)
})

test('OpenCode: they are in the instructions file it is started with, and gone when they are cleared', () => {
  saveSettings({ globalInstructions: 'RULE-OC', opencodePath: process.execPath })
  const read = (): string => {
    launchOpencode('ask').kill()
    return fs.readFileSync(path.join(data, 'opencode-tools.md'), 'utf8')
  }
  assert.match(read(), /RULE-OC/)
  saveSettings({ globalInstructions: undefined })
  assert.doesNotMatch(read(), /RULE-OC|user_instructions/)
})

function opencode() {
  const started: JsonRpcProcess[] = []
  const launch = (): JsonRpcProcess => {
    const rpc = new JsonRpcProcess(process.execPath, [path.resolve('test/mocks/mock_acp.cjs')], { SystemRoot: process.env.SystemRoot || '', PATH: process.env.PATH || '' }, { jsonrpc: true, label: 'opencode' })
    started.push(rpc)
    return rpc
  }
  const driver = new AcpDriver(launch, { ...OPENCODE, prepare: undefined })
  const profile = { id: 'p', name: 'OpenCode', engine: 'opencode', auth: 'existing', isDefaultDir: true, color: '#fff' } as Profile
  const session = driver.createSession(profile, { id: 's', profileId: 'p', engine: 'opencode', cwd: process.cwd(), title: 't', permissionMode: 'ask', createdAt: 1, updatedAt: 1 } as SessionMeta, host)
  const prompts = async (): Promise<string[]> =>
    (await started.at(-1)!.request<{ method?: string; params: { prompt: { text: string }[] } }[]>('test/inspect')).filter((m) => m.method === 'session/prompt').map((m) => m.params.prompt[0].text)
  return { session, prompts, started, close: async () => (await session.close(), await driver.shutdown()) }
}

test('OpenCode: a change starts the agent again for the next message; the message itself stays as written', async () => {
  const t = opencode()
  try {
    await t.session.send('one')
    assert.deepEqual(await t.prompts(), ['one'])
    await t.session.send('two')
    assert.equal(t.started.length, 1)
    saveSettings({ globalInstructions: 'RULE-O2' })
    // the mock knows a conversation only in the process that made it, so the new process cannot load it: that it started is the point
    await t.session.send('three').catch(() => undefined)
    assert.equal(t.started.length, 2)
  } finally {
    await t.close()
  }
})

test('an update may word the sentence around them anew: conversations from before are not told again', () => {
  saveSettings({ globalInstructions: 'RULE-1' })
  const known = 'ab2072e02b6e4bd2'
  assert.equal(markOf(userInstructions()), known, 'the mark conversations carry since 0.43')
  assert.equal(markOf('Another sentence.\n<user_instructions>\nRULE-1\n</user_instructions>'), known)
  assert.notEqual(markOf('Another sentence.\n<user_instructions>\nRULE-2\n</user_instructions>'), known)
})

test('the copy of the shared AGENTS.md in a Codex profile: follows the main one, and what the user wrote in it is kept beside it', () => {
  const d = fs.mkdtempSync(path.join(data, 'codex-'))
  const [src, dest] = [path.join(d, 'main.md'), path.join(d, 'AGENTS.md')]
  const kept = (): string[] => fs.readdirSync(d).filter((f) => f.startsWith('AGENTS.yours-')).map((f) => fs.readFileSync(path.join(d, f), 'utf8'))
  fs.writeFileSync(src, 'one')
  refreshCopy(src, dest)
  fs.writeFileSync(src, 'two')
  refreshCopy(src, dest)
  assert.equal(fs.readFileSync(dest, 'utf8'), 'two')
  assert.deepEqual(kept(), [], 'its own copies are not worth keeping')
  fs.writeFileSync(dest, 'two and mine')
  refreshCopy(src, dest)
  refreshCopy(src, dest)
  assert.equal(fs.readFileSync(dest, 'utf8'), 'two')
  assert.deepEqual(kept(), ['two and mine'])
})
