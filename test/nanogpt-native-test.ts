import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nanoEfforts, nanoSummary, parseNanoCatalog } from '../src/shared/nanogpt'
import { prettyModelName } from '../src/shared/model-names'
import { modelScore, parseRemoteScores, setRemoteScores } from '../src/shared/scores'
import { endpointCost } from '../src/main/balance'

const heretic = {
  id: 'pqhaz/DeepSeek-V4.1-Flash-1017-heretic:thinking', name: 'DeepSeek V4.1 Flash Heretic Thinking', context_length: 512000,
  capabilities: { vision: true, reasoning: true }, reasoning_efforts: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
  pricing: { prompt: 0.198, completion: 0.792, cacheReadInputPer1kTokens: 1.32e-05 }, subscription: { included: true }
}
const glm = { id: 'z-ai/glm-5.3-uncensored', name: 'GLM 5.3 Uncensored', context_length: 1048576, capabilities: { vision: false, reasoning: true }, reasoning_efforts: ['low', 'high', 'max'], pricing: { prompt: 0.55, completion: 1.4 } }

test('the NanoGPT catalog gives each model its name, vision, levels and price per 1M tokens', () => {
  const [h, g] = parseNanoCatalog({ data: [heretic, glm, { id: '' }, null, 'x'] })
  assert.equal(h.name, 'DeepSeek V4.1 Flash Heretic Thinking')
  assert.equal(h.vision, true)
  assert.deepEqual(h.price, { input: 0.198, output: 0.792, cacheRead: 0.0132 })
  assert.equal(g.vision, false)
  assert.equal(g.price?.cacheRead, undefined)
  assert.deepEqual(parseNanoCatalog({ nope: 1 }), [])
  assert.equal(nanoSummary(h), '512K · $0.198 / $0.792')
  assert.equal(nanoSummary(g), '1M · $0.55 / $1.4')
})

test('thinking levels follow what the model declares', () => {
  assert.deepEqual(nanoEfforts(heretic.reasoning_efforts, true), ['off', 'low', 'medium', 'high', 'xhigh', 'max'])
  assert.deepEqual(nanoEfforts(glm.reasoning_efforts, true), ['low', 'high', 'max'], 'no off when the model cannot answer without thinking')
  assert.deepEqual(nanoEfforts(undefined, false), [])
  assert.equal(nanoEfforts(undefined, true), undefined, 'nothing declared keeps the generic levels')
})

test('ids the provider gives as slugs read like model names', () => {
  assert.equal(prettyModelName('pqhaz/DeepSeek-V4.1-Flash-1017-heretic:thinking'), 'DeepSeek V4.1 Flash 1017 Heretic Thinking')
  assert.equal(prettyModelName('deepseek-flash'), 'DeepSeek Flash')
  assert.equal(prettyModelName('deepseek/deepseek-chat'), 'DeepSeek Chat')
  assert.equal(prettyModelName('z-ai/glm-5.3-flash-uncensored'), 'GLM 5.3 Flash Uncensored')
  assert.equal(prettyModelName('moonshotai/kimi-k2-turbo-preview'), 'Kimi K2 Turbo Preview')
})

