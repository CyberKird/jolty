// The logo beside a conversation (shared/ai-logo.ts): the maker of the model in use, then the provider or engine, then nothing; and every
// logo named there is one the app has a drawing for. And the themes: each entry of the list is complete.
import test from 'node:test'
import assert from 'node:assert/strict'
import { AI_LOGOS } from '../src/renderer/src/assets/ai-logos'
import { LOGO_HORNS } from '../src/renderer/src/assets/ai-logo-horns'
import { hornsOf } from '../src/renderer/src/components/mark-film'
import { logoFor, makerLogo, hasHorns, whoHint } from '../src/shared/ai-logo'
import { DEFAULT_THEME, THEMES, themeOf } from '../src/shared/themes'

const at = (baseUrl: string, local = false) => ({ engine: 'claude' as const, auth: 'endpoint' as const, baseUrl, local, name: 'My key' })

test('a model shows its maker, whoever serves it', () => {
  for (const [id, logo] of [
    ['claude-opus-5-5', 'claude'], ['opus', 'claude'], ['gpt-6.2', 'openai'], ['openai/gpt-oss-120b', 'openai'], ['o3-mini', 'openai'], ['gemini-3-pro', 'gemini'], ['gemma4:27b', 'google'],
    ['pqhaz/DeepSeek-V4.1-Flash-1017-heretic', 'deepseek'], ['deepseek-r1-distill-llama-70b', 'deepseek'], ['moonshotai/kimi-k3', 'kimi'], ['zai-org/glm-5.2', 'zai'], ['xiaomi/mimo-v2.5-pro', 'xiaomi'],
    ['qwen3:32b', 'qwen'], ['meta-llama/llama-4', 'meta'], ['mistralai/devstral-3', 'mistral'], ['x-ai/grok-5', 'grok'], ['minimax/minimax-m3', 'minimax'],
    // what the pickers list today: OpenCode's free models, NanoGPT, DeepSeek, MiMo, Codex, Gemini and a local tune
    ['opencode/muse-ember-1.1-free', 'meta'], ['meta/muse-spark-1.3', 'meta'], ['opencode/hy3-free', 'hunyuan'], ['opencode/hy4-flash-free', 'hunyuan'], ['tencent/hy-mt2-7b', 'hunyuan'],
    ['opencode/nemotron-3.5-super-vl-free', 'nvidia'], ['opencode/mimo-v2.6-flash-free', 'xiaomi'], ['opencode/deepseek-v4.1-flash-free', 'deepseek'], ['opencode/laguna-s-2.1-free', 'poolside'],
    ['opencode/ling-3.1-flash-free', 'ling'], ['opencode/longcat-2.5-free', 'longcat'], ['opencode/north-mini-code-free', 'cohere'], ['opencode/trinity-large-preview-free', 'arcee'], ['opencode/beam-free', 'reflection'],
    ['yetalabs/kimi-k3.1-pro-abliterated', 'kimi'], ['z-ai/glm-5.3-flash-uncensored', 'zai'], ['amazon/nova-pro-v1', 'nova'], ['amazon/ergo-1.0', 'aws'], ['baidu/ernie-5.5-flash-preview', 'baidu'], ['orca/orcacyber-hy4', 'hunyuan'],
    ['gemma4-jolty', 'google'], ['gpt-6.3-astra', 'openai'], ['mimo-v2.6-pro-ultraspeed', 'xiaomi'], ['fable', 'claude'],
    // the model decides, not a word in the tune's name or the service in front
    ['qwen/qwen3.8-27b-fable', 'qwen'], ['nvidia/qwen/qwen-image', 'qwen'], ['nvidia/openai/gpt-oss-20b', 'openai'], ['nvidia/nvidia/bevformer', 'nvidia'], ['openrouter/~anthropic/claude-opus-latest', 'claude'], ['openrouter/ibm-granite/granite-4.2-8b', 'ibm']
  ]) assert.equal(makerLogo(id), logo, id)
  // names nobody has claimed, the services' own helpers, and makers without a logo that may be shipped
  for (const id of ['auto-model', 'opencode/big-pickle', 'opencode/iceman-free', 'opencode/flint-v1.1-free', 'opencode/space-bunny-free', 'nano-gpt-help', 'nanogpt/coding-router', 'openrouter/auto', 'thinkingmachines/inkling']) assert.equal(makerLogo(id), undefined, id)
  const oc = { engine: 'opencode' as const, auth: 'existing' as const, name: 'OpenCode' }
  assert.equal(logoFor('opencode', oc, 'opencode/big-pickle'), 'opencode', 'a hidden name keeps the logo of its engine')
  assert.equal(logoFor('opencode', oc, 'opencode/muse-ember-1.1-free'), 'meta')
  assert.equal(makerLogo(undefined), undefined)
})

