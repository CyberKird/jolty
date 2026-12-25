// The logo beside a conversation (shared/ai-logo.ts): the maker of the model in use, then the provider or engine, then nothing; and every
// logo named there is one the app has a drawing for. And the themes: each entry of the list is complete.
import test from 'node:test'
import assert from 'node:assert/strict'
import { AI_LOGOS } from '../src/renderer/src/assets/ai-logos'
import { logoFor, makerLogo, whoHint } from '../src/shared/ai-logo'
import { DEFAULT_THEME, THEMES, themeOf } from '../src/shared/themes'

const at = (baseUrl: string, local = false) => ({ engine: 'claude' as const, auth: 'endpoint' as const, baseUrl, local, name: 'My key' })

test('a model shows its maker, whoever serves it', () => {
  for (const [id, logo] of [
    ['claude-opus-5-5', 'claude'], ['opus', 'claude'], ['gpt-6.2', 'openai'], ['openai/gpt-oss-120b', 'openai'], ['o3-mini', 'openai'], ['gemini-3-pro', 'gemini'], ['gemma4:27b', 'google'],
    ['pqhaz/DeepSeek-V4.1-Flash-1017-heretic', 'deepseek'], ['deepseek-r1-distill-llama-70b', 'deepseek'], ['moonshotai/kimi-k3', 'kimi'], ['zai-org/glm-5.2', 'zai'], ['xiaomi/mimo-v2.5-pro', 'xiaomi'],
    ['qwen3:32b', 'qwen'], ['meta-llama/llama-4', 'meta'], ['mistralai/devstral-3', 'mistral'], ['x-ai/grok-5', 'grok'], ['minimax/minimax-m3', 'minimax']
  ]) assert.equal(makerLogo(id), logo, id)
  assert.equal(makerLogo('auto-model'), undefined)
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
  for (const id of ['claude', 'openai', 'codex', 'gemini', 'google', 'opencode', 'hermes', 'deepseek', 'kimi', 'moonshot', 'zai', 'qwen', 'meta', 'mistral', 'xiaomi', 'ollama', 'grok', 'minimax', 'openrouter', 'perplexity', 'cohere', 'microsoft', 'nvidia', 'stepfun', 'doubao', 'hunyuan', 'yi', 'lmstudio']) assert.ok(id in AI_LOGOS, id)
})

test('the hint says model, provider and account, each once', () => {
  assert.equal(whoHint('claude', at('https://api.deepseek.com/anthropic'), 'deepseek-flash'), 'DeepSeek Flash · DeepSeek · My key')
  assert.equal(whoHint('codex', { engine: 'codex', auth: 'subscription', name: 'OpenAI' }), 'OpenAI')
})

test('themes: ids once, the default first, an unknown one falls back to it', () => {
  assert.equal(new Set(THEMES.map((t) => t.id)).size, THEMES.length)
  assert.equal(THEMES[0].id, DEFAULT_THEME)
  assert.equal(themeOf('from-a-newer-version').id, DEFAULT_THEME)
  for (const t of THEMES) assert.ok(t.name() && t.about() && t.frame.page && t.mark.accent, t.id)
})