test('DeepSeek direct ids get the V4.1 score, not the old fallback', async () => {
  const { buildEntries } = await import('../scripts/scores-lib.mjs')
  const row = (slug: string, name: string, iq: number) => ({ slug, name, intelligenceIndex: iq, medianOutputTokensPerSecond: 100 })
  const entries = buildEntries([row('deepseek-v4-1-flash-1017', 'DeepSeek V4.1 Flash 1017 (Max)', 33), row('deepseek-v4-1-flash-1017-high', 'DeepSeek V4.1 Flash 1017 (High)', 29), row('deepseek-v4-1-flash-1017-non-reasoning', 'x', 19), row('deepseek-v4-pro', 'DeepSeek V4 Pro 0813 (Max)', 23)])
  const parsed = parseRemoteScores({ entries })
  assert.ok(parsed)
  setRemoteScores(parsed)
  try {
    const p = { id: 'd', name: 'DeepSeek', engine: 'claude', auth: 'endpoint', isDefaultDir: true, color: '#fff' } as never
    assert.equal(modelScore(p, { id: 'deepseek-flash', label: 'DeepSeek Flash' })?.iq, 29)
    assert.equal(modelScore(p, { id: 'deepseek-pro', label: 'DeepSeek Pro' })?.iq, 23)
    assert.equal(modelScore(p, { id: 'deepseek/deepseek-v4.1-flash-1017:thinking', label: 'x' })?.iq, 29)
  } finally {
    setRemoteScores([])
  }
  const p = { id: 'd', name: 'DeepSeek', engine: 'claude', auth: 'endpoint', isDefaultDir: true, color: '#fff' } as never
  assert.equal(modelScore(p, { id: 'deepseek-flash', label: 'DeepSeek Flash' })?.iq, 33, 'the fallback table matches the benchmark at max')
})

test('a turn on NanoGPT is priced by the model it ran on', () => {
  const u = { profileId: 'p', engine: 'claude', model: 'm', inputTokens: 1e6, outputTokens: 1e6, cacheReadTokens: 1e6, cacheWriteTokens: 0, ts: 0 } as never
  const profile = { id: 'p', name: 'n', engine: 'claude', auth: 'endpoint', isDefaultDir: true, color: '#fff', price: { input: 9, output: 9 } } as never
  assert.equal(endpointCost(u, profile, { input: 0.198, output: 0.792, cacheRead: 0.0132 }), 0.198 + 0.792 + 0.0132)
  assert.equal(endpointCost(u, profile), 9 + 9 + 9, 'without a listed price the profile price stays')
})

const route = (provider: string, cls: string | undefined, extra: Record<string, unknown> = {}) => ({ provider, available: true, privacy: cls ? { classification: cls } : undefined, region: { code: 'US' }, ...extra })

test('a privacy chip claims only what every route promises', async () => {
  const { summarizePrivacy } = await import('../src/shared/nanogpt')
  // heretic: Sable (US, zero retention) and Entrim (EU, retention unverified) as NanoGPT lists them
  const heretic = summarizePrivacy([route('sable', 'zdr'), route('entrim', 'retention_training_unknown', { euInference: true, region: { code: 'EU' } })])
  assert.deepEqual([heretic?.zdr, heretic?.allZdr, heretic?.eu, heretic?.allEu], [true, false, false, false], 'one safe route is not a promise')
  // GLM 5.3 Uncensored: three zero retention routes, one reviewed for EU, one unavailable and ignored
  const glm = summarizePrivacy([route('arnict', 'zdr'), route('entrim', 'zdr', { euInference: true, region: { code: 'EU' } }), route('routerhub', 'zdr'), route('kitani', 'logs_training_unknown', { available: false })])
  assert.deepEqual([glm?.zdr, glm?.allZdr, glm?.eu, glm?.allEu], [true, true, true, false])
  assert.equal(glm?.region, 'EU')
  // a single EU route that keeps nothing
  const csf = summarizePrivacy([route('munito', 'zdr', { euInference: true, region: { code: 'EU' } })])
  assert.deepEqual([csf?.allZdr, csf?.allEu], [true, true])
  // an EEA address NanoGPT has not reviewed for its EU setting is not an EU promise
  assert.equal(summarizePrivacy([route('heabsy', 'zdr', { region: { code: 'EEA' } })])?.eu, false)
  // a route that says nothing about privacy is not zero retention, and "no training" is not either
  assert.equal(summarizePrivacy([route('a', 'zdr'), route('b', undefined)])?.allZdr, false)
  assert.equal(summarizePrivacy([route('a', 'no_training', { privacy: { classification: 'no_training', retainsPrompts: false } })])?.zdr, false)
  assert.equal(summarizePrivacy([]), undefined)
  assert.equal(summarizePrivacy([route('x', 'zdr', { available: false })]), undefined)
})