test('with no model known: the provider, the engine, or a dot; never something made up', () => {
  assert.equal(logoFor('codex', { ...at(''), engine: 'codex', auth: 'subscription' }), 'codex')
  assert.equal(logoFor('claude', { ...at(''), auth: 'subscription' }), 'claude')
  assert.equal(logoFor('claude', at('https://api.deepseek.com/anthropic')), 'deepseek')
  assert.equal(logoFor('claude', at('https://openrouter.ai/api'), 'auto'), 'openrouter')
  assert.equal(logoFor('claude', at('http://localhost:11434', true), 'my-tune:latest'), 'ollama')
  assert.equal(logoFor('claude', at('https://api.nano-gpt.com/api'), 'auto-model'), '')
})

test('every logo it can name is drawn', () => {
  for (const id of ['claude', 'openai', 'codex', 'gemini', 'google', 'opencode', 'hermes', 'deepseek', 'kimi', 'moonshot', 'zai', 'qwen', 'meta', 'mistral', 'xiaomi', 'ollama', 'grok', 'minimax', 'openrouter', 'perplexity', 'cohere', 'microsoft', 'nvidia', 'stepfun', 'doubao', 'hunyuan', 'yi', 'lmstudio', 'nova', 'aws', 'baidu', 'poolside', 'arcee', 'reflection', 'inception', 'liquid', 'upstage', 'reka', 'sakana', 'ibm', 'alephalpha', 'aionlabs', 'perceptron', 'morph', 'relace', 'ai2', 'ai21', 'lg', 'tii', 'venice', 'deepcogito', 'kwaipilot', 'ling', 'longcat']) assert.ok(id in AI_LOGOS, id)
})

test('the hint says model, provider and account, each once', () => {
  assert.equal(whoHint('claude', at('https://api.deepseek.com/anthropic'), 'deepseek-flash'), 'DeepSeek Flash · DeepSeek · My key')
  assert.equal(whoHint('codex', { engine: 'codex', auth: 'subscription', name: 'OpenAI' }), 'OpenAI')
})

test('the horns: only on models that say they are uncensored, by the model the conversation runs on', () => {
  for (const id of ['yetalabs/kimi-k3.1-pro-abliterated', 'z-ai/glm-5.3-flash-uncensored', 'deepseek/deepseek-v4.1-flash-1214-uncensored:thinking', 'gemma-4-26b-a4b-it-chimeraxheretic', 'GLM-4.6-Derestricted-v5', 'Gemma-4-31B-Cognitive-Unshackled', 'some/Qwen3-Unfiltered-GGUF', 'venice-uncensored']) assert.ok(hasHorns(undefined, id), id)
  for (const id of ['claude-opus-5-6', 'fable', 'gpt-6.3-astra', 'deepseek-flash', 'deepseek/deepseek-v4.1-flash-1017:thinking', 'z-ai/glm-5.3', 'mimo-v2.6-pro', 'gemma4-jolty', 'opencode/big-pickle', 'nvidia/nemotron-3.5-content-safety', 'meta-llama/llama-guard-4-12b', 'x-ai/grok-5', 'mistralai/devstral-3', '', undefined]) assert.ok(!hasHorns(undefined, id), String(id))
  assert.ok(hasHorns({ ...at('https://api.nano-gpt.com/api'), models: ['z-ai/glm-5.3-uncensored'] }, undefined), 'the first model of an account that lists its own')
  assert.match(whoHint('claude', at('https://api.nano-gpt.com/api'), 'z-ai/glm-5.3-uncensored'), / · uncensored$/)
  assert.doesNotMatch(whoHint('claude', at('https://api.nano-gpt.com/api'), 'z-ai/glm-5.3'), /uncensored/)
})

test('horns: every logo has its own pair, left and right, whole on the mark and beside a logo that fits', () => {
  assert.deepEqual(Object.keys(LOGO_HORNS).sort(), Object.keys(AI_LOGOS).sort())
  for (const id of [...Object.keys(AI_LOGOS), '']) {
    const { k, x, y, horns } = hornsOf(id)
    assert.ok(horns[0][0] < horns[1][0] && horns[0][2] < 0 && horns[1][2] > 0, id)
    for (const [hx, hy, lean, length] of horns) {
      const tip = [hx + Math.sin(lean) * length, hy - Math.cos(lean) * length]
      assert.ok(tip[0] > -1.5 && tip[0] < 25.5 && tip[1] > -0.8, `${id}: the tip stays on the mark (${tip.map((n) => n.toFixed(1))})`)
    }
    const foot = (LOGO_HORNS[id as keyof typeof LOGO_HORNS]?.foot ?? 18.5) * k + y
    assert.ok(k >= 0.78 && x >= 0 && foot < 24.3, `${id}: the logo stays on the mark (${foot.toFixed(1)})`)
  }
})

test('themes: ids once, the default first, an unknown one falls back to it', () => {
  assert.equal(new Set(THEMES.map((t) => t.id)).size, THEMES.length)
  assert.equal(THEMES[0].id, DEFAULT_THEME)
  assert.equal(themeOf('from-a-newer-version').id, DEFAULT_THEME)
  for (const t of THEMES) assert.ok(t.name() && t.about() && t.frame.page && t.mark.accent, t.id)
})
