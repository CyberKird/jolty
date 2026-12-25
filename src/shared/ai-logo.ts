// Which logo stands for a conversation: the maker of the model it uses; with no model known, the provider or the engine; '' when nobody
// has one that may be shipped (a neutral dot then). The drawings are in renderer/src/assets/ai-logos.ts.
import type { EngineKind, Profile } from './types'
import { companyOf } from './council'
import { prettyModelName } from './model-names'

/** by the model's id, whoever serves it ("deepseek/deepseek-v4", "pqhaz/DeepSeek-V4.1-heretic", "gemma3:12b"); the first that fits */
const MAKERS: [RegExp, string][] = [
  [/claude|anthropic|(^|[^a-z])(opus|sonnet|haiku|fable)([^a-z]|$)/, 'claude'],
  [/deepseek/, 'deepseek'],
  [/kimi|moonshot/, 'kimi'],
  [/(^|[^a-z])(glm|chatglm|zai|z-ai|zhipu)/, 'zai'],
  [/mimo|xiaomi/, 'xiaomi'],
  [/gemma/, 'google'],
  [/gemini/, 'gemini'],
  [/nemotron|nvidia/, 'nvidia'],
  [/hermes|nousresearch/, 'hermes'],
  [/qwen|qwq|tongyi/, 'qwen'],
  [/mistral|mixtral|codestral|devstral|magistral|ministral|pixtral/, 'mistral'],
  [/grok|x-ai/, 'grok'],
  [/minimax/, 'minimax'],
  [/llama|(^|\/)meta-/, 'meta'],
  [/(^|[^a-z])(gpt|o[1-9]|chatgpt|codex|openai)([^a-z]|$)/, 'openai'],
  [/sonar|perplexity/, 'perplexity'],
  [/command-|cohere|(^|[^a-z])aya/, 'cohere'],
  [/(^|[^a-z])(phi|wizardlm)([^a-z]|$)|microsoft/, 'microsoft'],
  [/stepfun|(^|[^a-z])step-/, 'stepfun'],
  [/doubao|(^|[^a-z])seed-/, 'doubao'],
  [/hunyuan/, 'hunyuan'],
  [/(^|[^a-z])yi-/, 'yi']
]
const PROVIDERS: [RegExp, string][] = [
  [/deepseek/, 'deepseek'], [/openrouter/, 'openrouter'], [/moonshot|kimi/, 'moonshot'], [/z\.ai|bigmodel/, 'zai'], [/xiaomi/, 'xiaomi'], [/mistral/, 'mistral'],
  [/(^|\.)x\.ai/, 'grok'], [/minimax/, 'minimax'], [/openai/, 'openai'], [/anthropic/, 'claude'], [/googleapis/, 'google'], [/dashscope|aliyun/, 'qwen'], [/nvidia/, 'nvidia'],
  [/:1234(\/|$)/, 'lmstudio']
]
const ENGINES: Record<EngineKind, string> = { claude: 'claude', codex: 'codex', gemini: 'gemini', opencode: 'opencode', hermes: 'hermes' }

type Who = Pick<Profile, 'engine' | 'auth' | 'baseUrl' | 'local' | 'name' | 'models'>

/** The model a conversation runs on when it names none: the first of an account that lists its own. */
const modelOf = (p: Who | undefined, model: string | undefined): string | undefined => model || (p?.auth === 'endpoint' ? p.models?.[0] : undefined)

/** The maker of a model by its id; undefined when the id does not say. */
export function makerLogo(model: string | undefined): string | undefined {
  const id = (model || '').toLowerCase()
  return id ? MAKERS.find(([re]) => re.test(id))?.[1] : undefined
}

export function logoFor(engine: EngineKind, p?: Who, model?: string): string {
  const maker = makerLogo(modelOf(p, model))
  if (maker) return maker
  if (p?.auth !== 'endpoint') return ENGINES[engine]
  const at = (p.baseUrl || '').toLowerCase()
  return PROVIDERS.find(([re]) => re.test(at))?.[1] ?? (p.local ? 'ollama' : '')
}

/** For the hover: model, provider, account, each once. */
export function whoHint(engine: EngineKind, p?: Who, model?: string): string {
  const id = modelOf(p, model)
  const parts = [id ? prettyModelName(id) : '', companyOf(p ?? { engine, auth: 'subscription' }, model) || 'Ollama', p?.name || '']
  const seen = new Set<string>()
  return parts.filter((s) => s && !seen.has(s.toLowerCase()) && seen.add(s.toLowerCase())).join(' · ')
}
