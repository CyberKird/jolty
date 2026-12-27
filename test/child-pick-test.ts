import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkEffort, parseChildPick, resolveChildPick, wantsOwnModel } from '../src/main/child-pick'
import { bindJoltyTools, handleJoltyTools, type ToolHost } from '../src/main/jolty-tools'

const claude = { id: 'claude-main', name: 'Claude', engine: 'claude' as const }
const codex = { id: 'codex-main', name: 'Codex', engine: 'codex' as const }
const gemini = { id: 'g', name: 'Gemini', engine: 'gemini' as const }
const hermes = { id: 'h', name: 'Hermes', engine: 'hermes' as const }
const usable = [
  { profile: claude, models: [{ id: 'opus', label: 'Opus 5.5', isDefault: true, efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' }, { id: 'haiku', label: 'Haiku 5.5', efforts: ['low'] }] },
  { profile: codex, models: [{ id: 'gpt-5.5', label: 'GPT 5.5', isDefault: true, efforts: ['low', 'high'], defaultEffort: 'high' }, { id: 'opus', label: 'Opus twin' }] },
  { profile: gemini, models: [] },
  { profile: hermes, models: [{ id: 'h1', label: 'H1', isDefault: true }] }
]
const lead = { profileId: 'claude-main', model: 'opus', effort: 'high' }

test('start_session arguments: all optional, blanks are nothing, anything but text is refused', () => {
  assert.deepEqual(parseChildPick({}), { profile: undefined, model: undefined, effort: undefined })
  assert.deepEqual(parseChildPick({ profile: ' codex-main ', model: ' gpt-5.5 ', effort: 'low' }), { profile: 'codex-main', model: 'gpt-5.5', effort: 'low' })
  assert.deepEqual(parseChildPick({ profile: '', model: null }), { profile: undefined, model: undefined, effort: undefined })
  assert.throws(() => parseChildPick({ model: 5 }), /model must be a text/)
  assert.equal(wantsOwnModel(parseChildPick({})), false)
  assert.equal(wantsOwnModel(parseChildPick({ effort: 'low' })), true)
})

test('a profile alone runs its default model and effort; its name works as well as its id', () => {
  const byId = resolveChildPick(usable, { profile: 'codex-main' }, lead)
  assert.deepEqual([byId.profileId, byId.model, byId.effort], ['codex-main', 'gpt-5.5', 'high'])
  assert.equal(resolveChildPick(usable, { profile: 'codex' }, lead).profileId, 'codex-main')
  assert.match(byId.label, /Codex \(GPT 5\.5\) high/)
})

test('a model alone is looked for on the lead profile first, then on the only other profile that has it', () => {
  assert.equal(resolveChildPick(usable, { model: 'opus' }, lead).profileId, 'claude-main')
  assert.equal(resolveChildPick(usable, { model: 'opus' }, { profileId: 'codex-main' }).profileId, 'codex-main')
  assert.equal(resolveChildPick(usable, { model: 'gpt-5.5' }, lead).profileId, 'codex-main')
  assert.equal(resolveChildPick(usable, { model: 'HAIKU 5.5' }, lead).model, 'haiku')
  assert.throws(() => resolveChildPick(usable, { model: 'opus' }, { profileId: 'gemini' }), /Several profiles have a model "opus".*name the profile/)
  assert.throws(() => resolveChildPick(usable, { model: 'zzz' }, lead), /No usable profile has a model "zzz"\. Usable: Claude/)
})

test('a wrong name says what can be used instead; nothing falls back silently', () => {
  assert.throws(() => resolveChildPick(usable, { profile: 'nope' }, lead), /No profile "nope" can run a session now\. Usable: Claude \(id claude-main\): opus, haiku/)
  assert.throws(() => resolveChildPick(usable, { profile: 'claude-main', model: 'gpt-5.5' }, lead), /Claude has no model "gpt-5\.5"\. Its models: opus, haiku/)
  assert.throws(() => resolveChildPick([], { profile: 'x' }, lead), /none is signed in or below its limit/)
  assert.throws(() => resolveChildPick(usable, { profile: 'dup' }, lead), /No profile "dup"/)
  const twins = [...usable, { profile: { ...claude, id: 'claude-2' }, models: [] }]
  assert.throws(() => resolveChildPick(twins, { profile: 'claude' }, lead), /Several profiles are called "claude"/)
  assert.equal(resolveChildPick(twins, { profile: 'claude-2' }, lead).profileId, 'claude-2')
})

test('effort: checked against the model, carried over only to the same model, no effort for Hermes', () => {
  assert.equal(resolveChildPick(usable, { effort: 'low' }, lead).model, 'opus')
  assert.equal(resolveChildPick(usable, { effort: 'low' }, lead).effort, 'low')
  assert.throws(() => resolveChildPick(usable, { model: 'haiku', effort: 'high' }, lead), /haiku accepts the efforts low, not "high"/)
  assert.throws(() => resolveChildPick(usable, { profile: 'h', effort: 'low' }, lead), /no effort levels/)
  assert.throws(() => checkEffort({ name: 'C', engine: 'claude' }, { id: 'haiku', efforts: [] }, 'low'), /haiku has no effort levels/)
  assert.doesNotThrow(() => checkEffort({ name: 'C', engine: 'claude' }, { id: 'glm' }, 'low'), 'a model that says nothing about it: its engine decides')
  assert.equal(resolveChildPick(usable, { profile: 'h' }, lead).effort, undefined)
  // the lead's effort stays on the lead's own model, another model starts on its default
  assert.equal(resolveChildPick(usable, { model: 'opus' }, lead).effort, 'high')
  assert.equal(resolveChildPick(usable, { model: 'haiku' }, lead).effort, undefined)
  assert.equal(resolveChildPick(usable, { profile: 'codex-main' }, lead).effort, 'high')
  assert.throws(() => resolveChildPick(usable.slice(1), { effort: 'low' }, lead), /name a profile and model/)
})

test('Gemini has no model list when its browser is closed: the page keeps the model it is on, a name is passed as it is', () => {
  const none = resolveChildPick(usable, { profile: 'g' }, lead)
  assert.deepEqual([none.profileId, none.model], ['g', undefined])
  assert.equal(resolveChildPick(usable, { profile: 'g', model: '3.1 Pro' }, lead).model, '3.1 Pro')
})

function host(over: Partial<ToolHost> = {}): ToolHost {
  return { askable: async () => [], meta: () => undefined, ...over } as unknown as ToolHost
}
const call = async (args: object): Promise<{ text: string; isError?: boolean }> => {
  const r = (await handleJoltyTools('s1', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'start_session', arguments: args } })) as { result: { content: { text: string }[]; isError?: boolean } }
  return { text: r.result.content[0].text, isError: r.result.isError }
}

test('start_session offers profile, model and effort and hands them to the host; a refused choice reaches the lead as an error', async () => {
  const got: unknown[] = []
  bindJoltyTools(host({ startChild: async (_lead: string, input: unknown) => (got.push(input), { meta: { id: 'c1', title: 'T' } as never, note: 'Model chosen by you: Codex (GPT 5.5) high.' }) }))
  const list = (await handleJoltyTools('s1', { jsonrpc: '2.0', id: 1, method: 'tools/list' })) as { result: { tools: { name: string; inputSchema: { properties: Record<string, unknown>; required?: string[] } }[] } }
  const tool = list.result.tools.find((t) => t.name === 'start_session')!
  assert.ok('profile' in tool.inputSchema.properties && 'model' in tool.inputSchema.properties && 'effort' in tool.inputSchema.properties)
  assert.deepEqual(tool.inputSchema.required, ['title', 'brief'])
  const r = await call({ title: 'A', brief: 'do it', profile: 'codex-main', model: 'gpt-5.5', effort: 'high' })
  assert.equal(r.isError, undefined)
  assert.match(r.text, /Model chosen by you: Codex/)
  assert.deepEqual(got, [{ title: 'A', brief: 'do it', isolate: true, complexity: '', pick: { profile: 'codex-main', model: 'gpt-5.5', effort: 'high' } }])
  const bad = await call({ title: 'A', brief: 'do it', model: 7 })
  assert.equal(bad.isError, true)
  assert.match(bad.text, /model must be a text/)
  assert.equal(got.length, 1, 'a malformed choice never reaches the host')
  bindJoltyTools(host({ startChild: async () => { throw new Error('No profile "zz" can run a session now. Usable: Claude (id c): opus.') } }))
  const refused = await call({ title: 'A', brief: 'b', profile: 'zz' })
  assert.equal(refused.isError, true)
  assert.match(refused.text, /No profile "zz" can run a session now/)
})
